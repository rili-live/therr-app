import withoutBlockedUsers from '../withoutBlockedUsers';

const messages = [
    { key: '3', fromUserName: 'you' },
    { key: '2', fromUserId: 'blocked' },
    { key: '1', fromUserId: 'friend' },
];

describe('withoutBlockedUsers', () => {
    it('leaves out blocked people, and keeps messages that name no sender', () => {
        expect(withoutBlockedUsers(messages, ['blocked']).map(({ key }) => key)).toEqual(['3', '1']);
    });

    it('returns the same list when nothing is left out', () => {
        [undefined, null, [], ['someone-else']].forEach((blockedUserIds) => {
            expect(withoutBlockedUsers(messages, blockedUserIds)).toBe(messages);
        });
    });
});
