import {
    body,
    query,
    param,
} from 'express-validator';
import { Reactions } from 'therr-js-utilities/constants';

export const searchActiveThoughtsValidation = [
    body('offset').exists(),
    body('limit').optional(),
    body('order').optional(),
    body('blockedUsers').exists().isArray(),
    body('shouldHideMatureContent').exists().isBoolean(),
    body('withUser').isBoolean().optional(),
    body('withReplies').isBoolean().optional(),
    body('lastContentCreatedAt').optional(),
    body('authorId').optional(),
];

export const createOrUpdateThoughtReactionValidation = [
    param('thoughtId').isString().exists(),
    body('userViewCount').isInt({
        min: Reactions.USER_VIEW_COUNT_MIN,
        max: Reactions.USER_VIEW_COUNT_MAX,
    }).optional(),
    body('userHasActivated').isBoolean().optional(),
    body('userHasLiked').isBoolean().optional(),
    body('userHasSuperLiked').isBoolean().optional(),
    body('userHasDisliked').isBoolean().optional(),
    body('userHasReported').isBoolean().optional(),
    body('userHasSuperDisliked').isBoolean().optional(),
    body('userBookmarkCategory').optional(),
    body('userBookmarkPriority').isInt({
        min: Reactions.USER_BOOKMARK_PRIORITY_MIN,
        max: Reactions.USER_BOOKMARK_PRIORITY_MAX,
    }).optional(),
];

export const getThoughtReactionsValidation = [
    query('thoughtId').optional(),
    query('thoughtIds').optional(),
    query('limit').optional(),
];

export const getThoughtReactionsByThoughtIdValidation = [
    param('thoughtId').exists(),
    query('limit').optional(),
];

export const findThoughtReactionsDynamicValidation = [
    body('thoughtIds').exists(),
    body('userHasActivated').optional(),
    body('limit').optional(),
    body('order').optional(),
    body('offset').optional(),
];

export const searchBookmarkedThoughtsValidation = searchActiveThoughtsValidation;
