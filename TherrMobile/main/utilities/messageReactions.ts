import { IDirectMessageReaction } from 'therr-js-utilities/constants';

/**
 * Pure helpers behind long-press emoji reactions on a direct message thread
 * (routes/DirectMessage). The same rules Friends with Habits' pact chat uses
 * (routes/Pacts/pactChatState.ts on niche/HABITS-general): one reaction per person per message,
 * tapping the emoji you already chose clears it, and chips keep first-reacted order.
 *
 * Kept out of the screen so they can be pinned without rendering anything.
 */

export interface IReactionSummary {
    emoji: string;
    count: number;
    isMine: boolean;
}

/** Groups a message's reactions into chips, in first-reacted order, marking the viewer's own. */
export const summarizeReactions = (
    reactions: IDirectMessageReaction[] | undefined,
    viewerUserId: string,
): IReactionSummary[] => {
    const summaries: IReactionSummary[] = [];
    (reactions || []).forEach((reaction) => {
        const existing = summaries.find((summary) => summary.emoji === reaction.emoji);
        if (existing) {
            existing.count += 1;
            existing.isMine = existing.isMine || reaction.userId === viewerUserId;
        } else {
            summaries.push({ emoji: reaction.emoji, count: 1, isMine: reaction.userId === viewerUserId });
        }
    });
    return summaries;
};

export const getMyReaction = (
    reactions: IDirectMessageReaction[] | undefined,
    viewerUserId: string,
): string | null => (reactions || []).find((reaction) => reaction.userId === viewerUserId)?.emoji || null;

/** Tapping the emoji you already chose clears it; any other emoji replaces it. One each, server-enforced. */
export const getNextReaction = (current: string | null, tapped: string): string | null => (
    current === tapped ? null : tapped
);

/** Applies the viewer's reaction locally, so the chip moves before the server answers. */
export const applyMyReaction = (
    reactions: IDirectMessageReaction[] | undefined,
    viewerUserId: string,
    emoji: string | null,
): IDirectMessageReaction[] => {
    const others = (reactions || []).filter((reaction) => reaction.userId !== viewerUserId);
    return emoji ? [...others, { userId: viewerUserId, emoji }] : others;
};

/**
 * Whether a message can carry a reaction yet. It needs its server id: a message cached before
 * ids were kept, or one the socket has not confirmed, has nothing to attach a reaction to.
 */
export const isReactableMessage = (message: { id?: unknown } | undefined): boolean => (
    typeof message?.id === 'string' && message.id.length > 0
);
