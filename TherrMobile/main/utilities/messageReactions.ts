/**
 * Pure helpers behind long-press emoji reactions on a direct message thread
 * (routes/DirectMessage). They live in therr-js-utilities so the web messaging panel renders and
 * toggles the same thread the same way (#3353); this module only re-exports them so the screen's
 * imports stay put.
 */
export {
    applyMyReaction,
    getMyReaction,
    getNextReaction,
    isReactableMessage,
    summarizeReactions,
} from 'therr-js-utilities/constants';
export type { IReactionSummary } from 'therr-js-utilities/constants';
