import {
    body,
    param,
} from 'express-validator';

export const createForumMessageValidation = [
    body('forumId').isString().exists(),
    // No `fromUserId`: messages-service takes the sender from the verified token (`x-userid`) and
    // ignores any body value, so older clients that still send one keep working (#3349).
    body('message').isString().exists(),
];

export const reportForumMessageValidation = [
    param('forumMessageId').exists().isUUID(),
    body('reason').optional().isIn(['spam', 'scam', 'offensive', 'other']),
];
