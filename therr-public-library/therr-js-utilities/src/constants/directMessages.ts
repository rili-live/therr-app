/**
 * The curated emoji set a direct message can be reacted with — the long-press picker on the
 * mobile DM thread, and the only values messages-service accepts.
 *
 * A closed list, not free-form emoji, for the same reasons as the pact chat's set
 * (users-service handlers/pactChat.ts): it keeps the stored column honest, the picker a single
 * row, and lets server and client agree from one source. Order is the picker's order.
 *
 * Changing it is safe in one direction only: adding an emoji is fine; removing one leaves rows
 * holding it, which still render but can no longer be set.
 */
export const DIRECT_MESSAGE_REACTIONS: readonly string[] = ['❤️', '😂', '👍', '🔥', '😮', '😢'];

/** One reaction per person per message: a reaction is the reacting user's id and their emoji. */
export interface IDirectMessageReaction {
    userId: string;
    emoji: string;
}

export const isDirectMessageReaction = (emoji: unknown): emoji is string => (
    typeof emoji === 'string' && DIRECT_MESSAGE_REACTIONS.includes(emoji)
);

/*
 * Pure display and toggle rules for direct message reactions, shared by the mobile DM thread
 * (TherrMobile routes/DirectMessage) and the web messaging panel (therr-client-web
 * MessagingContainer), so both clients render one thread the same way (#3353). The same rules as
 * Friends with Habits' pact chat: one reaction per person per message, tapping the emoji you
 * already chose clears it, and chips keep first-reacted order.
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
