import {
    body,
    param,
} from 'express-validator';

export const createDirectMessageValidation = [
    body('toUserId').isString().exists(),
    body('fromUserId').isString().exists(),
    body('message').isString().exists(),
    body('isUnread').isBoolean().exists(),
];

// `emoji` is a string to set or replace the caller's reaction, or null to clear it. Membership
// in the curated set (DIRECT_MESSAGE_REACTIONS) is checked by messages-service, which owns it.
export const setDirectMessageReactionValidation = [
    param('directMessageId').exists().isUUID(),
    body('emoji').exists().custom((value) => value === null || (typeof value === 'string' && value.length <= 16)),
];
