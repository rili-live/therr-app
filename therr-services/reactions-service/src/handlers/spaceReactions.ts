import { RequestHandler } from 'express';
import KnexBuilder, { Knex } from 'knex';
import { parseHeaders } from 'therr-js-utilities/http';
import handleHttpError from '../utilities/handleHttpError';
import Store from '../store';
import translate from '../utilities/translator';
import incrementInterestEngagement from '../utilities/incrementInterestEngagement';
import validateReactionMetrics from '../utilities/validateReactionMetrics';
import pickReactionWriteFields from '../utilities/pickReactionWriteFields';
import notifyContentReported from '../utilities/notifyContentReported';
import { ensureDefaultList } from './userLists';
// import * as globalConfig from '../../../../global-config';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

// Sync the userListItems junction table with a legacy single-tap bookmark toggle.
// This keeps the new Lists feature consistent with the old userBookmarkCategory flow.
const syncListMembershipForBookmarkToggle = async (
    userId: string,
    spaceId: string,
    incomingBody: any,
    previousCategory: string | null | undefined,
) => {
    // Bail if the request didn't touch the bookmark field at all — we only care about toggles.
    if (!Object.prototype.hasOwnProperty.call(incomingBody, 'userBookmarkCategory')) {
        return;
    }

    const next = incomingBody.userBookmarkCategory;
    const hadBookmark = !!previousCategory;
    const hasBookmark = next !== null && next !== undefined && String(next).trim() !== '';

    if (hasBookmark && !hadBookmark) {
        // Newly bookmarked — ensure it's in the default "Saved" list
        const defaultList = await ensureDefaultList(userId);
        const added = await Store.userListItems.add({
            listId: defaultList.id,
            contentId: spaceId,
            contentType: 'space',
        });
        if (added) {
            await Store.userLists.incrementItemCount(defaultList.id, 1);
        }
    } else if (!hasBookmark && hadBookmark) {
        // Un-bookmarked — remove from ALL of the user's lists
        const removed = await Store.userListItems.removeAllForContent(userId, spaceId, 'space');
        // Decrement counts per affected list
        const byList: Record<string, number> = {};
        (removed || []).forEach((r: any) => {
            byList[r.listId] = (byList[r.listId] || 0) + 1;
        });
        await Promise.all(
            Object.entries(byList).map(([listId, n]) => Store.userLists.incrementItemCount(listId, -n)),
        );
    }
};

// CREATE/UPDATE
const createOrUpdateSpaceReaction = (req, res) => {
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
    return Store.spaceReactions.get({
        userId,
        spaceId: req.params.spaceId,
    }).then((existing) => {
        notifyContentReported(req, 'space', req.params.spaceId, existing?.[0]);

        if (existing?.length) {
            return Store.spaceReactions.update({
                userId,
                spaceId: req.params.spaceId,
            }, {
                ...pickReactionWriteFields('space', req.body),
                userLocale: locale,
                // Number() is load-bearing: a JSON body may carry "1" as a string, and
                // `9 + '1'` concatenates to '91' rather than adding to 10 — inflating the
                // very total the bounds above exist to cap.
                userViewCount: existing[0].userViewCount + Number(req.body.userViewCount || 0),
            })
                .then(async ([spaceReaction]) => {
                    const space = existing[0];
                    if (userId !== space.fromUserId && spaceReaction.rating > 3) {
                        incrementInterestEngagement(space.interestsKeys, 3, req.headers);
                    }
                    // Keep the lists junction table in sync when the bookmark category changes.
                    // Best-effort — failures here should not block the response.
                    try {
                        await syncListMembershipForBookmarkToggle(
                            userId,
                            req.params.spaceId,
                            req.body,
                            existing[0].userBookmarkCategory,
                        );
                    } catch (e) {
                        // eslint-disable-next-line no-console
                        console.warn('Failed to sync list membership on bookmark toggle:', e);
                    }
                    return res.status(200).send(spaceReaction);
                });
        }

        return Store.spaceReactions.create({
            userId,
            spaceId: req.params.spaceId,
            ...pickReactionWriteFields('space', req.body),
            userLocale: locale,
        }).then(async ([reaction]) => {
            try {
                await syncListMembershipForBookmarkToggle(
                    userId,
                    req.params.spaceId,
                    req.body,
                    null,
                );
            } catch (e) {
                // eslint-disable-next-line no-console
                console.warn('Failed to sync list membership on bookmark create:', e);
            }
            return res.status(200).send(reaction);
        });
    }).catch((err) => handleHttpError({ err, res, message: 'SQL:SPACE_REACTIONS_ROUTES:ERROR' }));
};

// CREATE/UPDATE
const createOrUpdateMultiSpaceReactions = async (req, res) => {
    const userId = req.headers['x-userid'];
    const locale = req.headers['x-localecode'] || 'en-us';

    if (!userId) {
        return handleHttpError({ res, message: 'Unauthorized', statusCode: 401 });
    }

    const metricsError = validateReactionMetrics(req.body, { withRating: true });
    if (metricsError) {
        return handleHttpError({ res, message: metricsError, statusCode: 400 });
    }

    const { spaceIds, recordVisit } = req.body;

    if (!spaceIds?.length) {
        return handleHttpError({ res, message: 'spaceIds is required', statusCode: 400 });
    }

    const validSpaceIds = spaceIds.filter((id) => !!id);

    // Allow-listed rather than `{ ...req.body }` minus deletes. `spaceIds` and `recordVisit` are
    // excluded by the allow-list, as are the visit columns below — those are server-derived from
    // `recordVisit` and must not be settable directly.
    const params = pickReactionWriteFields('space', req.body);

    const now = new Date();

    // Build visit-aware params for updates
    const updateParams: any = {
        ...params,
        userLocale: locale,
    };

    // Build visit-aware params for creates
    const createParams: any = {
        ...params,
        userLocale: locale,
    };

    if (recordVisit) {
        // For updates: increment visitCount and set timestamps using raw SQL
        updateParams.visitCount = knexBuilder.raw('"visitCount" + 1');
        updateParams.visitedAt = knexBuilder.raw('COALESCE("visitedAt", ?)', [now]);
        updateParams.lastVisitedAt = now;

        // For creates: set initial visit data
        createParams.visitedAt = now;
        createParams.lastVisitedAt = now;
        createParams.visitCount = 1;
    }

    // TODO: Use INSERT...ON CONFLICT...MERGE
    // Use the resulting created at vs. updated at to determine if this was an INSERT or an UPDATE
    try {
        const existing = await Store.spaceReactions.get({
            userId,
        }, validSpaceIds);

        const existingMapped = {};
        const existingReactions: string[][] = existing.map((reaction) => {
            existingMapped[reaction.spaceId] = reaction;
            return [userId, reaction.spaceId];
        });
        let updatedReactions;
        if (existing?.length) {
            updatedReactions = await Store.spaceReactions.update({}, updateParams, {
                columns: ['userId', 'spaceId'],
                whereInArray: existingReactions,
            });
        }

        const createArray = validSpaceIds
            .filter((id) => !existingMapped[id])
            .map((spaceId) => ({
                userId,
                spaceId,
                ...createParams,
            }));

        const createdReactions = await Store.spaceReactions.create(createArray);
        return res.status(200).send({
            created: createdReactions,
            updated: updatedReactions,
        });
    } catch (err) {
        return handleHttpError({ err: err as Error, res, message: 'SQL:SPACE_REACTIONS_ROUTES:ERROR' });
    }
};

// READ
const getSpaceReactions: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];

    if (!userId) {
        return handleHttpError({ res, message: 'Unauthorized', statusCode: 401 });
    }

    const spaceIds = req.query?.spaceIds?.split(',');
    const queryParams: any = {
        userId,
    };

    if (queryParams.spaceId) {
        queryParams.spaceId = parseInt(queryParams.spaceId, 10);
    }

    delete queryParams.spaceIds;

    return Store.spaceReactions.get(queryParams, spaceIds, {
        limit: parseInt(req.query.limit, 10),
        offset: 0,
        order: req.query.order || 'DESC',
    })
        .then(([spaces]) => res.status(200).send(spaces))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:SPACE_REACTIONS_ROUTES:ERROR' }));
};

const getSpaceRatings: RequestHandler = (req: any, res: any) => {
    const spaceId = req.params.spaceId;
    return Store.spaceReactions.getRatingsBySpaceId({ spaceId }, parseInt(req.query.limit || 100, 10))
        .then((reactions) => {
            const ratings = reactions
                .map((reaction) => reaction.rating);

            const totalRatings = ratings.length;
            const sum = ratings.reduce((acc, curr) => acc + curr, 0);
            const avgRating = totalRatings > 0 ? Math.round((sum / totalRatings) * 10) / 10 : null;

            res.status(200).send({ avgRating, totalRatings });
        })
        .catch((err) => {
            handleHttpError({ err, res, message: 'SQL:SPACE_REACTIONS_ROUTES:ERROR' });
        });
};

const getReactionsBySpaceId: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];
    const locale = req.headers['x-localecode'] || 'en-us';
    const { spaceId } = req.params;

    if (!userId) {
        return handleHttpError({ res, message: 'Unauthorized', statusCode: 401 });
    }

    return Store.spaceReactions.get({
        userId,
        spaceId,
    }).then((spaceReaction: any) => {
        if (!spaceReaction?.length || !spaceReaction[0].userHasActivated) {
            return handleHttpError({
                res,
                message: translate(locale, 'spaceReactions.spaceNotActivated'),
                statusCode: 403,
            });
        }

        return Store.spaceReactions.getBySpaceId({
            spaceId,
        }, parseInt(req.query.limit || 100, 10))
            .then(([reaction]) => res.status(200).send(reaction))
            .catch((err) => handleHttpError({ err, res, message: 'SQL:SPACE_REACTIONS_ROUTES:ERROR' }));
    });
};

const findSpaceReactions: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];
    // const locale = req.headers['x-localecode'] || 'en-us';

    if (!userId) {
        return handleHttpError({ res, message: 'Unauthorized', statusCode: 401 });
    }

    const {
        spaceIds,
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

    return Store.spaceReactions.get(conditions, spaceIds, {
        limit,
        offset,
        order,
    })
        .then((reactions) => res.status(200).send({
            reactions,
        }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:SPACE_REACTIONS_ROUTES:ERROR' }));
};

const getBatchSpaceRatings: RequestHandler = (req: any, res: any) => {
    const { spaceIds } = req.body;

    if (!spaceIds?.length) {
        return res.status(200).send({});
    }

    return Store.spaceReactions.getBatchRatings(spaceIds)
        .then((rows) => {
            const ratingsMap = {};
            rows.forEach((row) => {
                ratingsMap[row.spaceId] = {
                    avgRating: row.avgRating ? Math.round(parseFloat(row.avgRating) * 10) / 10 : null,
                    totalRatings: parseInt(row.totalRatings, 10) || 0,
                };
            });
            res.status(200).send(ratingsMap);
        })
        .catch((err) => {
            handleHttpError({ err, res, message: 'SQL:SPACE_REACTIONS_ROUTES:ERROR' });
        });
};

const countSpaceReactions: RequestHandler = async (req: any, res: any) => {
    // const userId = req.headers['x-userid'];
    const locale = req.headers['x-localecode'] || 'en-us';
    const {
        spaceId,
    } = req.params;

    return Store.spaceReactions.getCounts([spaceId], {})
        .then(([space]) => res.status(200).send({
            spaceId: space?.spaceId,
            count: space?.count || 0,
        }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:SPACE_REACTIONS_ROUTES:ERROR' }));
};

const getVisitedSpaces: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];

    if (!userId) {
        return handleHttpError({ res, message: 'Unauthorized', statusCode: 401 });
    }

    return Store.spaceReactions.getVisitedSpaces(
        userId,
        parseInt(req.query.limit || 100, 10),
        parseInt(req.query.offset || 0, 10),
        req.query.order || 'DESC',
    )
        .then((reactions) => res.status(200).send({ reactions }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:SPACE_REACTIONS_ROUTES:ERROR' }));
};

export {
    getSpaceReactions,
    getSpaceRatings,
    getBatchSpaceRatings,
    getReactionsBySpaceId,
    getVisitedSpaces,
    createOrUpdateSpaceReaction,
    createOrUpdateMultiSpaceReactions,
    findSpaceReactions,
    countSpaceReactions,
};
