import { NextFunction, Request, Response } from 'express';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { ErrorCodes } from 'therr-js-utilities/constants';
import {
    getSmsDestinationTier,
    getSmsUnattestedRegions,
    SMS_DESTINATION_NOT_ALLOWED,
} from 'therr-js-utilities/sms-destination-policy';
import handleHttpError from '../../utilities/handleHttpError';
import {
    getAppAttestation,
    getSmsAppCheckMode,
    readAppCheckHeaders,
} from './appAttestation';
import canonicalizePhoneNumber from './canonicalizePhoneNumber';

/** The 405 for a number we will not text. The clients match on `INVALID_REGION`. */
export const sendRegionRefused = (err: any, res: any) => handleHttpError({
    err,
    errorCode: ErrorCodes.INVALID_REGION,
    res,
    message: 'Region not enabled for phone number',
    statusCode: 405,
});

/**
 * Refuses a number we will not text before the route's rate limiter runs.
 *
 * Such a refusal sends no text and is the same every time, but it used to cost an attempt. After two
 * of them, someone who corrected the number, or just tried again, read "Too many attempts" instead.
 *
 * It must also stay ahead of any account lookup: this answer is not rate limited, so it may not
 * depend on whether the number has an account.
 *
 * `sendVerificationSms` still makes the same checks. This only answers earlier, and passes on an
 * unreadable number and `enforce` mode. A country we never text is refused whoever asks, so a forged
 * token or a flagged sender learns nothing from it that the policy does not already say. For a country
 * only attested apps may text, a forged token is passed on, to be shadow-banned there.
 */
const refuseUntextableRegion = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const appCheck = readAppCheckHeaders(req.headers);
        const phone = canonicalizePhoneNumber(req.body?.phoneNumber);

        if (!phone) {
            return next();
        }

        let refusedBy: 'policy' | 'strict-lane' | undefined;
        let reason: string | undefined;

        if (!getSmsDestinationTier(phone.e164)) {
            refusedBy = 'policy';
        } else if (
            getSmsAppCheckMode() === 'strict-lane'
            && getSmsDestinationTier(phone.e164, getSmsUnattestedRegions(), []) !== 'core'
        ) {
            const result = await getAppAttestation(appCheck.token);

            if (result.attestation === 'unattested') {
                refusedBy = 'strict-lane';
                reason = result.reason;
            }
        }

        if (!refusedBy) {
            return next();
        }

        // `strict-lane` counts the people who would have got a text with a working App Check token.
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Verification SMS refused for its region'],
            traceArgs: {
                'sms.refusedBy': refusedBy,
                'appCheck.reason': reason,
                'appCheck.clientError': appCheck.clientError,
                'process.id': process.pid,
            },
        });

        return sendRegionRefused(new Error(SMS_DESTINATION_NOT_ALLOWED), res);
    } catch (err) {
        return next(err);
    }
};

export default refuseUntextableRegion;
