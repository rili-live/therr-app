import * as countryGeo from 'country-reverse-geocoding';
import { getSearchQueryArgs, getSearchQueryString, parseHeaders } from 'therr-js-utilities/http';
import { internalRestRequest } from 'therr-js-utilities/internal-rest-request';
import submitToIndexNow from 'therr-js-utilities/index-now';
import {
    AccessLevels,
    Content,
    CurrencyTransactionMessages,
    ErrorCodes,
    IncentiveRequirementKeys,
    IncentiveRewardKeys,
    Location,
    MetricNames,
    MetricValueTypes,
} from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { distanceTo } from 'geolocation-utils';
import { getReadableDistance } from 'therr-js-utilities/location';
import { RequestHandler } from 'express';
import * as globalConfig from '../../../../global-config';
import getEmptySearchResponse from '../utilities/getEmptySearchResponse';
import handleHttpError from '../utilities/handleHttpError';
import keepTestAccountContentPrivate from '../utilities/keepTestAccountContentPrivate';
import translate from '../utilities/translator';
import Store from '../store';
import {
    checkIsMediaSafeForWork,
    getSignedUrlResponse,
} from './helpers';
import updateAchievements from './helpers/updateAchievements';
import { isTextUnsafe } from '../utilities/contentSafety';
import userMetricsService from '../api/userMetricsService';
import areaMetricsService from '../api/areaMetricsService';
import getUserGroup, { getReadableGroupIds } from '../utilities/getUserGroup';
import getGroupDetails from '../utilities/getGroupDetails';
import { DEFAULT_RADIUS_MEDIUM } from '../store/SpacesStore';
import { countReactions } from '../utilities/getReactions';
import incrementInterestEngagement from '../utilities/incrementInterestEngagement';

const countryReverseGeo = countryGeo.country_reverse_geocoding();

const rewardEventPosted = ({
    authorization,
    locale,
    whiteLabelOrigin,
    platform,
    brandVariation,
    requestId,
    userDeviceToken,
    userName,
}, {
    spaceId,
    userId,
}): Promise<number> => Store.spaces.getById(spaceId)
    .then((spaces) => {
        const space = spaces[0];

        if (userId !== space?.fromUserId && space?.incentives?.length) {
            // 1. Attempt to create a transaction (only if user has not exceeded limits)
            const therrCoinIncentive = space.incentives
                .find((incentive) => (
                    incentive.incentiveKey === IncentiveRequirementKeys.HOST_AN_EVENT
                    && incentive.incentiveRewardKey === IncentiveRewardKeys.THERR_COIN_REWARD
                ));

            if (therrCoinIncentive) {
                // This prevents spamming and claiming a reward for every post
                return Store.spaceIncentiveCoupons.get(userId, therrCoinIncentive.id)
                    .then((existingCoupons) => ({
                        isClaimable: !existingCoupons.length || existingCoupons[0].useCount < therrCoinIncentive.maxUseCount,
                        space,
                        therrCoinIncentive,
                    }));
            }

            return {
                isClaimable: false,
                space,
                therrCoinIncentive,
            };
        }

        return {
            isClaimable: false,
            space,

        };
    }).then(({
        isClaimable,
        space,
        therrCoinIncentive,
    }) => {
        logSpan({
            level: 'info',
            messageOrigin: 'API_SERVER',
            messages: ['User attempted to claim rewards'],
            traceArgs: {
                'space.incentive': therrCoinIncentive,
                'space.incentiveKey': IncentiveRequirementKeys.HOST_AN_EVENT,
                'space.isIncentiveClaimable': isClaimable,
                'space.incentiveAmount': therrCoinIncentive?.incentiveRewardValue,
                'user.id': userId,
                'space.region': space?.region,
            },
        });

        if (isClaimable && therrCoinIncentive) {
            return internalRestRequest({
                headers: {
                    authorization,
                    'x-platform': platform,
                    'x-brand-variation': brandVariation,
                    'x-therr-origin-host': whiteLabelOrigin,
                    'x-localecode': locale,
                    'x-requestid': requestId,
                    'x-user-device-token': userDeviceToken,
                    'x-userid': userId,
                    'x-username': userName,
                },
            }, {
                method: 'post',
                url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/rewards/transfer-coins`,
                headers: {
                    authorization,
                    'x-localecode': locale,
                    'x-userid': userId,
                    'x-therr-origin-host': whiteLabelOrigin,

                },
                data: {
                    fromUserId: space.fromUserId,
                    toUserId: userId,
                    amount: therrCoinIncentive.incentiveRewardValue,
                    spaceId,
                    spaceName: space?.notificationMsg,
                },
            }).then(({ data }) => {
                if (data.transactionStatus === 'success') {
                    return Store.spaceIncentiveCoupons.upsert({
                        spaceIncentiveId: therrCoinIncentive.id,
                        userId,
                        useCount: 1,
                        region: therrCoinIncentive.region,
                    }).then(() => therrCoinIncentive.incentiveRewardValue);
                }

                // 3. If unsuccessful, return response with error. Frontend will show dialog
                // to user to confirm they want to create the space without the reward
                throw new Error(CurrencyTransactionMessages.INSUFFICIENT_FUNDS);
            });
        }

        return 0;
    })
    .catch((err) => {
        if (err?.message === CurrencyTransactionMessages.INSUFFICIENT_FUNDS
            || err?.response?.data?.message === CurrencyTransactionMessages.INSUFFICIENT_FUNDS
            // No account to pay from: the app then offers to post without the reward
            || err?.response?.data?.errorCode === ErrorCodes.NOT_FOUND) {
            throw new Error(CurrencyTransactionMessages.INSUFFICIENT_FUNDS);
        }

        throw new Error(`An error occurred while attempting to transfer Therr Coins: ${err?.message}`);
    });

// CREATE
const createEvent = async (req, res) => {
    keepTestAccountContentPrivate(req);

    const {
        authorization,
        locale,
        userId,
        whiteLabelOrigin,
        platform,
        brandVariation,
        requestId,
        userDeviceToken,
        userName,
    } = parseHeaders(req.headers);
    let therrCoinRewarded = 0;

    const isDuplicate = await Store.events.get({
        fromUserId: userId,
        message: req.body.message,
        notificationMsg: req.body.notificationMsg,
    })
        .then((events) => events?.length);

    if (isDuplicate) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.posts.duplicatePost'),
            statusCode: 400,
            errorCode: ErrorCodes.DUPLICATE_POST,
        });
    }

    const {
        latitude,
        longitude,
        userLatitude,
        userLongitude,
    } = req.body;
    const distanceBetween = distanceTo({
        lon: longitude,
        lat: latitude,
    }, {
        lon: userLongitude,
        lat: userLatitude,
    });

    if (distanceBetween > Location.MAX_DISTANCE_TO_EVENT) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.events.toFarFromEvent'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    const region = countryReverseGeo.get_country(req.body.latitude, req.body.longitude);

    const rewardsPromise = req.body.spaceId && !req.body.skipReward && !req.body.isDraft
        ? rewardEventPosted({
            authorization,
            locale,
            whiteLabelOrigin,
            platform,
            brandVariation,
            requestId,
            userDeviceToken,
            userName,
        }, {
            spaceId: req.body.spaceId,
            userId,
        }).then((coinRewardValue) => {
            therrCoinRewarded = coinRewardValue;
        })
        : Promise.resolve();

    return rewardsPromise.then(async () => {
        // 2. If successful, create the event
        const {
            hashTags,
            media,
            message,
            notificationMsg,
            spaceId,
            groupId,

            addressReadable,
            addressNotificationMsg,
            postalCode,
            addressStreetAddress,
            addressRegion,
            addressLocality,
            websiteUrl,
            phoneNumber,
            openingHours,
            thirdPartyRatings,
        } = req.body;

        const isTextMature = isTextUnsafe([notificationMsg, message, hashTags]);

        const newSpaceRadius = DEFAULT_RADIUS_MEDIUM;
        let existingSpaces = spaceId
            ? await Store.spaces.getById(spaceId)
            : await Store.spaces.getByLocation({
                latitude,
                longitude,
            }, newSpaceRadius);
        if (spaceId && !existingSpaces.length) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.posts.spaceNotFound'),
                statusCode: 400,
                errorCode: ErrorCodes.BAD_REQUEST,
            });
        }

        if (!existingSpaces.length) {
            existingSpaces = await Store.spaces.createSpace({
                addressReadable,
                postalCode,
                addressStreetAddress,
                addressRegion,
                addressLocality,
                websiteUrl,
                phoneNumber,
                openingHours,
                thirdPartyRatings,

                fromUserId: userId,
                locale,
                latitude,
                longitude,
                message: addressReadable,
                notificationMsg: addressNotificationMsg,
                isPublic: req.body.isPublic,
                radius: newSpaceRadius,
            });
        }

        return Store.events.createEvent({
            ...req.body,
            spaceId: existingSpaces[0].id,
            locale,
            fromUserId: userId,
        })
            .then(([event]) => internalRestRequest({
                headers: req.headers,
            }, { // Create companion reaction for user's own event
                method: 'post',
                url: `${globalConfig[process.env.NODE_ENV].baseReactionsServiceRoute}/event-reactions/${event.id}`,
                headers: {
                    authorization,
                    'x-localecode': locale,
                    'x-userid': userId,
                    'x-therr-origin-host': whiteLabelOrigin,
                },
                data: {
                    attendingCount: 1,
                    userHasActivated: true,
                },
            }).then(({ data: reaction }) => {
                // Create reaction for first n group members
                const MEMBERS_LIMIT = 200;
                internalRestRequest({
                    headers: req.headers,
                }, { // Create companion reaction for all users in the event group
                    method: 'get',
                    url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users-groups/${groupId}?limit=${MEMBERS_LIMIT}&returning=simple`,
                    headers: {
                        authorization,
                        'x-localecode': locale,
                        'x-userid': userId,
                        'x-therr-origin-host': whiteLabelOrigin,
                    },
                }).then((response) => internalRestRequest({
                    headers: req.headers,
                }, {
                    method: 'post',
                    url: `${globalConfig[process.env.NODE_ENV].baseReactionsServiceRoute}/event-reactions/create-update/multiple-users`,
                    headers: {
                        authorization,
                        'x-localecode': locale,
                        'x-userid': userId,
                        'x-therr-origin-host': whiteLabelOrigin,
                    },
                    data: {
                        eventId: event.id,
                        userIds: response.data?.userGroups?.map((g) => g.userId),
                    },
                }).then((reactionsResponse) => {
                    // TODO: Notify response.data?.userGroups of the newly created event

                    logSpan({
                        level: 'info',
                        messageOrigin: 'API_SERVER',
                        messages: ['Group Member Event Reactions Created'],
                        traceArgs: {
                            action: 'create-event',
                            logCategory: 'user-sentiment',
                            createdCount: reactionsResponse?.data?.created?.length,
                            updatedCount: reactionsResponse?.data?.updated?.length,
                        },
                    });
                })).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error while creating group member event reactions'],
                        traceArgs: {
                            // TODO: Add a sentiment analysis property
                            action: 'create-event-reactions',
                            logCategory: 'user-sentiment',
                            'event.groupId': event.groupId,
                            'event.spaceId': event.spaceId,
                            'event.region': event.region,
                            'user.id': userId,
                        },
                    });
                });
                logSpan({
                    level: 'info',
                    messageOrigin: 'API_SERVER',
                    messages: ['Event Created'],
                    traceArgs: {
                        // TODO: Add a sentiment analysis property
                        action: 'create-event',
                        logCategory: 'user-sentiment',
                        'event.category': event.category,
                        'event.radius': event.radius,
                        'event.groupId': event.groupId,
                        'event.spaceId': event.spaceId,
                        'event.isPublic': event.isPublic,
                        'event.isDraft': event.isDraft,
                        'event.region': event.region,
                        'event.hashTags': event.hashTags,
                        'event.hasMedia': media?.length > 0,
                        'event.isMatureContent': event.isMatureContent,
                        'user.id': userId,
                        'user.locale': locale,
                    },
                });
                if (spaceId) {
                    areaMetricsService.uploadMetric({
                        name: MetricNames.SPACE_EVENT_CREATED,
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
                        latitude: event.latitude,
                        longitude: event.longitude,
                        spaceId,
                    }).catch((err) => {
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['failed to upload space event metric'],
                            traceArgs: {
                                'error.message': err?.message,
                                'error.response': err?.response?.data,
                                'user.id': userId,
                                'space.id': spaceId,
                            },
                        });
                    });
                }
                // TODO: This technically leaves room for a gap of time where users may find
                // explicit content before it's flag has been updated. We should solve this by
                // marking the content pending before making it available to search.
                // This check is redundant and unnecessary if the text already marked the content as "mature"
                // Async - fire and forget to prevent slow request
                if (!isTextMature) {
                    checkIsMediaSafeForWork(media).then((isSafeForWork) => {
                        if (!isSafeForWork) {
                            const eventArgs = {
                                ...event,
                                isMatureContent: true,
                                isPublic: false, // NOTE: For now make this content private to reduce public, mature content
                            };
                            return Store.events.updateEvent(event.id, eventArgs).catch((err) => {
                                logSpan({
                                    level: 'error',
                                    messageOrigin: 'API_SERVER',
                                    messages: ['failed to update event after sightengine check'],
                                    traceArgs: {
                                        'error.message': err?.message,
                                        'error.response': err?.response?.data,
                                        'event.region': region,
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

                updateAchievements(req.headers, req.body);

                // Fire-and-forget: notify search engines of new content via IndexNow (skip drafts)
                if (process.env.INDEXNOW_API_KEY && event.id && !event.isDraft) {
                    submitToIndexNow([`https://www.therr.com/events/${event.id}`], process.env.INDEXNOW_API_KEY)
                        .catch(() => undefined); // already handled internally
                }

                return res.status(201).send({
                    ...event,
                    reaction,
                    therrCoinRewarded,
                });
            }));
    }).catch((err) => {
        if (err?.message === CurrencyTransactionMessages.INSUFFICIENT_FUNDS) {
            return handleHttpError({
                res,
                message: 'Space owner does not have enough Therr Coins to reward you.',
                statusCode: 400,
                errorCode: ErrorCodes.INSUFFICIENT_THERR_COIN_FUNDS,
            });
        }

        return handleHttpError({ err, res, message: 'SQL:EVENTS_ROUTES:ERROR' });
    });
};

// UPDATE
const updateEvent = (req, res) => {
    keepTestAccountContentPrivate(req);

    const {
        authorization,
        locale,
        userId,
        whiteLabelOrigin,
        platform,
        brandVariation,
        requestId,
        userDeviceToken,
        userName,
    } = parseHeaders(req.headers);
    const { eventId } = req.params;

    // Ensure user can only update own events
    return Store.events.findEvents(req.headers, [eventId], { fromUserId: userId }).then(({ events }) => {
        if (!events.length) {
            return handleHttpError({
                res,
                message: `No event found with id, ${eventId}.`,
                statusCode: 404,
            });
        }

        const {
            isDraft,
            spaceId,
            groupId,
        } = req.body;

        // TODO: Ensure group exists

        const [event] = events;
        let therrCoinRewarded = 0;
        let rewardsPromise: Promise<number> = Promise.resolve(therrCoinRewarded);

        if (event.isDraft && isDraft === false) {
            if (spaceId) {
                areaMetricsService.uploadMetric({
                    name: MetricNames.SPACE_EVENT_CREATED,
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
                    latitude: event.latitude,
                    longitude: event.longitude,
                    spaceId,
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['failed to upload space event metric'],
                        traceArgs: {
                            'error.message': err?.message,
                            'error.response': err?.response?.data,
                            'user.id': userId,
                            'space.id': spaceId,
                        },
                    });
                });

                if (!req.body.skipReward) {
                    rewardsPromise = rewardEventPosted({
                        authorization: req.headers.authorization,
                        locale,
                        whiteLabelOrigin,
                        platform,
                        brandVariation,
                        requestId,
                        userDeviceToken,
                        userName,
                    }, {
                        spaceId: req.body.spaceId,
                        userId,
                    }).then((coinRewardValue) => {
                        therrCoinRewarded = coinRewardValue;
                        return therrCoinRewarded;
                    });
                }
            }
        }

        return rewardsPromise.then(() => Store.events.updateEvent(eventId, {
            ...event,
            ...req.body,
            locale,
            fromUserId: userId,
        })
            .then(([response]) => {
                // Fire-and-forget: notify search engines of updated content via IndexNow (skip drafts)
                if (process.env.INDEXNOW_API_KEY && eventId && !response.isDraft) {
                    submitToIndexNow([`https://www.therr.com/events/${eventId}`], process.env.INDEXNOW_API_KEY)
                        .catch(() => undefined); // already handled internally
                }
                return res.status(201).send({
                    ...response,
                    therrCoinRewarded,
                });
            }))
            .catch((err) => {
                if (err?.message === CurrencyTransactionMessages.INSUFFICIENT_FUNDS) {
                    return handleHttpError({
                        res,
                        message: 'Space owner does not have enough Therr Coins to reward you.',
                        statusCode: 400,
                        errorCode: ErrorCodes.INSUFFICIENT_THERR_COIN_FUNDS,
                    });
                }
                return handleHttpError({ err, res, message: 'SQL:EVENTS_ROUTES:ERROR' });
            });
    });
};

// READ
const getEventDetails = (req, res) => {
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

    const { eventId } = req.params;

    const {
        withMedia,
        withUser,
        withRatings,
    } = req.body;

    const shouldFetchMedia = !!withMedia;
    const shouldFetchUser = !!withUser;
    const shouldFetchRating = !!withRatings;

    // TODO: Fetch own reaction or reaction count for own event
    return Store.events.findEvents(req.headers, [eventId], {
        limit: 1,
    }, {
        withMedia: shouldFetchMedia,
        withUser: shouldFetchUser,
        withRatings: shouldFetchRating,
    })
        .then(({ events, media, users }) => {
            const event = events[0];
            let userHasAccessPromise = () => Promise.resolve(true);
            const isOwnEvent = userId === event?.fromUserId;

            // A draft is only its author's, whatever its visibility will be once posted
            if (!event || (event.isDraft && !isOwnEvent && !userAccessLevels?.includes(AccessLevels.SUPER_ADMIN))) {
                return handleHttpError({
                    res,
                    message: 'Event not found',
                    statusCode: 404,
                });
            }

            if (!isOwnEvent) {
                userHasAccessPromise = () => {
                    if (event.isPublic) {
                        return Promise.resolve(true);
                    }

                    // Private events require a reactions/activation
                    if (userId && !userAccessLevels?.includes(AccessLevels.SUPER_ADMIN)) {
                        // Check if user is a member of the group hosting this event
                        return getUserGroup(event.groupId, req.headers);
                    }

                    return Promise.resolve(false);
                };

                if (userId) {
                    userMetricsService.uploadMetric({
                        name: `${MetricNames.USER_CONTENT_PREF_CAT_PREFIX}${event.category || 'uncategorized'}` as MetricNames,
                        value: '1',
                        valueType: MetricValueTypes.NUMBER,
                        userId,
                    }, {
                        eventId: event.id,
                        isMatureContent: event.isMatureContent,
                        isPublic: event.isPublic,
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
                        contentUserId: event.fromUserId,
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
                                'event.id': event.id,
                            },
                        });
                    });
                }
            }

            // Verify that user has activated event and has access to view it
            return userHasAccessPromise().then((isActivated) => {
                if (!isActivated) {
                    // For unauthenticated users, check if the group is public
                    // and return limited event details accordingly
                    if (!userId && event.groupId) {
                        return getGroupDetails(event.groupId, req.headers).then((groupDetails) => {
                            const isGroupPublic = groupDetails?.isPublic;

                            if (isGroupPublic) {
                                // Public group: return limited event details
                                return res.status(200).send({
                                    event: {
                                        id: event.id,
                                        notificationMsg: event.notificationMsg,
                                        message: event.message,
                                        category: event.category,
                                        hashTags: event.hashTags,
                                        scheduleStartAt: event.scheduleStartAt,
                                        scheduleStopAt: event.scheduleStopAt,
                                        groupId: event.groupId,
                                        spaceId: event.spaceId,
                                        isPublic: event.isPublic,
                                    },
                                    media,
                                    isGroupPublic: true,
                                    accessRestricted: true,
                                });
                            }

                            // Private group: return minimal info with restricted flag
                            return res.status(200).send({
                                event: {
                                    id: event.id,
                                    notificationMsg: event.notificationMsg,
                                    groupId: event.groupId,
                                    isPublic: event.isPublic,
                                },
                                isGroupPublic: false,
                                accessRestricted: true,
                            });
                        });
                    }

                    return handleHttpError({
                        res,
                        message: translate(locale, 'eventReactions.eventNotActivated'),
                        statusCode: 400,
                        errorCode: ErrorCodes.EVENT_ACCESS_RESTRICTED,
                    });
                }

                const promises = [
                    countReactions('event', eventId, req.headers),
                ];

                if (event.spaceId) {
                    promises.push(Store.spaces.getByIdSimple(event.spaceId).then(([space]) => space));
                }

                return Promise.all(promises).then(([eventCount, space]) => {
                    if (userId && userId !== event.fromUserId) {
                        incrementInterestEngagement(event.interestsKeys, 2, req.headers);
                    }
                    if (space) {
                        // Response including space details for navigation
                        event.space = space;
                    }

                    event.likeCount = parseInt(eventCount?.count || 0, 10);
                    return res.status(200).send({
                        event,
                        media,
                        users,
                        space,
                    });
                });
            });
        }).catch((err) => handleHttpError({ err, res, message: 'SQL:EVENTS_ROUTES:ERROR' }));
};

// TODO: This should only return events from public groups
const searchEvents: RequestHandler = async (req: any, res: any) => {
    const {
        authorization,
        userId,
        whiteLabelOrigin,
    } = parseHeaders(req.headers);
    const isRequestAuthorized = !!authorization;

    const {
        // filterBy,
        query,
        itemsPerPage,
        // longitude,
        // latitude,
        pageNumber,
        withUser,
    } = req.query;
    const {
        distanceOverride,
        userLatitude,
        userLongitude,
    } = req.body;

    const integerColumns = ['maxViews', 'longitude', 'latitude'];
    const searchArgs = getSearchQueryArgs(req.query, integerColumns);
    // These routes also serve signed-out callers, who have no items of their own. Without this, the
    // empty user id reaches a uuid column and the search answers 500.
    if (query === 'me' && !userId) {
        return res.status(200).send(getEmptySearchResponse(itemsPerPage, pageNumber));
    }

    let fromUserIds;
    if (query === 'me') {
        fromUserIds = [userId];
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
                headers: {
                    authorization: req.headers.authorization,
                    'x-localecode': req.headers['x-localecode'] || 'en-us',
                    'x-userid': userId,
                    'x-therr-origin-host': whiteLabelOrigin,
                },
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
    }
    const searchPromise = Store.events.searchEvents(
        req.headers,
        searchArgs[0],
        searchArgs[1],
        fromUserIds,
        {
            distanceOverride,
            withUser,
            isRequestAuthorized,
        },
        query !== 'me',
    );
    // const countPromise = Store.events.countRecords({
    //     filterBy,
    //     query,
    //     longitude,
    //     latitude,
    // }, fromUserIds);
    const countPromise = Promise.resolve();

    // TODO: Get associated userGroups for user and return limited details if event is not public
    return Promise.all([searchPromise, countPromise]).then(([results]) => {
        const resultsWithDistance = results.map((event) => {
            const alteredEvent = event;
            if (userLatitude && userLongitude) {
                const distance = distanceTo({
                    lon: event.longitude,
                    lat: event.latitude,
                }, {
                    lon: userLongitude,
                    lat: userLatitude,
                }) / 1069.344; // convert meters to miles
                alteredEvent.distance = getReadableDistance(distance);
            }

            return alteredEvent;
        });
        const response = {
            results: resultsWithDistance,
            pagination: {
                // totalItems: Number(countResult[0].count),
                totalItems: Number(100), // arbitraty number because count is slow and not needed
                itemsPerPage: Number(itemsPerPage),
                pageNumber: Number(pageNumber),
            },
        };

        res.status(200).send(response);
    })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:EVENTS_ROUTES:ERROR' }));
};

const searchMyEvents: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];
    const {
        query,
        itemsPerPage,
        pageNumber,
        withMedia,
        withUser,
    } = req.query;
    const {
        distanceOverride,
    } = req.body;

    const integerColumns = ['maxViews', 'longitude', 'latitude'];
    const searchArgs = getSearchQueryArgs(req.query, integerColumns);
    const requirements: any = {
        fromUserId: userId,
    };
    if (query?.includes('drafts-only')) {
        requirements.isDraft = true;
    }
    if (query?.includes('public-only')) {
        requirements.isPublic = true;
    }
    const searchPromise = Store.events.searchMyEvents(
        req.headers,
        userId,
        requirements,
        searchArgs[0],
        searchArgs[1],
        {
            distanceOverride,
            withMedia,
            withUser,
        },
    );
    const countPromise = Promise.resolve();

    return Promise.all([searchPromise, countPromise]).then(([result]) => {
        const response = {
            results: result.events,
            media: result.media,
            pagination: {
                itemsPerPage: Number(itemsPerPage),
                pageNumber: Number(pageNumber),
            },
        };

        res.status(200).send(response);
    })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:EVENTS_ROUTES:ERROR' }));
};

// NOTE: Internal endpoint, called by messages-service for the group page. That page is also read signed out.
const searchGroupEvents: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];
    const {
        withUser,
        groupIds,
    } = req.body;
    const {
        query,
        itemsPerPage,
        pageNumber,
        withMedia,
    } = req.query;

    // Without the membership list the group page still shows the group's public events
    const readableGroupIds = !userId ? [] : await getReadableGroupIds(req.headers).catch((err) => {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Failed to look up groups; showing public group events only'],
            traceArgs: { 'error.message': err?.message, 'user.id': userId },
        });
        return [];
    });

    const searchPromise = Store.events.findGroupEvents(req.headers, groupIds || [], {
        withUser,
        withMedia,
        readableGroupIds,
        userId,
    });

    return Promise.all([searchPromise]).then(([result]) => {
        const response = {
            results: result.events,
            media: result.media,
            pagination: {
                itemsPerPage: Number(itemsPerPage),
                pageNumber: Number(pageNumber),
            },
        };

        res.status(200).send(response);
    })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:EVENTS_ROUTES:ERROR' }));
};

const searchSpaceEvents: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];
    const {
        spaceIds,
    } = req.body;
    const {
        query,
        itemsPerPage,
        pageNumber,
        withMedia,
    } = req.query;

    const searchPromise = Store.events.findSpaceEvents(spaceIds || []);

    return Promise.all([searchPromise]).then(([events]) => {
        const response = {
            results: events,
            pagination: {
                itemsPerPage: Number(itemsPerPage),
                pageNumber: Number(pageNumber),
            },
        };

        res.status(200).send(response);
    })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:EVENTS_ROUTES:ERROR' }));
};

// NOTE: This should remain a non-public endpoint
const findEvents: RequestHandler = async (req: any, res: any) => {
    // const userId = req.headers['x-userid'];

    const {
        limit,
        order,
        eventIds,
        withMedia,
        withUser,
        lastContentCreatedAt,
        authorId,
        isDraft,
    } = req.body;

    return Store.events.findEvents(req.headers, eventIds, {
        authorId,
        limit: limit || 21,
        order,
        before: lastContentCreatedAt,
        isDraft,
    }, {
        withMedia: !!withMedia,
        withUser: !!withUser,
        shouldHideMatureContent: true, // TODO: Check the user settings to determine if mature content should be hidden
    })
        .then(({ events, media }) => res.status(200).send({ events, media }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:EVENTS_ROUTES:ERROR' }));
};

// TODO: Use Env variables
const getSignedUrlPrivateBucket = (req, res) => getSignedUrlResponse(req, res, process.env.BUCKET_PRIVATE_USER_DATA);

const getSignedUrlPublicBucket = (req, res) => getSignedUrlResponse(req, res, process.env.BUCKET_PUBLIC_USER_DATA);

// DELETE
const deleteEvents = (req, res) => {
    const userId = req.headers['x-userid'];
    // TODO: RSERV-52 | Consider archiving only, and delete/archive associated reactions from reactions-service

    return Store.events.deleteEvents({
        ...req.body,
        fromUserId: userId,
    })
        .then(([events]) => res.status(202).send(events))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:EVENTS_ROUTES:ERROR' }));
};

export {
    createEvent,
    updateEvent,
    getEventDetails,
    // searchEvents,
    searchGroupEvents,
    searchSpaceEvents,
    searchEvents,
    searchMyEvents,
    findEvents,
    getSignedUrlPrivateBucket,
    getSignedUrlPublicBucket,
    deleteEvents,
};
