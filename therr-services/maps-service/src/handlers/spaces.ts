import path from 'path';
import { getSearchQueryArgs, getSearchQueryString, parseHeaders } from 'therr-js-utilities/http';
import {
    AccessLevels,
    ErrorCodes,
    MetricNames,
    MetricValueTypes,
} from 'therr-js-utilities/constants';
import { internalRestRequest } from 'therr-js-utilities/internal-rest-request';
import submitToIndexNow from 'therr-js-utilities/index-now';
import { RequestHandler } from 'express';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { storage } from '../api/aws';
import areaMetricsService from '../api/areaMetricsService';
import * as globalConfig from '../../../../global-config';
import getReactions, { countReactions } from '../utilities/getReactions';
import getEmptySearchResponse from '../utilities/getEmptySearchResponse';
import handleHttpError from '../utilities/handleHttpError';
import keepTestAccountContentPrivate from '../utilities/keepTestAccountContentPrivate';
import translate from '../utilities/translator';
import Store from '../store';
import { checkIsMediaSafeForWork } from './helpers';
import { isTextUnsafe } from '../utilities/contentSafety';
import userMetricsService from '../api/userMetricsService';
import getUserOrganizations from '../utilities/getUserOrganizations';
import { SUPER_ADMIN_ID } from '../constants';
import incrementInterestEngagement from '../utilities/incrementInterestEngagement';

const MAX_DISTANCE_TO_ADDRESS_METERS = 2000;

// CREATE
const createSpace = async (req, res) => {
    keepTestAccountContentPrivate(req);

    const {
        authorization,
        locale,
        userId,
        userOrgsAccess,
        whiteLabelOrigin,
    } = parseHeaders(req.headers);

    const isDuplicate = await Store.spaces.get({
        fromUserId: userId,
        message: req.body.message,
        notificationMsg: req.body.notificationMsg,
    })
        .then((spaces) => spaces?.length);

    if (isDuplicate) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.posts.duplicatePost'),
            statusCode: 400,
            errorCode: ErrorCodes.DUPLICATE_POST,
        });
    }

    const {
        hashTags,
        media,
        message,
        notificationMsg,
    } = req.body;

    // Validate organizationId if provided (user must have admin/manager access for that org)
    if (req.body.organizationId) {
        const orgAccess = userOrgsAccess[req.body.organizationId];
        const hasOrgWriteAccess = orgAccess
            && (orgAccess.includes(AccessLevels.ORGANIZATIONS_ADMIN)
                || orgAccess.includes(AccessLevels.ORGANIZATIONS_MANAGER));

        if (!hasOrgWriteAccess) {
            return handleHttpError({
                res,
                message: 'You do not have permission to create spaces for this organization',
                statusCode: 403,
                errorCode: ErrorCodes.ACCESS_DENIED,
            });
        }
    }

    const isTextMature = isTextUnsafe([notificationMsg, message, hashTags]);

    return Store.spaces.createSpace({
        ...req.body,
        locale,
        fromUserId: userId,
    })
        .then(([space]) => internalRestRequest({
            headers: req.headers,
        }, { // Create companion reaction for user's own space
            method: 'post',
            url: `${globalConfig[process.env.NODE_ENV].baseReactionsServiceRoute}/space-reactions/${space.id}`,
            headers: {
                authorization,
                'x-localecode': locale,
                'x-userid': userId,
                'x-therr-origin-host': whiteLabelOrigin,
            },
            data: {
                userHasActivated: true,
            },
        }).then(({ data: reaction }) => {
            logSpan({
                level: 'info',
                messageOrigin: 'API_SERVER',
                messages: ['Space Created'],
                traceArgs: {
                    // TODO: Add a sentiment analysis score property
                    action: 'create-space',
                    logCategory: 'user-sentiment',
                    'user.locale': locale,
                    'user.id': userId,
                    'space.category': space.category,
                    'space.radius': space.radius,
                    'space.isPublic': space.isPublic,
                    'space.isDraft': space.isDraft,
                    'space.region': space.region,
                    'space.hashTags': space.hashTags,
                    'space.hasMedia': media?.length > 0,
                    'space.isMatureContent': space.isMatureContent,
                    'space.featuredIncentiveKey': space.featuredIncentiveKey,
                    'space.featuredIncentiveValue': space.featuredIncentiveValue,
                    'space.featuredIncentiveRewardKey': space.featuredIncentiveRewardKey,
                    'space.featuredIncentiveRewardValue': space.featuredIncentiveRewardValue,
                    'space.featuredIncentiveCurrencyId': space.featuredIncentiveCurrencyId,
                },
            });
            // if condition could work for any incentive property
            let createIncentivePromise: Promise<any[]> = Promise.resolve([]);
            if (req.body.featuredIncentiveKey) {
                createIncentivePromise = Store.spaceIncentives.create({
                    spaceId: space.id,
                    region: space.region,
                    incentiveKey: req.body.featuredIncentiveKey,
                    incentiveValue: req.body.featuredIncentiveValue,
                    incentiveRewardKey: req.body.featuredIncentiveRewardKey,
                    incentiveRewardValue: req.body.featuredIncentiveRewardValue,
                    incentiveCurrencyId: req.body.featuredIncentiveCurrencyId,
                    isFeatured: true,
                });
            }
            // TODO: This technically leaves room for a gap of time where users may find
            // explicit content before it's flag has been updated. We should solve this by
            // marking the content pending before making it available to search
            // This check is redundant and unnecessary if the text already marked the content as "mature"
            // Async - fire and forget to prevent slow request
            if (!isTextMature) {
                checkIsMediaSafeForWork(media).then((isSafeForWork) => {
                    if (!isSafeForWork) {
                        return Store.spaces.updateSpace(space.id, {
                            fromUserId: userId,
                            isMatureContent: !isSafeForWork,
                        }).catch((err) => {
                            logSpan({
                                level: 'error',
                                messageOrigin: 'API_SERVER',
                                messages: ['failed to update space after sightengine check'],
                                traceArgs: {
                                    'error.message': err?.message,
                                    'error.response': err?.response?.data,
                                },
                            });
                        });
                    }
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['failed sightengine media safety check'],
                        traceArgs: {
                            'error.message': err?.message,
                        },
                    });
                });
            }

            return createIncentivePromise.then(([spaceIncentive]) => {
                if (spaceIncentive) {
                    return Store.spaces.updateSpace(space.id, {
                        fromUserId: userId,
                        featuredIncentiveKey: spaceIncentive.incentiveKey,
                        featuredIncentiveValue: spaceIncentive.incentiveValue,
                        featuredIncentiveRewardKey: spaceIncentive.incentiveRewardKey,
                        featuredIncentiveRewardValue: spaceIncentive.incentiveRewardValue,
                        featuredIncentiveCurrencyId: spaceIncentive.incentiveCurrencyId,
                    }).then(() => ({
                        ...space,
                        featuredIncentiveKey: spaceIncentive.incentiveKey,
                        featuredIncentiveValue: spaceIncentive.incentiveValue,
                        featuredIncentiveRewardKey: spaceIncentive.incentiveRewardKey,
                        featuredIncentiveRewardValue: spaceIncentive.incentiveRewardValue,
                        featuredIncentiveCurrencyId: spaceIncentive.incentiveCurrencyId,
                    }));
                }
            }).then((spaceWithFeaturedIncentive) => {
                // Fire-and-forget: notify search engines of new content via IndexNow (skip drafts)
                if (process.env.INDEXNOW_API_KEY && space.id && !space.isDraft) {
                    submitToIndexNow([`https://www.therr.com/spaces/${space.id}`], process.env.INDEXNOW_API_KEY)
                        .catch(() => undefined); // already handled internally
                }
                return res.status(201).send({
                    ...spaceWithFeaturedIncentive,
                    reaction,
                });
            });
        }))
        .catch((err) => {
            if (err?.constraint === 'no_overlaps') {
                return handleHttpError({
                    res,
                    message: translate(locale, 'spaces.noOverlap'),
                    statusCode: 400,
                    errorCode: ErrorCodes.NO_SPACE_OVERLAP,
                });
            }

            return handleHttpError({ err, res, message: 'SQL:SPACES_ROUTES:ERROR' });
        });
};

// READ
const getSpaceDetails = (req, res) => {
    const {
        authorization,
        locale,
        userId,
        userAccessLevels,
        whiteLabelOrigin,
        platform,
        brandVariation,
        requestId,
        userDeviceToken,
        userName,
    } = parseHeaders(req.headers);

    const { spaceId } = req.params;

    const {
        withEvents,
        withMedia,
        withRatings,
        withUser,
    } = req.body;

    const shouldFetchEvents = !!withEvents;
    const shouldFetchMedia = !!withMedia;
    const shouldFetchRating = !!withRatings;
    const shouldFetchUser = !!withUser;

    // TODO: Fetch own reaction or reaction count for own space
    return Store.spaces.findSpaces(req.headers, [spaceId], {
        limit: 1,
    }, {
        withMedia: shouldFetchMedia,
        withUser: shouldFetchUser,
        withRatings: shouldFetchRating,
        shouldHideMatureContent: true, // TODO: Check the user settings to determine if mature content should be hidden
    })
        .then(async ({ spaces, media, users }) => {
            const space = spaces[0];
            if (!space) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'spaces.notFound'),
                    statusCode: 404,
                    errorCode: ErrorCodes.NOT_FOUND,
                });
            }
            // Non-blocking
            areaMetricsService.uploadMetric({
                name: MetricNames.SPACE_IMPRESSION,
                value: '1',
                valueType: MetricValueTypes.NUMBER,
                userId: userId || undefined,
            }, {}, {
                authorization,
                'x-platform': platform,
                'x-brand-variation': brandVariation,
                'x-therr-origin-host': whiteLabelOrigin,
                'x-localecode': locale,
                'x-requestid': requestId,
                'x-user-device-token': userDeviceToken,
                'x-userid': userId,
                'x-username': userName,
            }, {
                latitude: space.latitude,
                longitude: space.longitude,
                spaceId: space.id,
            }).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['failed to upload space metric'],
                    traceArgs: {
                        'error.message': err?.message,
                        'error.response': err?.response?.data,
                        'user.id': userId,
                        'space.id': space.id,
                    },
                });
            });
            if (userId) {
                // User ID is missing if un-authenticated
                userMetricsService.uploadMetric({
                    name: `${MetricNames.USER_CONTENT_PREF_CAT_PREFIX}${space.category || 'uncategorized'}` as MetricNames,
                    value: '1',
                    valueType: MetricValueTypes.NUMBER,
                    userId,
                }, {
                    spaceId: space.id,
                    isMatureContent: space.isMatureContent,
                    isPublic: space.isPublic,
                }, {
                    authorization,
                    'x-platform': platform,
                    'x-brand-variation': brandVariation,
                    'x-therr-origin-host': whiteLabelOrigin,
                    'x-localecode': locale,
                    'x-requestid': requestId,
                    'x-user-device-token': userDeviceToken,
                    'x-userid': userId,
                    'x-username': userName,
                }, {
                    contentUserId: space.fromUserId,
                    authorization: req.headers.authorization,
                    userId,
                    locale,
                    originDomain: whiteLabelOrigin,
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['failed to upload user metric'],
                        traceArgs: {
                            'error.message': err?.message,
                            'error.response': err?.response?.data,
                            'user.id': userId,
                            'space.id': space.id,
                        },
                    });
                });
            }
            let userHasAccessPromise = () => Promise.resolve(true);
            const isNonOwnerNonAdmin = userId && space?.fromUserId !== userId
                && !userAccessLevels?.includes(AccessLevels.SUPER_ADMIN);

            // Verify that user has activated space and has access to view it
            if (isNonOwnerNonAdmin) {
                // TODO: Check if user is part of organization and has access to view
                userHasAccessPromise = () => getReactions('space', spaceId, req.headers);
            }

            // Fetch user's own reaction for bookmark/like status display (when not already fetched above)
            let userReactionPromise = () => Promise.resolve(false);
            if (userId && !isNonOwnerNonAdmin) {
                userReactionPromise = () => getReactions('space', spaceId, req.headers);
            }

            const serializedSpace = {
                ...space,
                message: space.message?.replace(/"/g, '\\"'),
                isUnclaimed: space.fromUserId === SUPER_ADMIN_ID && !space.requestedByUserId,
                // Mirrors the admin queue predicate in SpacesStore.searchSpaces. A claim on a
                // space that already existed is never flagged `isClaimPending` — it is pending
                // for exactly as long as the claimant does not yet own the row — so
                // `requestedByUserId` alone cannot stand in for "awaiting approval": it stays
                // set after approval, and reading it that way pins a permanent "claim pending"
                // banner to a space that was approved.
                isClaimAwaitingApproval: !!space.isClaimPending
                    || (!!space.requestedByUserId && space.fromUserId !== space.requestedByUserId),
            };

            const promises = [
                userHasAccessPromise(),
                countReactions('space', spaceId, {
                    ...req.headers,
                    'x-userid': userId || undefined,
                }),
                userReactionPromise(),
            ];

            if (shouldFetchEvents) {
                promises.push(Store.events.findSpaceEvents([space.id]));
            } else {
                promises.push(Promise.resolve([]));
            }

            return Promise.all(promises).then(([reactionOrActivated, eventCount, userReaction, events]) => {
                if (userId && userId !== space.fromUserId) {
                    incrementInterestEngagement(space.interestsKeys, 2, req.headers);
                }
                serializedSpace.likeCount = parseInt(eventCount?.count || 0, 10);
                serializedSpace.events = events;

                // Attach full reaction data if available (for bookmark/like status)
                const reaction = (reactionOrActivated && typeof reactionOrActivated === 'object' && reactionOrActivated)
                    || (userReaction && typeof userReaction === 'object' && userReaction);
                if (reaction) {
                    serializedSpace.reaction = reaction;
                }

                return res.status(200).send({
                    events,
                    space: serializedSpace,
                    media,
                    users,
                    isActivated: !!reactionOrActivated,
                });
            });
        }).catch((err) => handleHttpError({ err, res, message: 'SQL:SPACES_ROUTES:ERROR' }));
};

const searchSpaces: RequestHandler = async (req: any, res: any) => {
    const {
        authorization,
        userId,
        userAccessLevels,
        whiteLabelOrigin,
    } = parseHeaders(req.headers);
    const shouldLimitDetail = req.path === '/list';
    const isRequestAuthorized = !!authorization;
    const {
        // filterBy,
        query,
        itemsPerPage,
        // longitude,
        // latitude,
        pageNumber,
    } = req.query;
    const {
        category,
        distanceOverride,
    } = req.body;

    const integerColumns = ['maxViews', 'longitude', 'latitude'];
    const searchArgs = getSearchQueryArgs(req.query, integerColumns);

    // The claim queue is admin-only. This used to `return` a response-shaped object without
    // ever touching `res`, which left the request hanging until the client timed out instead
    // of answering with an empty list.
    if (searchArgs[0].filterBy === 'isClaimPending' && searchArgs[0].query === 'true' && !userAccessLevels.includes(AccessLevels.SUPER_ADMIN)) {
        return res.status(200).send(getEmptySearchResponse(itemsPerPage, pageNumber));
    }

    // These routes also serve signed-out callers, who have no items of their own. Without this, the
    // empty user id reaches a uuid column and the search answers 500.
    if (query === 'me' && !userId) {
        return res.status(200).send(getEmptySearchResponse(itemsPerPage, pageNumber));
    }

    let fromUserIds: any[] = [];
    if (query === 'me') {
        fromUserIds = [userId];
        searchArgs[0].filterBy = 'fromUserIds';
    } else if (query === 'user' && req.body.targetUserId) {
        fromUserIds = [req.body.targetUserId];
        searchArgs[0].filterBy = 'fromUserIds';
    } else if (query === 'connections') {
        let queryString = getSearchQueryString({
            filterBy: 'acceptingUserId',
            query: userId,
            itemsPerPage,
            pageNumber: 1,
            orderBy: 'interactionCount',
            order: 'desc',
        });
        queryString = `${queryString}&shouldCheckReverse=true`;
        const connectionsResponse: any = !userId
            ? {}
            : await internalRestRequest({
                headers: req.headers,
            }, {
                method: 'get',
                url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users/connections${queryString}`,
            }).catch((err) => {
                console.log(err);
                return {
                    data: {
                        results: [],
                    },
                };
            });
        const connections = connectionsResponse?.data?.results || [];
        fromUserIds = connections
            .map((connection: any) => connection.users.filter((user: any) => user.id !== userId)?.[0]?.id || undefined)
            .filter((id) => !!id);
        searchArgs[0].filterBy = 'fromUserIds';
    }
    const includePublicResults = query !== 'me' && query !== 'user';
    const searchPromise = Store.spaces.searchSpaces(
        searchArgs[0],
        searchArgs[1],
        fromUserIds,
        {
            category, distanceOverride, shouldLimitDetail, isRequestAuthorized,
        },
        includePublicResults,
    );
    // const countPromise = Store.spaces.countRecords({
    //     filterBy,
    //     query,
    //     longitude,
    //     latitude,
    // }, fromUserIds);
    const countPromise = Promise.resolve();

    // TODO: Get associated reactions for user and return limited details if space is not yet activated
    return Promise.all([searchPromise, countPromise]).then(([results]) => {
        const response = {
            results,
            pagination: {
                // totalItems: Number(countResult[0].count),
                totalItems: Number(100), // arbitraty number because count is slow and not needed
                itemsPerPage: Number(itemsPerPage),
                pageNumber: Number(pageNumber),
            },
        };

        res.status(200).send(response);
    })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:SPACES_ROUTES:ERROR' }));
};

const searchMySpaces: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];
    const {
        // filterBy,
        itemsPerPage,
        pageNumber,
    } = req.query;

    const integerColumns = ['maxViews'];
    const searchArgs = getSearchQueryArgs(req.query, integerColumns);
    return getUserOrganizations(req.headers).then((orgResults) => {
        const orgsWithReadAccess = orgResults.userOrganizations.filter((org) => (
            org.accessLevels.includes(AccessLevels.ORGANIZATIONS_ADMIN)
            || org.accessLevels.includes(AccessLevels.ORGANIZATIONS_BILLING)
            || org.accessLevels.includes(AccessLevels.ORGANIZATIONS_MANAGER)
            || org.accessLevels.includes(AccessLevels.ORGANIZATIONS_READ)
        ));
        const searchPromise = Store.spaces.searchMySpaces(searchArgs[0], searchArgs[1], userId, {
            userOrganizations: orgsWithReadAccess.map((org) => org.organizationId),
        }, true);

        return searchPromise.then((results) => {
            const response = {
                results,
                pagination: {
                    itemsPerPage: Number(itemsPerPage),
                    pageNumber: Number(pageNumber),
                },
            };

            return res.status(200).send(response);
        });
    }).catch((err) => handleHttpError({ err, res, message: 'SQL:SPACES_ROUTES:ERROR' }));
};

const claimSpace: RequestHandler = async (req: any, res: any) => {
    const authorization = req.headers.authorization;
    const userId = req.headers['x-userid'];
    const locale = req.headers['x-localecode'] || 'en-us';
    const whiteLabelOrigin = req.headers['x-therr-origin-host'] || '';
    const { spaceId } = req.params;

    return Store.spaces.getByIdSimple(spaceId).then((([space]) => {
        if (!space) {
            return handleHttpError({
                res,
                message: translate(locale, 'spaces.notFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            });
        }

        // Only unclaimed inventory (rows owned by the super admin) can be claimed. Web and
        // mobile already hide the button otherwise, but approval now moves `fromUserId` to
        // the claimant (`SpacesStore.approveClaim`), so without this check a request on a
        // space another business owns would let an admin hand it over from the queue.
        if (space.fromUserId === userId || space.fromUserId !== SUPER_ADMIN_ID || space.requestedByUserId) {
            return handleHttpError({
                res,
                message: translate(locale, 'spaces.alreadyClaimed'),
                statusCode: 400,
                errorCode: ErrorCodes.UNKNOWN_ERROR,
            });
        }

        return internalRestRequest({
            headers: req.headers,
        }, {
            method: 'post',
            url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users/request-space/${spaceId}`,
            headers: {
                authorization,
                'x-localecode': locale,
                'x-userid': userId,
                'x-therr-origin-host': whiteLabelOrigin,
            },
            data: {
                ...space,
            },
        })
            .then(() => Store.spaces.updateSpace(space.id, {
                // `updateSpace` scopes its WHERE to the owner, so the current owner has to be
                // passed through. Omitting it made knex reject the undefined binding, the catch
                // below swallowed that, and the claim was never recorded — the request email went
                // out and the space never reached the admin queue.
                fromUserId: space.fromUserId,
                requestedByUserId: userId,
            })).then(([updatedSpace]) => {
                logSpan({
                    level: 'info',
                    messageOrigin: 'API_SERVER',
                    messages: ['Space Claimed'],
                    traceArgs: {
                        // TODO: Add a sentiment analysis score property
                        action: 'claim-space',
                        logCategory: 'user-sentiment',
                        'user.locale': locale,
                        'user.id': userId,
                        'space.category': updatedSpace.category,
                        'space.isPublic': updatedSpace.isPublic,
                        'space.region': updatedSpace.region,
                        'space.isMatureContent': updatedSpace.isMatureContent,
                    },
                });
                return {
                    updated: true,
                    space: updatedSpace,
                };
            }).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['failed to update space after claim request'],
                    traceArgs: {
                        'error.message': err?.message,
                        'error.response': err?.response?.data,
                        'user.locale': locale,
                        'user.id': userId,
                    },
                });
                return {
                    updated: false,
                    space,
                };
            })
            .then((result) => res.status(200).send(result));
    })).catch((err) => handleHttpError({ err, res, message: 'SQL:SPACES_ROUTES:ERROR' }));
};

const requestSpace: RequestHandler = async (req: any, res: any) => {
    const authorization = req.headers.authorization;
    const userId = req.headers['x-userid'];
    const locale = req.headers['x-localecode'] || 'en-us';
    const whiteLabelOrigin = req.headers['x-therr-origin-host'] || '';

    const {
        isDashboard,

        address,
        addressReadable,
        addressStreetAddress,
        addressRegion,
        addressLocality,
        postalCode,
        longitude,
        latitude,

        //
        notificationMsg,
        message,

        //
        category,
        media,
        medias,
        hashTags,
        isPublic,
        maxViews,
        maxProximity,

        //
        websiteUrl,
        phoneNumber,
        openingHours,
        thirdPartyRatings,
    } = req.body;

    return internalRestRequest({
        headers: req.headers,
    }, {
        method: 'post',
        url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users/request-space`,
        headers: {
            authorization,
            'x-localecode': locale,
            'x-userid': userId,
            'x-therr-origin-host': whiteLabelOrigin,
        },
        data: {
            address,
            longitude,
            latitude,
            title: notificationMsg,
            message,

            //
            category,
            hashTags,
            isPublic,
            maxViews,
            maxProximity,
        },
    })
        .then(({ data }) => {
            const isTextMature = isTextUnsafe([notificationMsg, message, hashTags]);

            Store.spaces.createSpace({
                addressReadable: address || addressReadable,
                addressStreetAddress,
                addressRegion,
                addressLocality,
                postalCode,
                category,
                fromUserId: isDashboard ? userId : SUPER_ADMIN_ID,
                requestedByUserId: userId,
                locale,
                isPublic,
                isMatureContent: isTextMature,
                message,
                notificationMsg,
                media,
                medias,
                hashTags,
                isClaimPending: true,
                maxViews,
                maxProximity,
                longitude,
                latitude,
                websiteUrl,
                phoneNumber,
                openingHours,
                thirdPartyRatings,
                radius: 5, // small radius to prevent overlaps
            }).then(([space]) => internalRestRequest({
                headers: req.headers,
            }, { // Create companion reaction for user's own space
                method: 'post',
                url: `${globalConfig[process.env.NODE_ENV].baseReactionsServiceRoute}/space-reactions/${space.id}`,
                headers: {
                    authorization,
                    'x-localecode': locale,
                    'x-userid': userId,
                    'x-therr-origin-host': whiteLabelOrigin,
                },
                data: {
                    userHasActivated: true,
                },
            }).then(({ data: reaction }) => {
                logSpan({
                    level: 'info',
                    messageOrigin: 'API_SERVER',
                    messages: ['Space Created'],
                    traceArgs: {
                        // TODO: Add a sentiment analysis score property
                        action: 'create-space',
                        logCategory: 'user-sentiment',
                        'user.locale': locale,
                        'user.id': userId,
                        'space.category': space.category,
                        'space.radius': space.radius,
                        'space.isPublic': space.isPublic,
                        'space.isDraft': space.isDraft,
                        'space.region': space.region,
                        'space.hashTags': space.hashTags,
                        'space.hasMedia': media?.length > 0,
                        'space.isMatureContent': space.isMatureContent,
                        'space.featuredIncentiveKey': space.featuredIncentiveKey,
                        'space.featuredIncentiveValue': space.featuredIncentiveValue,
                        'space.featuredIncentiveRewardKey': space.featuredIncentiveRewardKey,
                        'space.featuredIncentiveRewardValue': space.featuredIncentiveRewardValue,
                        'space.featuredIncentiveCurrencyId': space.featuredIncentiveCurrencyId,
                    },
                });

                // TODO: This technically leaves room for a gap of time where users may find
                // explicit content before it's flag has been updated. We should solve this by
                // marking the content pending before making it available to search
                // This check is redundant and unnecessary if the text already marked the content as "mature"
                // Async - fire and forget to prevent slow request

                if (!isTextMature) {
                    checkIsMediaSafeForWork(media).then((isSafeForWork) => {
                        if (!isSafeForWork) {
                            // Off the dashboard this space is created under SUPER_ADMIN_ID, not the
                            // requester, so scoping the update to `userId` matched no row and left
                            // unsafe media unflagged. Use the row's actual owner.
                            return Store.spaces.updateSpace(space.id, {
                                fromUserId: space.fromUserId,
                                isMatureContent: !isSafeForWork,
                            }).catch((err) => {
                                logSpan({
                                    level: 'error',
                                    messageOrigin: 'API_SERVER',
                                    messages: ['failed to update space after sightengine check'],
                                    traceArgs: {
                                        'error.message': err?.message,
                                        'error.response': err?.response?.data,
                                        'user.id': userId,
                                    },
                                });
                            });
                        }
                    }).catch((err) => {
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['failed sightengine media safety check'],
                            traceArgs: {
                                'error.message': err?.message,
                            },
                        });
                    });
                }
            })).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['failed to create space after claim request'],
                    traceArgs: {
                        'error.message': err?.message,
                        'error.response': err?.response?.data,
                        'user.locale': locale,
                        'user.id': userId,
                    },
                });
            });

            return res.status(200).send(data);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:SPACES_ROUTES:ERROR' }));
};

/**
 * Admin endpoint to enable pending space claims. Also sends email to requestor.
 */
const approveSpaceRequest: RequestHandler = async (req: any, res: any) => {
    const {
        authorization,
        userAccessLevels: accessLevels,
        locale,
        userId,
        whiteLabelOrigin,
    } = parseHeaders(req.headers);
    const { spaceId } = req.params;

    if (!accessLevels?.includes(AccessLevels.SUPER_ADMIN)) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.accessDenied'),
            statusCode: 403,
            errorCode: ErrorCodes.ACCESS_DENIED,
        });
    }

    return Store.spaces.getByIdSimple(spaceId).then((([space]) => {
        if (!space) {
            return handleHttpError({
                res,
                message: translate(locale, 'spaces.notFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            });
        }

        return internalRestRequest({
            headers: req.headers,
        }, {
            method: 'post',
            url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users/request-approve/${spaceId}`,
            headers: {
                authorization,
                'x-localecode': locale,
                'x-userid': userId,
                'x-therr-origin-host': whiteLabelOrigin,
            },
            data: {
                ...space,
            },
        })
            .then(() => Store.spaces.approveClaim(space.id)).then(([updatedSpace]) => {
                logSpan({
                    level: 'info',
                    messageOrigin: 'API_SERVER',
                    messages: ['Space Claimed'],
                    traceArgs: {
                        // TODO: Add a sentiment analysis score property
                        action: 'claim-space',
                        logCategory: 'user-sentiment',
                        'user.locale': locale,
                        'user.id': userId,
                        'space.category': updatedSpace.category,
                        'space.isPublic': updatedSpace.isPublic,
                        'space.region': updatedSpace.region,
                        'space.isClaimPending': updatedSpace.isClaimPending,
                        'space.isMatureContent': updatedSpace.isMatureContent,
                    },
                });
                return {
                    updated: true,
                    space: updatedSpace,
                };
            }).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['failed to update space after claim request approval'],
                    traceArgs: {
                        'error.message': err?.message,
                        'error.response': err?.response?.data,
                        'user.locale': locale,
                        'user.id': userId,
                    },
                });
                return {
                    updated: false,
                    space,
                };
            })
            .then((result) => res.status(200).send(result));
    })).catch((err) => handleHttpError({ err, res, message: 'SQL:SPACES_ROUTES:ERROR' }));
};

// NOTE: This should remain a non-public endpoint
const findSpaces: RequestHandler = async (req: any, res: any) => {
    // const userId = req.headers['x-userid'];

    const {
        limit,
        order,
        spaceIds,
        withMedia,
        withUser,
        lastContentCreatedAt,
    } = req.body;

    return Store.spaces.findSpaces(req.headers, spaceIds as string[], {
        limit: limit || 21,
        order,
        before: lastContentCreatedAt,
    }, {
        withMedia: !!withMedia,
        withUser: !!withUser,
    })
        .then(({ spaces, media }) => res.status(200).send({ spaces, media }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:SPACES_ROUTES:ERROR' }));
};

const getSignedUrl = (req, res, bucket) => {
    const {
        userAccessLevels: accessLevels,
        locale,
        userId,
        requestId,
    } = parseHeaders(req.headers);
    const {
        overrideFromUserId,
    } = req.query;

    if (overrideFromUserId && !accessLevels?.includes(AccessLevels.SUPER_ADMIN)) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.accessDenied'),
            statusCode: 403,
            errorCode: ErrorCodes.ACCESS_DENIED,
        });
    }

    const {
        action,
        filename,
    } = req.query;

    const options: any = {
        version: 'v4',
        action,
        expires: Date.now() + 10 * 60 * 1000, // 10 minutes
    };

    // TODO: Improve
    const parsedFileName = path.parse(filename);
    const directory = parsedFileName.dir ? `${parsedFileName.dir}/` : '';

    const filePath = `${overrideFromUserId || userId}/${directory}${parsedFileName.name}_${requestId}${parsedFileName.ext}`;

    return storage
        .bucket(bucket)
        .file(filePath)
        .getSignedUrl(options)
        .then((url) => res.status(201).send({
            url,
            path: `${filePath}`,
        }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:SPACES_ROUTES:ERROR' }));
};

// TODO: Use Env variables
const getSignedUrlPrivateBucket = (req, res) => getSignedUrl(req, res, process.env.BUCKET_PRIVATE_USER_DATA);

const getSignedUrlPublicBucket = (req, res) => getSignedUrl(req, res, process.env.BUCKET_PUBLIC_USER_DATA);

// WRITE
const updateSpace = async (req, res) => {
    keepTestAccountContentPrivate(req);

    const {
        userAccessLevels: accessLevels,
        locale,
        userId,
        userOrgsAccess,
    } = parseHeaders(req.headers);
    const {
        overrideFromUserId,
    } = req.body;

    // TODO: Check media for mature content

    if (overrideFromUserId && !accessLevels?.includes(AccessLevels.SUPER_ADMIN)) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.accessDenied'),
            statusCode: 403,
            errorCode: ErrorCodes.ACCESS_DENIED,
        });
    }

    // Determine the effective fromUserId for the update query
    let effectiveFromUserId = overrideFromUserId || userId;

    // If not the owner or SUPER_ADMIN, check org-based access
    if (!overrideFromUserId && !accessLevels?.includes(AccessLevels.SUPER_ADMIN)) {
        try {
            const [existingSpace] = await Store.spaces.getByIdSimple(req.params.spaceId);
            if (!existingSpace) {
                return handleHttpError({
                    res,
                    message: 'Space not found',
                    statusCode: 404,
                });
            }

            // If user is not the direct owner, check org membership
            if (existingSpace.fromUserId !== userId) {
                const orgId = existingSpace.organizationId;
                const orgAccess = orgId && userOrgsAccess[orgId];
                const hasOrgWriteAccess = orgAccess
                    && (orgAccess.includes(AccessLevels.ORGANIZATIONS_ADMIN)
                        || orgAccess.includes(AccessLevels.ORGANIZATIONS_MANAGER));

                if (!hasOrgWriteAccess) {
                    return handleHttpError({
                        res,
                        message: translate(locale, 'errorMessages.accessDenied'),
                        statusCode: 403,
                        errorCode: ErrorCodes.ACCESS_DENIED,
                    });
                }

                // Use the space owner's ID to pass the WHERE { id, fromUserId } constraint
                effectiveFromUserId = existingSpace.fromUserId;
            }
        } catch (err) {
            return handleHttpError({ err: err instanceof Error ? err : undefined, res, message: 'SQL:SPACES_ROUTES:ERROR' });
        }
    }

    // TODO: Verify address is close to longitude/latitude
    // const canChangeAddress = req.body.addressReadable && req.body.longitude && req.body.latitude;
    // const isNearLongLat = canChangeAddress ? distanceTo({
    //     lon: req.body.longitude,
    //     lat: req.body.latitude,
    // }, {
    //     lon: longitude,
    //     lat: latitude,
    // }) <= MAX_DISTANCE_TO_ADDRESS_METERS : false;
    // const addressReadable = isNearLongLat ? req.body.addressReadable : undefined;

    return Store.spaces.updateSpace(req.params.spaceId, {
        ...req.body,
        // addressReadable,
        fromUserId: effectiveFromUserId,
    })
        .then(([space]) => {
            // Fire-and-forget: notify search engines of updated content via IndexNow
            if (process.env.INDEXNOW_API_KEY && req.params.spaceId && !space.isDraft) {
                submitToIndexNow([`https://www.therr.com/spaces/${req.params.spaceId}`], process.env.INDEXNOW_API_KEY)
                    .catch(() => undefined); // already handled internally
            }
            return res.status(200).send(space);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:SPACES_ROUTES:ERROR' }));
};

// DELETE
const deleteSpaces = (req, res) => {
    const userId = req.headers['x-userid'];
    // TODO: RSERV-52 | Consider archiving only, and delete/archive associated reactions from reactions-service

    return Store.spaces.deleteSpaces({
        ...req.body,
        fromUserId: userId,
    })
        .then(([spaces]) => Store.events.deleteSpaceEvents(req.body.ids).then(() => res.status(202).send(spaces)))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:SPACES_ROUTES:ERROR' }));
};

// PAIRINGS
const getSpacePairings: RequestHandler = async (req: any, res: any) => {
    const { locale } = parseHeaders(req.headers);
    const { spaceId } = req.params;

    return Store.spaces.getByIdSimple(spaceId).then(([space]) => {
        if (!space) {
            return handleHttpError({
                res,
                message: translate(locale, 'spaces.notFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            });
        }

        if (space.latitude == null || space.longitude == null) {
            return res.status(200).send({ pairings: [] });
        }

        return Store.spaces.searchPairedSpaces(spaceId, space.latitude, space.longitude, space.category || '')
            .then((candidates) => {
                // Diversity filter: prefer max 1 result per category, fill remaining
                const usedCategories = new Set<string>();

                // First pass: pick one per category
                const diverse = candidates.reduce((acc, candidate) => {
                    if (acc.length >= 3) return acc;
                    if (!usedCategories.has(candidate.category)) {
                        acc.push(candidate);
                        usedCategories.add(candidate.category);
                    }
                    return acc;
                }, [] as any[]);

                // Second pass: fill remaining slots
                if (diverse.length < 3) {
                    const selectedIds = new Set(diverse.map((s) => s.id));
                    candidates.forEach((candidate) => {
                        if (diverse.length >= 3) return;
                        if (!selectedIds.has(candidate.id)) {
                            diverse.push(candidate);
                        }
                    });
                }

                return res.status(200).send({ pairings: diverse });
            });
    }).catch((err) => handleHttpError({ err, res, message: 'SQL:SPACES_ROUTES:ERROR' }));
};

const submitPairingFeedback: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);
    const { spaceId } = req.params;
    const { pairedSpaceId, isHelpful } = req.body;

    return Store.spacePairingFeedback.create({
        sourceSpaceId: spaceId,
        pairedSpaceId,
        userId: userId || undefined,
        isHelpful,
    })
        .then((result) => res.status(201).send(result))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:SPACES_ROUTES:ERROR' }));
};

const getSpaceReportsSummary = (req, res) => {
    const { spaceId } = req.params;

    return Store.moments.getQuickReportsSummary(spaceId)
        .then((summary) => res.status(200).send(summary))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:SPACES_ROUTES:ERROR' }));
};

export {
    createSpace,
    getSpaceDetails,
    getSpaceReportsSummary,
    searchSpaces,
    searchMySpaces,
    claimSpace,
    requestSpace,
    approveSpaceRequest,
    findSpaces,
    getSpacePairings,
    submitPairingFeedback,
    getSignedUrlPrivateBucket,
    getSignedUrlPublicBucket,
    updateSpace,
    deleteSpaces,
};
