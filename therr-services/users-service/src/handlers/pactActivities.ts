import { RequestHandler } from 'express';
import { validate as isUuid } from 'uuid';
import { ErrorCodes } from 'therr-js-utilities/constants';
import { parseHeaders } from 'therr-js-utilities/http';
import Store from '../store';
import handleHttpError from '../utilities/handleHttpError';
import translate from '../utilities/translator';
import { isActivePactParticipant } from '../utilities/pactHelpers';
import { PactActivityType } from '../store/PactActivitiesStore';
import { sendPactCheer } from './helpers/pactCheers';
import {
    awardSocialEnergizerReactionAchievement,
    awardSocialEnergizerCelebrationAchievement,
} from './helpers/awardHabitAchievements';

const REACTION_TYPES: PactActivityType[] = ['reaction_added'];
const CELEBRATION_TYPES: PactActivityType[] = ['celebration_sent'];

/**
 * A cheer to one other active member (#3862). 201 when it is new, 200 when the sender already cheered
 * them today. A cheer the recipient won't be notified of answers the same as one they will.
 */
const createCheer = async (req: any, res: any, pact: any) => {
    const { locale, userId, whiteLabelOrigin } = parseHeaders(req.headers);
    // Lower-cased because Postgres matches ids in any case and the comparisons here don't.
    const targetUserId = isUuid(req.body.targetUserId) ? req.body.targetUserId.toLowerCase() : '';

    if (pact.status !== 'active') {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notActive'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    try {
        const recipientMember = targetUserId && targetUserId !== userId
            ? await Store.pactMembers.getByPactAndUser(pact.id, targetUserId)
            : undefined;
        if (!targetUserId || targetUserId === userId || !isActivePactParticipant(pact, recipientMember, targetUserId)) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.memberNotFound'),
                statusCode: 400,
                errorCode: ErrorCodes.BAD_REQUEST,
            });
        }

        const { isAlreadySent } = await sendPactCheer({
            headers: req.headers,
            pact,
            senderId: userId,
            recipientId: targetUserId,
            locale,
            whiteLabelOrigin,
        });
        return res.status(isAlreadySent ? 200 : 201).send({ pactId: pact.id, targetUserId, isAlreadySent });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACT_ACTIVITIES_ROUTES:ERROR' });
    }
};

const createActivity: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { pactId } = req.params;
    const {
        activityType, targetUserId, checkinId, data,
    } = req.body;

    if (!activityType) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.activityTypeRequired'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    const pact = await Store.pacts.getById(pactId);
    if (!pact) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    const member = await Store.pactMembers.getByPactAndUser(pactId, userId);
    if (!isActivePactParticipant(pact, member, userId)) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notParticipant'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    if (activityType === 'encouragement_sent') {
        return createCheer(req, res, pact);
    }

    return Store.pactActivities.create({
        pactId,
        userId,
        targetUserId,
        activityType: activityType as PactActivityType,
        checkinId,
        data,
    })
        .then((activity) => {
            if (REACTION_TYPES.includes(activityType)) {
                awardSocialEnergizerReactionAchievement(req.headers, 1);
            }
            if (CELEBRATION_TYPES.includes(activityType)) {
                awardSocialEnergizerCelebrationAchievement(req.headers, 1);
            }
            return res.status(201).send(activity);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PACT_ACTIVITIES_ROUTES:ERROR' }));
};

const getActivitiesByPactId: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { pactId } = req.params;
    const { limit, offset } = req.query;

    const pact = await Store.pacts.getById(pactId);
    if (!pact) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    const member = await Store.pactMembers.getByPactAndUser(pactId, userId);
    if (!isActivePactParticipant(pact, member, userId)) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notParticipant'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    return Store.pactActivities.getByPactId(
        pactId,
        limit ? parseInt(limit, 10) : undefined,
        offset ? parseInt(offset, 10) : undefined,
    )
        .then((rows) => res.status(200).send(rows))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PACT_ACTIVITIES_ROUTES:ERROR' }));
};

export {
    createActivity,
    getActivitiesByPactId,
};
