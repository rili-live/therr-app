import {
    body,
    param,
} from 'express-validator';

export const createDirectMessageValidation = [
    body('toUserId').isString().exists(),
    // No `fromUserId`: messages-service takes the sender from the verified token (`x-userid`) and
    // ignores any body value, so older clients that still send one keep working (#3349).
    body('message').isString().exists(),
    body('isUnread').isBoolean().exists(),
];

export const reportDirectMessageValidation = [
    param('directMessageId').exists().isUUID(),
    body('reason').optional().isIn(['spam', 'scam', 'offensive', 'other']),
];

// `emoji` is a string to set or replace the caller's reaction, or null to clear it. Membership
// in the curated set (DIRECT_MESSAGE_REACTIONS) is checked by messages-service, which owns it.
export const setDirectMessageReactionValidation = [
    param('directMessageId').exists().isUUID(),
    body('emoji').exists().custom((value) => value === null || (typeof value === 'string' && value.length <= 16)),
];
