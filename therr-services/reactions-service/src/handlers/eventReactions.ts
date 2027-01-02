import { RequestHandler } from 'express';
import { parseHeaders } from 'therr-js-utilities/http';
import handleHttpError from '../utilities/handleHttpError';
import Store from '../store';
import translate from '../utilities/translator';
import incrementInterestEngagement from '../utilities/incrementInterestEngagement';
import validateReactionMetrics from '../utilities/validateReactionMetrics';
import pickReactionWriteFields from '../utilities/pickReactionWriteFields';
import notifyContentReported from '../utilities/notifyContentReported';

// CREATE/UPDATE
const createOrUpdateEventReaction = (req, res) => {
    const {
        authorization,
        locale,
        userId,
        whiteLabelOrigin,
    } = parseHeaders(req.headers);

    const metricsError = validateReactionMetrics(req.body, { withRating: true });
    if (metricsError) {
        return handleHttpError({ res, message: metricsError, statusCode: 400 });
    }

    // TODO: Use INSERT...ON CONFLICT...MERGE
    // Use the resulting created at vs. updated at to determine if this was an INSERT or an UPDATE
    return Store.eventReactions.get({
        userId,
        eventId: req.params.eventId,
    }).then((existing) => {
        notifyContentReported(req, 'event', req.params.eventId, existing?.[0]);

        if (existing?.length) {
            return Store.eventReactions.update({
                userId,
                eventId: req.params.eventId,
            }, {
                ...pickReactionWriteFields('event', req.body),
                userLocale: locale,
                // Number() is load-bearing: a JSON body may carry "1" as a string, and
                // `9 + '1'` concatenates to '91' rather than adding to 10 — inflating the
                // very total the bounds above exist to cap.
                userViewCount: existing[0].userViewCount + Number(req.body.userViewCount || 0),
            })
                .then(([eventReaction]) => {
                    const event = existing[0];
                    if (userId !== event.fromUserId && eventReaction.attendingCount > 0) {
                        incrementInterestEngagement(event.interestsKeys, 3, req.headers);
                    }
                    return res.status(200).send(eventReaction);
                });
        }

        return Store.eventReactions.create({
            userId,
            eventId: req.params.eventId,
            ...pickReactionWriteFields('event', req.body),
            userLocale: locale,
        }).then(([reaction]) => res.status(200).send(reaction));
    }).catch((err) => handleHttpError({ err, res, message: 'SQL:EVENT_REACTIONS_ROUTES:ERROR' }));
};

// CREATE/UPDATE
const createOrUpdateMultiEventReactions = (req, res) => {
    const userId = req.headers['x-userid'];
    const locale = req.headers['x-localecode'] || 'en-us';

    if (!userId) {
        return handleHttpError({ res, message: 'Unauthorized', statusCode: 401 });
    }

    const metricsError = validateReactionMetrics(req.body, { withRating: true });
    if (metricsError) {
        return handleHttpError({ res, message: metricsError, statusCode: 400 });
    }

    const { eventIds } = req.body;

    if (!eventIds?.length) {
        return handleHttpError({ res, message: 'eventIds is required', statusCode: 400 });
    }

    const validEventIds = eventIds.filter((id) => !!id);

    // Allow-listed rather than `{ ...req.body }` minus deletes: `eventIds` is excluded by the
    // allow-list, as is every server-derived column the spread used to carry through.
    const params = pickReactionWriteFields('event', req.body);

    // TODO: Use INSERT...ON CONFLICT...MERGE
    // Use the resulting created at vs. updated at to determine if this was an INSERT or an UPDATE
    return Store.eventReactions.get({
        userId,
    }, validEventIds).then((existing) => {
        const existingMapped = {};
        const existingReactions: string[][] = existing.map((reaction) => {
            existingMapped[reaction.eventId] = reaction;
            return [userId, reaction.eventId];
        });
        let updatedReactions;
        if (existing?.length) {
            Store.eventReactions.update({}, {
                ...params,
                userLocale: locale,
            }, {
                columns: ['userId', 'eventId'],
                whereInArray: existingReactions,
            })
                .then((eventReactions) => { updatedReactions = eventReactions; });
        }

        const createArray = validEventIds
            .filter((id) => !existingMapped[id])
            .map((eventId) => ({
                userId,
                eventId,
                ...params,
                userLocale: locale,
            }));

        return Store.eventReactions.create(createArray).then((createdReactions) => res.status(200).send({
            created: createdReactions,
            updated: updatedReactions,
        }));
    }).catch((err) => handleHttpError({ err, res, message: 'SQL:EVENT_REACTIONS_ROUTES:ERROR' }));
};

const createOrUpdateMultiUserReactions = (req, res) => {
    const locale = req.headers['x-localecode'] || 'en-us';

    const { eventId, userIds } = req.body;

    if (!eventId) {
        return handleHttpError({ res, message: 'eventId is required', statusCode: 400 });
    }

    const metricsError = validateReactionMetrics(req.body, { withRating: true });
    if (metricsError) {
        return handleHttpError({ res, message: metricsError, statusCode: 400 });
    }

    if (!userIds?.length) {
        return handleHttpError({ res, message: 'userIds is required', statusCode: 400 });
    }

    const validUserIds = userIds.filter((id) => !!id);

    // Allow-listed rather than `{ ...req.body }` minus deletes. This route writes rows for *other*
    // users (every member of the event's group), so an unfiltered spread let its caller set any
    // column on someone else's reaction. `userIds` and `eventId` are excluded by the allow-list;
    // `eventId` is applied explicitly per row below.
    const params = pickReactionWriteFields('event', req.body);

    return Store.eventReactions.get({
        eventId,
    }, undefined, validUserIds).then((existing) => {
        const existingMapped = {};
        const existingReactions: string[][] = existing.map((reaction) => {
            existingMapped[reaction.userId] = reaction;
            return [reaction.userId, reaction.eventId];
        });
        let updatedReactions;
        if (existing?.length) {
            Store.eventReactions.update({}, {
                userLocale: locale,
            }, {
                columns: ['userId', 'eventId'],
                whereInArray: existingReactions,
            })
                .then((eventReactions) => { updatedReactions = eventReactions; });
        }

        const createArray = validUserIds
            .filter((id) => !existingMapped[id])
            .map((uId) => ({
                userId: uId,
                eventId,
                ...params,
                userLocale: locale,
            }));

        return Store.eventReactions.create(createArray).then((createdReactions) => res.status(200).send({
            created: createdReactions,
            updated: updatedReactions,
        }));
    }).catch((err) => handleHttpError({ err, res, message: 'SQL:EVENT_REACTIONS_ROUTES:ERROR' }));
};

// READ
const getEventReactions: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];

    if (!userId) {
        return handleHttpError({ res, message: 'Unauthorized', statusCode: 401 });
    }

    const eventIds = req.query?.eventIds?.split(',');
    const queryParams: any = {
        userId,
    };

    if (queryParams.eventId) {
        queryParams.eventId = parseInt(queryParams.eventId, 10);
    }

    delete queryParams.eventIds;

    return Store.eventReactions.get(queryParams, eventIds, undefined, {
        limit: parseInt(req.query.limit, 10),
        offset: 0,
        order: req.query.order || 'DESC',
    })
        .then(([events]) => res.status(200).send(events))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:EVENT_REACTIONS_ROUTES:ERROR' }));
};

const getEventRatings: RequestHandler = (req: any, res: any) => {
    const eventId = req.params.eventId;
    return Store.eventReactions.getRatingsByEventId({ eventId }, parseInt(req.query.limit || 100, 10))
        .then((reactions) => {
            const ratings = reactions
                .map((reaction) => reaction.rating);

            const totalRatings = ratings.length;
            const sum = ratings.reduce((acc, curr) => acc + curr, 0);
            const avgRating = totalRatings > 0 ? Math.round((sum / totalRatings) * 10) / 10 : null;

            res.status(200).send({ avgRating, totalRatings });
        })
        .catch((err) => {
            handleHttpError({ err, res, message: 'SQL:EVENT_REACTIONS_ROUTES:ERROR' });
        });
};

const getReactionsByEventId: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];
    const locale = req.headers['x-localecode'] || 'en-us';
    const { eventId } = req.params;

    if (!userId) {
        return handleHttpError({ res, message: 'Unauthorized', statusCode: 401 });
    }

    return Store.eventReactions.get({
        userId,
        eventId,
    }).then((eventReaction: any) => {
        if (!eventReaction?.length || !eventReaction[0].userHasActivated) {
            return handleHttpError({
                res,
                message: translate(locale, 'eventReactions.eventNotActivated'),
                statusCode: 403,
            });
        }

        return Store.eventReactions.getByEventId({
            eventId,
        }, parseInt(req.query.limit || 100, 10))
            .then(([reaction]) => res.status(200).send(reaction))
            .catch((err) => handleHttpError({ err, res, message: 'SQL:EVENT_REACTIONS_ROUTES:ERROR' }));
    });
};

const findEventReactions: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];
    // const locale = req.headers['x-localecode'] || 'en-us';

    if (!userId) {
        return handleHttpError({ res, message: 'Unauthorized', statusCode: 401 });
    }

    const {
        eventIds,
        userHasActivated,
        limit,
        offset,
        order,
    } = req.body;

    const conditions: any = {
        userId,
    };

    if (userHasActivated != null) {
        conditions.userHasActivated = userHasActivated;
    }

    return Store.eventReactions.get(conditions, eventIds, undefined, {
        limit,
        offset,
        order,
    })
        .then((reactions) => res.status(200).send({
            reactions,
        }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:EVENT_REACTIONS_ROUTES:ERROR' }));
};

const getBatchEventRatings: RequestHandler = (req: any, res: any) => {
    const { eventIds } = req.body;

    if (!eventIds?.length) {
        return res.status(200).send({});
    }

    return Store.eventReactions.getBatchRatings(eventIds)
        .then((rows) => {
            const ratingsMap = {};
            rows.forEach((row) => {
                ratingsMap[row.eventId] = {
                    avgRating: row.avgRating ? Math.round(parseFloat(row.avgRating) * 10) / 10 : null,
                    totalRatings: parseInt(row.totalRatings, 10) || 0,
                };
            });
            res.status(200).send(ratingsMap);
        })
        .catch((err) => {
            handleHttpError({ err, res, message: 'SQL:EVENT_REACTIONS_ROUTES:ERROR' });
        });
};

const countEventReactions: RequestHandler = async (req: any, res: any) => {
    // const userId = req.headers['x-userid'];
    const locale = req.headers['x-localecode'] || 'en-us';
    const {
        eventId,
    } = req.params;

    return Store.eventReactions.getCounts([eventId], {})
        .then(([event]) => res.status(200).send({
            eventId: event?.eventId,
            count: event?.count || 0,
        }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:EVENT_REACTIONS_ROUTES:ERROR' }));
};

export {
    getEventReactions,
    getEventRatings,
    getBatchEventRatings,
    getReactionsByEventId,
    createOrUpdateEventReaction,
    createOrUpdateMultiEventReactions,
    createOrUpdateMultiUserReactions,
    findEventReactions,
    countEventReactions,
};
