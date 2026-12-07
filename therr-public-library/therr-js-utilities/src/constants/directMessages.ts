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
