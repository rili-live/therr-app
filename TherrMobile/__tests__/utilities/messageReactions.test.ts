import {
    applyMyReaction,
    getMyReaction,
    getNextReaction,
    isReactableMessage,
    summarizeReactions,
} from '../../main/utilities/messageReactions';

describe('messageReactions', () => {
    describe('summarizeReactions', () => {
        it('groups by emoji in first-reacted order and marks the viewer\'s own', () => {
            const summaries = summarizeReactions([
                { userId: 'them', emoji: '😂' },
                { userId: 'me', emoji: '❤️' },
                { userId: 'third', emoji: '😂' },
            ], 'me');

            expect(summaries).toEqual([
                { emoji: '😂', count: 2, isMine: false },
                { emoji: '❤️', count: 1, isMine: true },
            ]);
        });

        it('handles a message with no reactions', () => {
            expect(summarizeReactions(undefined, 'me')).toEqual([]);
            expect(summarizeReactions([], 'me')).toEqual([]);
        });
    });

    describe('getMyReaction', () => {
        it('finds the viewer\'s emoji, or null', () => {
            const reactions = [{ userId: 'them', emoji: '😂' }, { userId: 'me', emoji: '🔥' }];
            expect(getMyReaction(reactions, 'me')).toBe('🔥');
            expect(getMyReaction(reactions, 'nobody')).toBeNull();
            expect(getMyReaction(undefined, 'me')).toBeNull();
        });
    });

    describe('getNextReaction', () => {
        it('clears when the same emoji is tapped again', () => {
            expect(getNextReaction('❤️', '❤️')).toBeNull();
        });

        it('replaces with a different emoji, or sets one from none', () => {
            expect(getNextReaction('❤️', '😂')).toBe('😂');
            expect(getNextReaction(null, '😂')).toBe('😂');
        });
    });

    describe('applyMyReaction', () => {
        const reactions = [{ userId: 'them', emoji: '😂' }, { userId: 'me', emoji: '❤️' }];

        it('replaces the viewer\'s reaction and keeps everyone else\'s', () => {
            expect(applyMyReaction(reactions, 'me', '🔥')).toEqual([
                { userId: 'them', emoji: '😂' },
                { userId: 'me', emoji: '🔥' },
            ]);
        });

        it('clears the viewer\'s reaction with null', () => {
            expect(applyMyReaction(reactions, 'me', null)).toEqual([{ userId: 'them', emoji: '😂' }]);
        });

        it('does not mutate its input', () => {
            const copy = JSON.parse(JSON.stringify(reactions));
            applyMyReaction(reactions, 'me', '🔥');
            expect(reactions).toEqual(copy);
        });
    });

    describe('isReactableMessage', () => {
        it('needs a server id', () => {
            expect(isReactableMessage({ id: 'b1946ac9-2a4f-4c1e-9b8f-3c2e1d0f7a6b' })).toBe(true);
            expect(isReactableMessage({ id: '' })).toBe(false);
            expect(isReactableMessage({})).toBe(false);
            expect(isReactableMessage(undefined)).toBe(false);
        });
    });
});
