import { RequestHandler } from 'express';
import moment from 'moment';
// eslint-disable-next-line import/extensions, import/no-unresolved
import { getBrandContext, getSearchQueryArgs, parseHeaders } from 'therr-js-utilities/http';
import { ErrorCodes, GroupRequestStatuses } from 'therr-js-utilities/constants';
import handleHttpError from '../utilities/handleHttpError';
import translate from '../utilities/translator';
import Store from '../store';
import * as globalConfig from '../../../../global-config';
import { findUsers, getUserForums } from '../api/usersService';

// CREATE
/**
 * Whether the caller (`x-userid`, which users-service reads) is an approved member of `forumId`,
 * and that group exists in the request's brand. Any role counts once approved; a pending request
 * or an invite not yet accepted does not.
 */
const isApprovedMember = (headers: any, brandVariation: string, forumId: string): Promise<boolean> => Promise.all([
    Store.forums.getForum(brandVariation as any, forumId),
    getUserForums(headers),
]).then(([forums, userGroupsResponse]) => {
    if (!forums?.length) {
        return false;
    }
    const userGroups: any[] = userGroupsResponse?.data?.userGroups || [];

    return userGroups.some((userGroup) => userGroup?.groupId === forumId
        && userGroup?.status === GroupRequestStatuses.APPROVED);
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

    return isApprovedMember(req.headers, brandVariation, forumId)
        .then((isMember) => {
            if (!isMember) {
                return handleHttpError({
                    res, message: translate(locale, 'errorMessages.forums.notAMember'), statusCode: 403, errorCode: ErrorCodes.NOT_PERMITTED,
                });
            }

            return Store.forumMessages.createForumMessage(brandVariation, {
                forumId,
                message: req.body.message,
                fromUserId: userId,
                isAnnouncement: req.body.isAnnouncement,
                fromUserLocale: locale,
            })
                .then(([forumMessage]) => res.status(201).send(forumMessage));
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
    const searchPromise = Store.forumMessages.searchForumMessages(brandVariation, forumId, searchArgs[0], searchArgs[1]);
    const countPromise = Store.forumMessages.countRecords(brandVariation, {
        filterBy,
        query,
    });

    // TODO: Fetch username and media for each user (as aggregate)
    return Promise.all([searchPromise, countPromise]).then(([results, countResult]) => {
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
    })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:FORUM_MESSAGES_ROUTES:ERROR' }));
};

export {
    createForumMessage,
    searchForumMessages,
};
