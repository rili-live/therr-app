import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';

/**
 * `synceMobileContacts` resolves even when the server lookup fails, so callers that still want the
 * raw contact list get it. It has to say the lookup failed: an empty `matchedUsers` on its own made
 * the pact wizard tell an offline user that none of their contacts were on the app.
 */

const mockFindPeopleYouKnow: any = jest.fn();

jest.mock('react-native-contacts', () => ({
    __esModule: true,
    default: {
        getAllWithoutPhotos: jest.fn(() => Promise.resolve([
            { emailAddresses: [{ label: 'home', email: 'ana@example.com' }], phoneNumbers: [], isStarred: false },
        ])),
    },
}));

jest.mock('@react-native-firebase/analytics', () => ({
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

jest.mock('therr-react/services', () => ({
    UserConnectionsService: { findPeopleYouKnow: (...args: any[]) => mockFindPeopleYouKnow(...args) },
}));

jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true,
    default: { request: jest.fn(() => Promise.resolve({ status: 'granted' })) },
}));

import { synceMobileContacts } from '../../main/utilities/contacts';

const sync = () => synceMobileContacts({ storePermissions: () => {}, user: { details: { id: 'me' } } });

describe('synceMobileContacts', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation(() => {});
    });

    it('flags a failed lookup, and still returns the contacts', async () => {
        mockFindPeopleYouKnow.mockRejectedValueOnce(new Error('Network Error'));
        const result = await sync();

        expect(result.isMatchingFailed).toBe(true);
        expect(result.matchedUsers).toEqual([]);
        expect(result.contacts).toHaveLength(1);
    });

    it('does not flag a lookup that worked and found nobody', async () => {
        mockFindPeopleYouKnow.mockResolvedValueOnce({ data: { matchedUsers: [] } });
        const result = await sync();

        expect(result.isMatchingFailed).toBeUndefined();
        expect(result.matchedUsers).toEqual([]);
    });

    it('keeps the matches from the batches that answered when another batch fails', async () => {
        const contacts = require('react-native-contacts').default;
        contacts.getAllWithoutPhotos.mockResolvedValueOnce(Array.from({ length: 501 }, (_, i) => ({
            emailAddresses: [{ label: 'home', email: `c${i}@example.com` }], phoneNumbers: [], isStarred: false,
        })));
        mockFindPeopleYouKnow
            .mockResolvedValueOnce({ data: { matchedUsers: [{ id: 'friend' }] } })
            .mockRejectedValueOnce(new Error('Network Error'));
        const result = await sync();

        expect(mockFindPeopleYouKnow).toHaveBeenCalledTimes(2);
        expect(result.isMatchingFailed).toBe(true);
        expect(result.matchedUsers).toEqual([{ id: 'friend' }]);
    });

    describe('a large address book', () => {
        const batchStarts = () => mockFindPeopleYouKnow.mock.calls
            .map(([{ contacts }]: any) => [contacts[0].emailAddresses[0].email, contacts.length]);

        beforeEach(() => {
            const contacts = require('react-native-contacts').default;
            contacts.getAllWithoutPhotos.mockResolvedValueOnce(Array.from({ length: 2100 }, (_, i) => ({
                emailAddresses: [{ label: 'home', email: `c${i}@example.com` }], phoneNumbers: [], isStarred: false,
            })));
            mockFindPeopleYouKnow.mockReset();
        });

        it('looks everyone up, never more than two batches at a time (#3770)', async () => {
            let running = 0;
            let mostRunning = 0;
            mockFindPeopleYouKnow.mockImplementation(async () => {
                running += 1;
                mostRunning = Math.max(mostRunning, running);
                await new Promise((resolve) => { setTimeout(resolve, 1); });
                running -= 1;
                return { data: { matchedUsers: [] } };
            });
            const result = await sync();

            expect(result.isMatchingFailed).toBeUndefined();
            expect(mostRunning).toBe(2);
            expect(batchStarts()).toEqual([
                ['c0@example.com', 500], ['c500@example.com', 500], ['c1000@example.com', 500],
                ['c1500@example.com', 500], ['c2000@example.com', 100],
            ]);
        });

        it('stops when a batch gets no answer, so nobody waits for every batch to time out', async () => {
            mockFindPeopleYouKnow.mockRejectedValue(new Error('timeout of 25000ms exceeded'));
            const result = await sync();

            expect(result.isMatchingFailed).toBe(true);
            expect(mockFindPeopleYouKnow).toHaveBeenCalledTimes(2);
        });

        it('goes on after a batch the server refused', async () => {
            mockFindPeopleYouKnow.mockResolvedValue({ data: { matchedUsers: [] } });
            mockFindPeopleYouKnow.mockRejectedValueOnce({ statusCode: 500, message: 'SQL:ERROR' });
            const result = await sync();

            expect(result.isMatchingFailed).toBe(true);
            expect(mockFindPeopleYouKnow).toHaveBeenCalledTimes(5);
        });
    });

    it.each([
        [{ status: 'blocked', source: 'cached' }, true],
        [{ status: 'denied', source: 'os' }, true],
        [{ status: 'denied', source: 'soft' }, false],
    ])('says whether the OS or the user\'s "Not now" refused: %j', async (result, isDeniedByOS) => {
        const permissions = require('../../main/utilities/permissionsOrchestrator').default;
        permissions.request.mockResolvedValueOnce(result);

        await expect(sync()).rejects.toMatchObject({ message: 'permissions-denied', isDeniedByOS });
    });
});
