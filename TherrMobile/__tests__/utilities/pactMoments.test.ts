import {
    it, describe, expect, beforeEach,
} from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    claimPactMoments,
    getCheckedInPartnerIds,
    isEveryoneCheckedInToday,
    normalizeRecord,
    PACT_MOMENTS_STORAGE_KEY,
} from '../../main/utilities/pactMoments';

/**
 * Pact partner moments (#3423). The server says whether a member checked in today, not when; the
 * device remembers what it has already shown so each moment plays once per partner (or pact) per
 * local day, and never for another account.
 */

const member = (userId: string, checkedInToday?: boolean, status = 'active'): any => ({
    id: `m-${userId}`, userId, status, role: 'partner', currentStreak: 2, checkedInToday,
});

const pactWith = (members: any[], overrides: any = {}): any => ({
    id: 'pact-1', status: 'active', members, ...overrides,
});

const DAY_ONE = new Date(2026, 11, 11, 9, 0, 0);
const DAY_TWO = new Date(2026, 11, 12, 9, 0, 0);

describe('pactMoments', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
    });

    describe('getCheckedInPartnerIds', () => {
        it('lists active partners checked in today, never the signed-in user or an unknown', () => {
            const pact = pactWith([
                member('me', true),
                member('a', true),
                member('b', false),
                member('c', undefined),
                member('d', true, 'left'),
            ]);
            expect(getCheckedInPartnerIds(pact, 'me')).toEqual(['a']);
        });
    });

    describe('isEveryoneCheckedInToday', () => {
        it('is true when every active member is checked in', () => {
            expect(isEveryoneCheckedInToday(pactWith([member('me', true), member('a', true), member('x', false, 'left')]))).toBe(true);
        });

        it('treats an older server (undefined) as not together', () => {
            expect(isEveryoneCheckedInToday(pactWith([member('me', true), member('a', undefined)]))).toBe(false);
        });

        it('needs two active members and an active pact', () => {
            expect(isEveryoneCheckedInToday(pactWith([member('me', true)]))).toBe(false);
            expect(isEveryoneCheckedInToday(pactWith([member('me', true), member('a', true)], { status: 'completed' }))).toBe(false);
        });
    });

    describe('claimPactMoments', () => {
        it('plays an arrival once per partner per day', async () => {
            const pact = pactWith([member('me', false), member('a', true)]);

            expect(await claimPactMoments(pact, 'me', DAY_ONE)).toEqual({ newArrivalIds: ['a'], playTogether: false });
            expect(await claimPactMoments(pact, 'me', DAY_ONE)).toEqual({ newArrivalIds: [], playTogether: false });
            // A new local day starts over.
            expect(await claimPactMoments(pact, 'me', DAY_TWO)).toEqual({ newArrivalIds: ['a'], playTogether: false });
        });

        it('plays the together moment once per pact per day, including when the user completes the set', async () => {
            const partnerFirst = pactWith([member('me', false), member('a', true)]);
            await claimPactMoments(partnerFirst, 'me', DAY_ONE);

            const together = pactWith([member('me', true), member('a', true)]);
            expect(await claimPactMoments(together, 'me', DAY_ONE)).toEqual({ newArrivalIds: [], playTogether: true });
            expect(await claimPactMoments(together, 'me', DAY_ONE)).toEqual({ newArrivalIds: [], playTogether: false });
        });

        it('keeps concurrent claims from different pacts', async () => {
            const first = pactWith([member('me', false), member('a', true)], { id: 'p1' });
            const second = pactWith([member('me', false), member('b', true)], { id: 'p2' });

            const [one, two] = await Promise.all([
                claimPactMoments(first, 'me', DAY_ONE),
                claimPactMoments(second, 'me', DAY_ONE),
            ]);
            expect(one.newArrivalIds).toEqual(['a']);
            expect(two.newArrivalIds).toEqual(['b']);

            const stored = JSON.parse(await AsyncStorage.getItem(PACT_MOMENTS_STORAGE_KEY) as string);
            expect(stored.arrivals).toEqual({ p1: ['a'], p2: ['b'] });
        });

        it("does not treat another account's record as seen", async () => {
            const pact = pactWith([member('me', false), member('other', false), member('a', true)]);
            await claimPactMoments(pact, 'other', DAY_ONE);
            expect((await claimPactMoments(pact, 'me', DAY_ONE)).newArrivalIds).toEqual(['a']);
        });

        it('plays nothing without a signed-in user', async () => {
            const pact = pactWith([member('me', true), member('a', true)]);
            expect(await claimPactMoments(pact, '', DAY_ONE)).toEqual({ newArrivalIds: [], playTogether: false });
        });

        it('reads an unreadable record as empty', async () => {
            await AsyncStorage.setItem(PACT_MOMENTS_STORAGE_KEY, '{not json');
            const pact = pactWith([member('me', false), member('a', true)]);
            expect((await claimPactMoments(pact, 'me', DAY_ONE)).newArrivalIds).toEqual(['a']);
        });
    });

    describe('normalizeRecord', () => {
        it('drops malformed fields', () => {
            expect(normalizeRecord({
                userId: 'me', day: '2026-12-11', arrivals: { p1: ['a', 3], p2: 'x' }, together: [1, 'p1'],
            }, 'me', '2026-12-11')).toEqual({
                userId: 'me', day: '2026-12-11', arrivals: { p1: ['a'] }, together: ['p1'],
            });
        });
    });
});
