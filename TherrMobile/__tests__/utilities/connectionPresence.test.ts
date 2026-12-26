import { describe, expect, it } from '@jest/globals';
import { isConnectionOnline, sortConnectionsByPresence } from '../../main/utilities/connectionPresence';

const online = { id: 'user-1', userName: 'online', status: 'active' };
const away = { id: 'user-2', userName: 'loggedOut', status: 'away' };

describe('isConnectionOnline', () => {
    it('is true only for someone whose connection is open', () => {
        expect(isConnectionOnline(online)).toBe(true);
        expect(isConnectionOnline(away)).toBe(false);
        expect(isConnectionOnline(undefined)).toBe(false);
    });
});

describe('sortConnectionsByPresence', () => {
    it('does not mark someone who logged out as online, and lists them after people who are (#3690)', () => {
        const result = sortConnectionsByPresence({ activeConnections: [away, online], connections: [] });

        expect(result.map(c => [c.id, c.isActive])).toEqual([['user-1', true], ['user-2', false]]);
    });

    it('lists each person once, whichever side of the connection they are on', () => {
        const result = sortConnectionsByPresence({
            activeConnections: [online, away],
            connections: [
                { id: 'conn-1', requestingUserId: 'user-1', acceptingUserId: 'me' },
                { id: 'conn-2', requestingUserId: 'me', acceptingUserId: 'user-2' },
                { id: 'conn-3', requestingUserId: 'me', acceptingUserId: 'user-3' },
            ],
        });

        expect(result.map(c => c.id)).toEqual(['user-1', 'user-2', 'conn-3']);
        expect(result[2].isActive).toBeUndefined();
    });

    it('copes with connections that have not loaded', () => {
        expect(sortConnectionsByPresence(undefined)).toEqual([]);
        expect(sortConnectionsByPresence({})).toEqual([]);
    });
});
