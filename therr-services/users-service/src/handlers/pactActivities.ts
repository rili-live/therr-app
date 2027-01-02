import { RequestHandler } from 'express';
import { validate as isUuid } from 'uuid';
import { ErrorCodes } from 'therr-js-utilities/constants';
import { parseHeaders } from 'therr-js-utilities/http';
import Store from '../store';
import handleHttpError from '../utilities/handleHttpError';
import translate from '../utilities/translator';
import { isActivePactParticipant } from '../utilities/pactHelpers';
import { normalizeDateString } from '../utilities/streakHelpers';
import { PactActivityType } from '../store/PactActivitiesStore';
import { sendPactCheer } from './helpers/pactCheers';
import { awardSocialEnergizerCelebrationAchievement } from './helpers/awardHabitAchievements';

/** Lower-cased because Postgres matches ids in any case and the comparisons here don't. */
const normalizeId = (id: any): string => (isUuid(id) ? id.toLowerCase() : '');

const isOtherActiveMember = async (pact: any, userId: string, targetUserId: string): Promise<boolean> => {
    if (!targetUserId || targetUserId === userId) {
        return false;
    }
    const member = await Store.pactMembers.getByPactAndUser(pact.id, targetUserId);
    return isActivePactParticipant(pact, member, targetUserId);
};

/**
 * A cheer to one other active member (#3862). 201 when it is new, 200 when the sender already cheered
 * them today. A cheer the recipient won't be notified of answers the same as one they will.
 */
const createCheer = async (req: any, res: any, pact: any) => {
    const { locale, userId, whiteLabelOrigin } = parseHeaders(req.headers);
    const targetUserId = normalizeId(req.body.targetUserId);

    if (pact.status !== 'active') {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notActive'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    try {
        if (!await isOtherActiveMember(pact, userId, targetUserId)) {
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

/**
 * The check-in a celebration can count for towards "Milestone Maker" (#3921): a completed one on the pact's
 * habit, by another active member of a running pact. The once-only claim is keyed on that habit day, so a
 * celebration without one is recorded but earns nothing.
 */
const getCelebratedCheckin = async (
    pact: any,
    userId: string,
    targetUserId: string,
    checkinId: string,
): Promise<any | undefined> => {
    if (pact.status !== 'active' || !checkinId || !await isOtherActiveMember(pact, userId, targetUserId)) {
        return undefined;
    }
    const checkin = await Store.habitCheckins.getById(checkinId);
    const isCountable = checkin?.userId === targetUserId
        && checkin.habitGoalId === pact.habitGoalId
        && checkin.status === 'completed';
    return isCountable ? checkin : undefined;
};

const createCelebration = async (req: any, res: any, pact: any) => {
    const { userId } = parseHeaders(req.headers);
    const { data } = req.body;
    const targetUserId = normalizeId(req.body.targetUserId);
    const checkinId = normalizeId(req.body.checkinId);

    try {
        const checkin = await getCelebratedCheckin(pact, userId, targetUserId, checkinId);
        if (!checkin) {
            const activity = await Store.pactActivities.create({
                pactId: pact.id,
                userId,
                targetUserId: req.body.targetUserId,
                activityType: 'celebration_sent',
                checkinId: req.body.checkinId,
                data,
            });
            return res.status(201).send(activity);
        }

        const celebration = await Store.pactActivities.createCelebration({
            pactId: pact.id,
            userId,
            targetUserId,
            checkinId,
            habitGoalId: checkin.habitGoalId,
            scheduledDate: normalizeDateString(checkin.scheduledDate),
            data,
        });
        if (!celebration) {
            return res.status(200).send({
                pactId: pact.id, targetUserId, checkinId, isAlreadySent: true,
            });
        }
        awardSocialEnergizerCelebrationAchievement(req.headers, 1);
        return res.status(201).send(celebration);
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

    if (activityType === 'celebration_sent') {
        return createCelebration(req, res, pact);
    }

    // Nothing recorded below earns an achievement: these types have no limit on repeats (#3921).
    return Store.pactActivities.create({
        pactId,
        userId,
        targetUserId,
        activityType: activityType as PactActivityType,
        checkinId,
        data,
    })
        .then((activity) => res.status(201).send(activity))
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
