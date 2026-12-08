import { expect } from 'chai';
import {
    applyMyReaction,
    getMyReaction,
    getNextReaction,
    isReactableMessage,
    summarizeReactions,
} from '../src/constants/directMessages';

// Shared by the mobile DM thread and the web messaging panel (#3353): both clients must render
// and toggle one thread the same way.
describe('direct message reactions', () => {
    describe('summarizeReactions', () => {
        it('groups by emoji in first-reacted order and marks the viewer\'s own', () => {
            const summaries = summarizeReactions([
                { userId: 'them', emoji: '😂' },
                { userId: 'me', emoji: '❤️' },
                { userId: 'third', emoji: '😂' },
            ], 'me');

            expect(summaries).to.deep.equal([
                { emoji: '😂', count: 2, isMine: false },
                { emoji: '❤️', count: 1, isMine: true },
            ]);
        });

        it('handles a message with no reactions', () => {
            expect(summarizeReactions(undefined, 'me')).to.deep.equal([]);
            expect(summarizeReactions([], 'me')).to.deep.equal([]);
        });
    });

    describe('getMyReaction', () => {
        it('finds the viewer\'s emoji, or null', () => {
            const reactions = [{ userId: 'them', emoji: '😂' }, { userId: 'me', emoji: '🔥' }];
            expect(getMyReaction(reactions, 'me')).to.equal('🔥');
            expect(getMyReaction(reactions, 'nobody')).to.equal(null);
            expect(getMyReaction(undefined, 'me')).to.equal(null);
        });
    });

    describe('getNextReaction', () => {
        it('clears when the same emoji is tapped again', () => {
            expect(getNextReaction('❤️', '❤️')).to.equal(null);
        });

        it('replaces with a different emoji, or sets one from none', () => {
            expect(getNextReaction('❤️', '😂')).to.equal('😂');
            expect(getNextReaction(null, '😂')).to.equal('😂');
        });
    });

    describe('applyMyReaction', () => {
        const reactions = [{ userId: 'them', emoji: '😂' }, { userId: 'me', emoji: '❤️' }];

        it('replaces the viewer\'s reaction and keeps everyone else\'s', () => {
            expect(applyMyReaction(reactions, 'me', '🔥')).to.deep.equal([
                { userId: 'them', emoji: '😂' },
                { userId: 'me', emoji: '🔥' },
            ]);
        });

        it('clears the viewer\'s reaction with null', () => {
            expect(applyMyReaction(reactions, 'me', null)).to.deep.equal([{ userId: 'them', emoji: '😂' }]);
        });

        it('does not mutate its input', () => {
            const copy = JSON.parse(JSON.stringify(reactions));
            applyMyReaction(reactions, 'me', '🔥');
            expect(reactions).to.deep.equal(copy);
        });
    });

    describe('isReactableMessage', () => {
        it('needs a server id', () => {
            expect(isReactableMessage({ id: 'b1946ac9-2a4f-4c1e-9b8f-3c2e1d0f7a6b' })).to.equal(true);
            expect(isReactableMessage({ id: '' })).to.equal(false);
            expect(isReactableMessage({})).to.equal(false);
            expect(isReactableMessage(undefined)).to.equal(false);
        });
    });
});
