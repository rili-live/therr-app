import {
    body,
    header,
    param,
} from 'express-validator';
// eslint-disable-next-line import/extensions, import/no-unresolved
import { SpaceBusinessStatuses } from 'therr-js-utilities/constants';
import { createAreaValidation, updateAreaValidation } from './areas';

export const getAsPostSpaceDetailsValidation = [
    param('spaceId').exists(),
    body('withMedia').isBoolean().optional(),
    body('withUser').isBoolean().optional(),
];

export const getSpaceDetailsValidation = [
    header('authorization').optional(),
    header('x-userid').optional(),
    param('spaceId').exists(),
    body('withMedia').isBoolean().optional(),
    body('withUser').isBoolean().optional(),
];

export const createSpaceValidation = [
    ...createAreaValidation,
    body('addressReadable').isString().optional(),
    body('featuredIncentiveKey').isString().optional(),
    body('featuredIncentiveValue').isNumeric().optional(),
    body('featuredIncentiveRewardKey').isString().optional(),
    body('featuredIncentiveRewardValue').isNumeric().optional(),
    body('featuredIncentiveCurrencyId').isString().optional(),
];

export const updateSpaceValidation = [
    ...updateAreaValidation,
    param('spaceId'),
];

export const getSpacePairingsValidation = [
    param('spaceId').exists(),
];

export const submitPairingFeedbackValidation = [
    param('spaceId').exists(),
    body('pairedSpaceId').isString().notEmpty(),
    body('isHelpful').isBoolean(),
];

// Shape-only check: defers full normalization to maps-service but rejects
// trivially-malformed requests at the edge so they don't burn an internal RPC.
const isOpeningHoursShape = (v: unknown): boolean => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const obj = v as Record<string, unknown>;
    return Array.isArray(obj.schema)
        && obj.schema.length > 0
        && obj.schema.every((s) => typeof s === 'string')
        && typeof obj.timezone === 'string'
        && obj.timezone.trim().length > 0;
};

export const submitCorrectionValidation = [
    param('spaceId').isUUID(),
    body('fieldName').isIn(['phoneNumber', 'websiteUrl', 'openingHours', 'businessStatus']),
    body('value').exists(),
    body('value').custom((value, { req }) => {
        const fieldName = req.body?.fieldName;
        if (fieldName === 'phoneNumber' || fieldName === 'websiteUrl') {
            if (typeof value !== 'string' || !value.trim()) {
                throw new Error(`${fieldName} value must be a non-empty string`);
            }
            return true;
        }
        if (fieldName === 'businessStatus') {
            if (!Object.values(SpaceBusinessStatuses).includes(value)) {
                throw new Error('businessStatus value is not a known status');
            }
            return true;
        }
        if (fieldName === 'openingHours') {
            if (!isOpeningHoursShape(value)) {
                throw new Error('openingHours value must be { schema: string[], timezone: string }');
            }
            return true;
        }
        return true;
    }),
];

export const getCorrectionsSummaryValidation = [
    param('spaceId').isUUID(),
];
