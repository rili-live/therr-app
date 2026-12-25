import {
    body,
    param,
    query,
} from 'express-validator';

export const createUserListValidation = [
    body('name').isString().isLength({ min: 1, max: 120 }),
    body('description').optional(),
    body('iconName').optional().isString(),
    body('colorHex').optional().isString().isLength({ max: 7 }),
    body('isPublic').optional().isBoolean(),
    body('isDefault').optional().isBoolean(),
];

export const getUserListsValidation = [
    query('withPreviews').optional(),
];

export const getUserListByIdValidation = [
    param('listId').isUUID(),
    query('limit').optional().isNumeric(),
    query('offset').optional().isNumeric(),
];

export const updateUserListValidation = [
    param('listId').isUUID(),
    body('name').optional().isString().isLength({ min: 1, max: 120 }),
    body('description').optional(),
    body('iconName').optional().isString(),
    body('colorHex').optional().isString().isLength({ max: 7 }),
    body('isPublic').optional().isBoolean(),
    body('isDefault').optional().isBoolean(),
];

export const deleteUserListValidation = [
    param('listId').isUUID(),
];

export const addSpaceToListValidation = [
    param('listId').isUUID(),
    body('spaceId').isUUID(),
];

export const removeSpaceFromListValidation = [
    param('listId').isUUID(),
    param('spaceId').isUUID(),
];

export const getListsForSpaceValidation = [
    param('spaceId').isUUID(),
];

// Public list lookup — x-userid is NOT required (auth-optional).
// Slug is URL-friendly lowercase with hyphens, max 100 chars (see slugify util).
export const getPublicUserListValidation = [
    param('ownerUserId').isUUID(),
    param('listSlug').isString().isLength({ min: 1, max: 100 }).matches(/^[a-z0-9-]+$/),
    query('limit').optional().isNumeric(),
    query('offset').optional().isNumeric(),
];
