import { RequestHandler } from 'express';
import moment from 'moment';
// eslint-disable-next-line import/extensions, import/no-unresolved
import { getBrandContext, getSearchQueryArgs, parseHeaders } from 'therr-js-utilities/http';
import { ErrorCodes, GroupRequestStatuses } from 'therr-js-utilities/constants';
import handleHttpError from '../utilities/handleHttpError';
import translate from '../utilities/translator';
import Store from '../store';
import { maskUnsafeText } from '../utilities/contentSafety';
import * as globalConfig from '../../../../global-config';
import { findUsers, getUserForums } from '../api/usersService';

// CREATE
/**
 * What the caller (`x-userid`, which users-service reads) may do in `forumId`, within the
 * request's brand.
 *
 * - Post: approved members only, in any role (#3356).
 * - Read: anyone signed in for a public group. For a private one: its creator, its approved
 *   members, and people invited to it (`pending`), who also see it in their group list before
 *   accepting (`searchForums`).
 */
const getForumAccess = (headers: any, brandVariation: string, forumId: string) => Promise.all([
    Store.forums.getForum(brandVariation as any, forumId),
    getUserForums(headers),
]).then(([forums, userGroupsResponse]) => {
    const forum = forums?.[0];
    if (!forum) {
        return { exists: false, canPost: false, canRead: false };
    }
    const userGroups: any[] = userGroupsResponse?.data?.userGroups || [];
    const status = userGroups.find((userGroup) => userGroup?.groupId === forumId)?.status;
    const canPost = status === GroupRequestStatuses.APPROVED;

    return {
        exists: true,
        canPost,
        canRead: !!forum.isPublic
            || canPost
            || status === GroupRequestStatuses.PENDING
            || forum.authorId === parseHeaders(headers).userId,
    };
});

// The sender is always the authenticated caller (`x-userid`); a `fromUserId` in the body is
// ignored, so no client can post to a group as someone else (#3349). Only approved members of the
// group, in the request's brand, may post in it (#3356); anyone else gets a 403 and nothing is stored.
const createForumMessage = (req, res) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { brandVariation } = getBrandContext(req.headers);
    const { forumId } = req.body || {};

    if (!userId) {
        return handleHttpError({ res, message: translate(locale, 'errorMessages.accessDenied'), statusCode: 401 });
    }

    if (!forumId) {
        return handleHttpError({
            res, message: translate(locale, 'errorMessages.forums.forumNotFound'), statusCode: 404, errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    const message = maskUnsafeText(req.body.message);

    return getForumAccess(req.headers, brandVariation, forumId)
        .then(({ canPost, canRead }) => {
            if (!canPost) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.forums.notAMember'),
                    statusCode: 403,
                    errorCode: ErrorCodes.NOT_PERMITTED,
                    // websocket-service posts the join announcement here, and lets a non-member
                    // into the live room only if they may read the group.
                    resBody: { canRead },
                });
            }

            return Store.forumMessages.createForumMessage(brandVariation, {
                forumId,
                message,
                fromUserId: userId,
                isAnnouncement: req.body.isAnnouncement,
                fromUserLocale: locale,
            })
                // `message` is the text as stored: websocket-service relays it instead of what was typed
                .then(([forumMessage]) => res.status(201).send({ ...forumMessage, message }));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:FORUM_MESSAGES_ROUTES:ERROR' }));
};

// READ
const searchForumMessages: RequestHandler = (req: any, res: any) => {
    const {
        authorization,
        locale,
        userId,
    } = parseHeaders(req.headers);
    const { brandVariation } = getBrandContext(req.headers);
    const {
        filterBy,
        query,
        itemsPerPage,
        pageNumber,
    } = req.query;
    const { forumId } = req.params;
    const integerColumns = [];
    const searchArgs = getSearchQueryArgs(req.query, integerColumns);

    if (!userId) {
        return handleHttpError({ res, message: translate(locale, 'errorMessages.accessDenied'), statusCode: 401 });
    }

    // TODO: Fetch username and media for each user (as aggregate)
    return getForumAccess(req.headers, brandVariation, forumId).then(({ exists, canRead }) => {
        if (!exists) {
            return handleHttpError({
                res, message: translate(locale, 'errorMessages.forums.forumNotFound'), statusCode: 404, errorCode: ErrorCodes.NOT_FOUND,
            });
        }
        if (!canRead) {
            return handleHttpError({
                res, message: translate(locale, 'errorMessages.forums.privateGroup'), statusCode: 403, errorCode: ErrorCodes.NOT_PERMITTED,
            });
        }

        return Promise.all([
            Store.forumMessages.searchForumMessages(brandVariation, forumId, searchArgs[0], searchArgs[1]),
            Store.forumMessages.countRecords(brandVariation, { filterBy, query }),
        ]).then(([results, countResult]) => {
            const userIdSet = new Set<any>();
            results.forEach((result) => userIdSet.add(result.fromUserId));
            const userIds = [...userIdSet];

            return findUsers(req.headers, userIds).then((usersResponse) => {
                const users: any[] = usersResponse.data;
                const usersById = users.reduce((acc, cur) => ({
                    ...acc,
                    [cur.id]: cur,
                }), {});

                const response = {
                    results: results // TODO: RFRONT-25 - localize dates
                        .map((result) => {
                            const user = usersById[result.fromUserId];
                            return {
                                ...result,
                                createdAt: moment(result.createdAt).format('M/D/YY, h:mma'),
                                createdAtUnformatted: result.createdAt,
                                fromUserName: user?.userName,
                                fromUserFirstName: user?.firstName,
                                fromUserLastName: user?.lastName,
                                fromUserMedia: user?.media || {},
                                fromUserIsSuperUser: user?.isSuperUser || false,
                            };
                        }),
                    pagination: {
                        totalItems: Number(countResult[0].count),
                        itemsPerPage: Number(itemsPerPage),
                        pageNumber: Number(pageNumber),
                    },
                };

                return res.status(200).send(response);
            });
        });
    })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:FORUM_MESSAGES_ROUTES:ERROR' }));
};

export {
    createForumMessage,
    getForumAccess,
    searchForumMessages,
};
