import { randomUUID } from 'crypto';
import { RequestHandler } from 'express';
import {
    CurrentSocialValuations, ErrorCodes, MetricNames, Notifications, PushNotifications, UserConnectionTypes,
} from 'therr-js-utilities/constants';
import {
    getBrandContext, getSearchQueryArgs, isTestAccount, parseHeaders,
} from 'therr-js-utilities/http';
import logSpan from 'therr-js-utilities/log-or-update-span';
import normalizePhoneNumber from 'therr-js-utilities/normalize-phone-number';
import { isSmsDestinationAllowed } from 'therr-js-utilities/sms-destination-policy';
import normalizeEmail from 'normalize-email';
import emailValidator from 'therr-js-utilities/email-validator';
import deepEmailValidate from 'deep-email-validator';
import * as globalConfig from '../../../../global-config';
import sendEmailAndOrPushNotification from '../utilities/sendEmailAndOrPushNotification';
import notifyUserOfUpdate from '../utilities/notifyUserOfUpdate';
import Store from '../store';
import handleHttpError from '../utilities/handleHttpError';
import translate, { translateOptional } from '../utilities/translator';
import { translateNotification } from './notifications';
import { createUserHelper } from './helpers/user';
import sendContactInviteEmail from '../api/email/for-social/sendContactInviteEmail';
import twilioClient from '../api/twilio';
import { createOrUpdateAchievement } from './helpers/achievements';
import { headersForOtherUser } from './helpers/awardHabitAchievements';
import { parseConfigValue } from './config';
import { IFindUsersByContactInfo } from '../store/UsersStore';
import { ICreatedUserConnection } from '../store/UserConnectionsStore';
import { getHostContext } from '../constants/hostContext';
import recordFunnelMetric from '../utilities/recordFunnelMetric';
import { getInterestRanking, logShadowInterestRanking } from '../utilities/interestWeights';

// Moved to utilities/interestWeights so the live formula and the shadow candidate it is
// being compared against live side by side and can be unit-tested together.

// Every phone invite is a paid SMS to a number the requester chose. The gateway limits this
// route per IP, but nothing bounded the size of `inviteList`, so one request could text an
// entire address book. Email invites are free and stay uncapped.
const MAX_SMS_INVITES_PER_REQUEST = 25;

// Address books routinely store numbers without a country code. `normalizePhoneNumber` assumes
// US for those and returns them as "1 (317) 555-1234" — no `+`, so the allowlist (which fails
// closed on a missing country code) would silently drop every such contact. Restore the `+` it
// already implied before asking; a string that never parsed stays invalid either way.
const isSmsInviteDestinationAllowed = (normalizedPhoneNumber: string) => isSmsDestinationAllowed(
    normalizedPhoneNumber.startsWith('+') ? normalizedPhoneNumber : `+${normalizedPhoneNumber}`,
);

const getTherrFromPhoneNumber = (receivingPhoneNumber: string) => {
    if (receivingPhoneNumber.startsWith('+44')) {
        return process.env.TWILIO_SENDER_PHONE_NUMBER_GB;
    }

    return process.env.TWILIO_SENDER_PHONE_NUMBER;
};

/**
 * What a push or an e-mail calls someone. First and last names are optional, and printing them as they
 * are said "null null". Never the e-mail address: the reader may not be a connection yet.
 */
const getSenderName = (
    { firstName, lastName, userName }: { firstName?: string | null; lastName?: string | null; userName?: string | null },
    locale: string,
): string => [firstName, lastName].filter(Boolean).join(' ') || userName || translate(locale, 'notifications.unknownSender');

const failsafeBlackListRequest = (email) => Store.blacklistedEmails.get({
    email,
}).catch((err) => {
    console.log(err);
    return [];
});

// CREATE
// RSERV-24 closed: `requestingUserId` still arrives in the body (the deployed mobile
// app sends it and cannot be force-updated), but it is rejected below unless it matches
// the `x-userid` header, so the body value can no longer be used to impersonate.
const createUserConnection: RequestHandler = async (req: any, res: any) => {
    const {
        requestingUserId,
        requestingUserFirstName,
        requestingUserLastName,
        requestingUserEmail,
        acceptingUserId,
        acceptingUserPhoneNumber,
        acceptingUserEmail,
    } = req.body;

    const {
        authorization,
        locale,
        userId,
        userName,
        whiteLabelOrigin,
        brandVariation,
        platform,
    } = parseHeaders(req.headers);
    const fromUserFullName = getSenderName({ firstName: requestingUserFirstName, lastName: requestingUserLastName, userName }, locale);

    let acceptingUser: {
        id?: string,
        deviceMobileFirebaseToken?: string;
        email?: string;
        isUnclaimed?: boolean;
        settingsEmailInvites?: boolean;
        settingsLocale?: string;
    } = {
        id: acceptingUserId,
        email: acceptingUserEmail,
    };

    if (requestingUserId !== userId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.userConnections.mismatchTokenUserId'),
            statusCode: 400,
        });
    }

    // 1. Lookup User in DB and send e-mail invite if not found
    if (!acceptingUser.id) {
        try {
            const userResults = await Store.users.findUser({
                phoneNumber: acceptingUserPhoneNumber,
                email: acceptingUserEmail,
            }, ['id', 'deviceMobileFirebaseToken', 'email', 'isUnclaimed', 'settingsEmailInvites', 'settingsLocale']);

            let unverifiedUser;

            // 1a. Send email invite when user does not exist
            if (!userResults.length && acceptingUserEmail) {
                const blacklistedEmails = await failsafeBlackListRequest(acceptingUserEmail);
                const emailIsBlacklisted = blacklistedEmails?.length;
                const deepEmailValidation = await deepEmailValidate({
                    email: acceptingUserEmail,
                    sender: process.env.AWS_FEEDBACK_EMAIL_ADDRESS as any,
                    validateSMTP: false, // TODO: Consider enabling after testing in production (not working from localhost?)
                });
                // NOTE: This caused AWS SES Bounce rates to block our account.
                // This is disabled until we can find a better way to handle this.
                const isAutoUserCreateEnabled = await Store.config.get('features.isAutoUserCreateEnabled')
                    .then((configResults) => configResults?.length && parseConfigValue(configResults[0].value, configResults[0].type));

                if (isAutoUserCreateEnabled
                    && !emailIsBlacklisted
                    && acceptingUserEmail
                    && emailValidator.validate(acceptingUserEmail)
                    && deepEmailValidation?.valid) {
                    // NOTE: This caused AWS SES Bounce rates to block our account.
                    // This is disabled until we can find a better way to handle this.
                    unverifiedUser = await createUserHelper(req.headers, {
                        email: acceptingUserEmail,
                    }, {
                        userByInviteDetails: {
                            fromName: fromUserFullName,
                            fromEmail: requestingUserEmail,
                            toEmail: acceptingUserEmail,
                        },
                    });
                } else {
                    return handleHttpError({
                        res,
                        message: translate(locale, 'errorMessages.userConnections.noUserFound'),
                        statusCode: 404,
                    });
                }
            }

            // 1b. Capture user id for step 2 when found in DB or use the unverified user that is created by invite
            acceptingUser = unverifiedUser || userResults[0];

            // A phone number nobody has registered. The e-mail case answered above.
            if (!acceptingUser) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.userConnections.noUserFound'),
                    statusCode: 404,
                });
            }

            if (acceptingUser.id === requestingUserId) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.userConnections.noRequestSelf'),
                    statusCode: 400,
                });
            }
        } catch (err: any) {
            return handleHttpError({
                err,
                res,
                message: 'SQL:USER_CONNECTIONS_ROUTES:ERROR',
            });
        }
    } else {
        try {
            const userResults = await Store.users.findUser({
                id: acceptingUserId,
            }, ['id', 'deviceMobileFirebaseToken', 'email', 'isUnclaimed', 'settingsEmailInvites', 'settingsLocale']);

            // 1b. Capture user id for step 2 when found in DB
            acceptingUser = userResults[0];

            // The account was deleted after the list that showed it was loaded
            if (!acceptingUser) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.userConnections.noUserFound'),
                    statusCode: 404,
                });
            }
        } catch (err: any) {
            return handleHttpError({
                err,
                res,
                message: 'SQL:USER_CONNECTIONS_ROUTES:ERROR',
            });
        }
    }

    // TODO: Make this one DB request
    // 2. If user is found, create the connection and send notifications
    return Store.userConnections.getUserConnections({
        requestingUserId,
        acceptingUserId: acceptingUser.id,
    }, true)
        .then((getResults) => {
            let connectionPromise;

            if (getResults.length && !getResults[0].isConnectionBroken && getResults[0].requestStatus !== UserConnectionTypes.MIGHT_KNOW) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.userConnections.alreadyExists'),
                    statusCode: 400,
                });
            }

            if (getResults.length && getResults[0].isConnectionBroken) {
                // Re-create connection after unconnection. The row is just as likely to be stored
                // as (other -> me), so the store matches either direction.
                connectionPromise = Store.userConnections.convertToPendingRequest(
                    requestingUserId,
                    acceptingUser.id as string,
                    getResults[0],
                );
            } else {
                connectionPromise = getResults[0]?.requestStatus === UserConnectionTypes.MIGHT_KNOW
                    ? Store.userConnections.convertToPendingRequest(
                        requestingUserId,
                        acceptingUser.id as string,
                        getResults[0],
                    )
                    : Store.userConnections.createUserConnection({
                        requestingUserId,
                        acceptingUserId: acceptingUser.id as string,
                        requestStatus: UserConnectionTypes.PENDING,
                    });
            }

            return connectionPromise.then(([userConnection]) => {
                // Someone else changed the row between the lookup and the update
                if (!userConnection) {
                    return handleHttpError({
                        res,
                        message: translate(locale, 'errorMessages.userConnections.alreadyExists'),
                        statusCode: 400,
                    });
                }

                if (!getResults[0]?.isConnectionBroken) {
                    createOrUpdateAchievement(req.headers, {
                        achievementClass: 'socialite',
                        achievementTier: '1_1',
                        progressCount: 1,
                    }).catch((err) => {
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['Error while creating socialite achievements for sent friend requests, tier 1_1'],
                            traceArgs: {
                                'error.message': err?.message,
                            },
                        });
                    });
                }

                // NOTE: no need to refetch user from DB
                // eslint-disable-next-line no-empty-pattern
                sendEmailAndOrPushNotification(({}, []) => Promise.resolve<any>([acceptingUser as {
                    deviceMobileFirebaseToken: string;
                    email: string;
                    isUnclaimed: boolean;
                    settingsEmailInvites: boolean;
                }]), req.headers, {
                    authorization,
                    fromUser: {
                        id: userId,
                        userName: fromUserFullName,
                    },
                    locale,
                    toUserId: acceptingUser.id as string,
                    type: PushNotifications.Types.newConnectionRequest,
                    retentionEmailType: PushNotifications.Types.newConnectionRequest,
                    whiteLabelOrigin,
                    brandVariation,
                });

                return Store.notifications.createNotification(brandVariation, {
                    userId: acceptingUser.id as string,
                    type: Notifications.Types.CONNECTION_REQUEST_RECEIVED,
                    associationId: userConnection.id,
                    isUnread: true,
                    messageLocaleKey: Notifications.MessageKeys.CONNECTION_REQUEST_RECEIVED,
                    messageParams: {
                        userId: requestingUserId,
                        firstName: requestingUserFirstName,
                        lastName: requestingUserLastName,
                        userName,
                    },
                }).then(([notification]) => ({
                    ...userConnection,
                    // The sender's app relays this to the person who was asked, so it is in their language
                    notification: translateNotification(notification, acceptingUser.settingsLocale || locale),
                })).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error while creating notification for new connection request'],
                        traceArgs: {
                            'error.message': err?.message,
                            'req.routeName': 'CreateUserConnection',
                            method: 'sendEmailAndOrPushNotification',
                        },
                    });
                }).then((response) => res.status(201).send(response));
            });
        })
        .catch((err) => handleHttpError({
            err,
            res,
            message: 'SQL:USER_CONNECTIONS_ROUTES:ERROR',
        }));
};

const createOrInviteUserConnections: RequestHandler = async (req: any, res: any) => {
    const {
        requestingUserId,
        requestingUserFirstName,
        requestingUserLastName,
        requestingUserEmail,
        inviteList,
    } = req.body;
    const {
        authorization,
        locale,
        userId,
        userName,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const fromUserFullName = getSenderName({ firstName: requestingUserFirstName, lastName: requestingUserLastName, userName }, locale);
    let coinRewardsTotal = 0;

    if (requestingUserId !== userId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.userConnections.mismatchTokenUserId'),
            statusCode: 400,
        });
    }

    // 1. Lookup Users in DB, collect those that exist, send e-mail invite to those that do not yet exist
    try {
        const userResults = await Store.users.findUsersByContactInfo(inviteList);
        const matchedUsers: any[] = [];
        const otherUserEmails: any[] = [];
        const otherUserPhoneNumbers: any[] = [];
        inviteList.forEach((contact) => {
            const isFound = userResults.some((result) => {
                if (contact.email && normalizeEmail(contact.email) === result.email) {
                    matchedUsers.push(result);
                    return true;
                }

                if (contact.phoneNumber && result.phoneNumber && normalizePhoneNumber(contact.phoneNumber) === result.phoneNumber) {
                    matchedUsers.push(result);
                    return true;
                }

                return false;
            });

            if (!isFound) {
                if (contact.email) {
                    if (emailValidator.validate(contact.email)) {
                        otherUserEmails.push({
                            email: normalizeEmail(contact.email),
                        });
                    }
                } else if (contact.phoneNumber) {
                    const normalizedPhoneNumber = normalizePhoneNumber(contact.phoneNumber);
                    if (normalizedPhoneNumber) {
                        otherUserPhoneNumbers.push({
                            phoneNumber: normalizedPhoneNumber,
                        });
                    }
                }
                // If no email or normal phone number, do nothing
            }
        });

        // One person can be on several contact cards, or on one by e-mail and another by phone. The
        // sender is often in their own address book too.
        const existingUsers: any[] = [...new Map(matchedUsers.map((user) => [user.id, user])).values()]
            .filter((user) => user.id !== userId);

        // 2a. Dedupe by requestingUserId — skip invitees this user already
        // contacted in the past INVITE_RESEND_COOLDOWN_DAYS days. Without this,
        // a user can re-trigger the same email/SMS by re-tapping the invite
        // button. For HABITS where invites are mandatory for pact creation,
        // that's a high-volume spam vector against the very people the viral
        // loop depends on. The cooldown still allows legitimate re-invites
        // after a meaningful gap.
        const INVITE_RESEND_COOLDOWN_DAYS = 30;
        const cooldownSinceDate = new Date(Date.now() - INVITE_RESEND_COOLDOWN_DAYS * 24 * 60 * 60 * 1000);
        const recentInvites = await Store.invites.getRecentByRequestingUser(
            userId,
            otherUserEmails.map((e) => e.email).filter(Boolean),
            otherUserPhoneNumbers.map((p) => p.phoneNumber).filter(Boolean),
            cooldownSinceDate,
        ).catch((err) => {
            // Fail-open on dedupe lookup: better to send a possible duplicate
            // than to hard-block a legitimate invite. Log so we notice if this
            // path is consistently failing.
            logSpan({
                level: 'warn',
                messageOrigin: 'API_SERVER',
                messages: ['Failed to query recent invites for dedupe; allowing send'],
                traceArgs: { 'error.message': err?.message },
            });
            return [] as Array<{ email?: string; phoneNumber?: string }>;
        });

        const recentInviteEmails = new Set(recentInvites.map((row) => row.email).filter(Boolean) as string[]);
        const recentInvitePhones = new Set(recentInvites.map((row) => row.phoneNumber).filter(Boolean) as string[]);

        // 2b. De-duplicate within the batch itself. Phone address books routinely
        // carry the same email/number on multiple contact cards, so inviteList
        // can contain the same channel twice. A duplicate is fatal to the
        // upsert below — Postgres rejects an ON CONFLICT DO UPDATE that would
        // touch the same row twice ("cannot affect row a second time") — which
        // would drop the entire batch. It would also double-send and
        // double-reward. Dedupe before any of those read the arrays.
        const dedupeByKey = <T>(contacts: T[], key: keyof T): T[] => [
            ...new Map(contacts.map((contact) => [contact[key], contact])).values(),
        ];

        // A store-review / QA account never emails or texts someone who is not on the app
        // (#3073): those addresses come from a reviewer's typed or synced contacts and belong to
        // real people. Existing users still get the in-app request, whose push is dropped for
        // non-test recipients in `sendEmailAndOrPushNotification`.
        const isActorTestAccount = isTestAccount(req.headers);
        const sendableEmailContacts = isActorTestAccount ? [] : dedupeByKey(
            otherUserEmails.filter((contact) => !recentInviteEmails.has(contact.email)),
            'email',
        );
        const sendablePhoneContacts = isActorTestAccount ? [] : dedupeByKey(
            otherUserPhoneNumbers.filter((contact) => !recentInvitePhones.has(contact.phoneNumber)
                && isSmsInviteDestinationAllowed(contact.phoneNumber)),
            'phoneNumber',
        ).slice(0, MAX_SMS_INVITES_PER_REQUEST);

        // NOTE: Current set to 0 coin reward while we debug spammers
        coinRewardsTotal += (sendableEmailContacts.length * CurrentSocialValuations.inviteSent)
            + (sendablePhoneContacts.length * CurrentSocialValuations.inviteSent);

        // Funnel: outbound invites (email + SMS + in-app requests to existing users)
        const totalInvitesSent = sendableEmailContacts.length + sendablePhoneContacts.length + existingUsers.length;
        if (totalInvitesSent > 0) {
            recordFunnelMetric(MetricNames.FUNNEL_INVITE_SENT, userId, {
                brandVariation: brandVariation || '',
            }, String(totalInvitesSent));
        }

        // 2. Persist the sendable invites first (upsert) so the magic link
        // embedded in each email/SMS carries the same token as the stored row.
        // A fresh token is minted per send and refreshed on any pre-existing
        // row, so an old link can't be reused after a new invite. Existing-user
        // invites are tracked separately below (they get in-app connection
        // requests, not magic links).
        // Invite links must land on the host that belongs to the brand that sent them. A niche
        // app with its own subdomain sets `appHostFull`, and `habitsSubdomainRoutes` exists
        // specifically to serve `/invite/link/:token` there; without this, a Friends with
        // Habits invite bounced the recipient to therr.com. Brands with no subdomain of their
        // own keep falling back to the global host — note this deliberately does NOT fall back
        // to `parentHomepageUrl` the way the pact flow does, because for Therr that resolves to
        // the marketing site (therr.app), which does not serve this route.
        const contextConfig = getHostContext(whiteLabelOrigin, brandVariation);
        const hostFull = contextConfig.emailTemplates.appHostFull
            || `${globalConfig[process.env.NODE_ENV].hostFull}`;

        // Only Therr ships a tagline; every other brand renders the short form.
        const brandTagline = translateOptional(locale, `invites.phoneTaglines.${brandVariation}`) ?? '';
        const emailInvitesToPersist = sendableEmailContacts.map((contact) => ({
            requestingUserId: userId,
            email: contact.email,
            isAccepted: false,
            token: randomUUID(),
            brandVariation,
        }));
        const phoneInvitesToPersist = sendablePhoneContacts.map((contact) => ({
            requestingUserId: userId,
            phoneNumber: contact.phoneNumber,
            isAccepted: false,
            token: randomUUID(),
            brandVariation,
        }));

        const [persistedEmailInvites, persistedPhoneInvites] = await Promise.all([
            Store.invites.upsertInvitesWithTokens('email', emailInvitesToPersist),
            Store.invites.upsertInvitesWithTokens('phoneNumber', phoneInvitesToPersist),
        ]).catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Failed to persist magic-link invites'],
                traceArgs: { 'error.message': err?.message },
            });
            return [[], []] as Array<Array<{ email?: string; phoneNumber?: string; token: string }>>;
        });

        // 3. Send email invites (with magic link) to non-existent, dedupe-filtered users
        const emailSendPromises: any[] = persistedEmailInvites.map((invite) => sendContactInviteEmail({
            locale,
            toAddresses: [invite.email as string],
            agencyDomainName: whiteLabelOrigin,
            brandVariation,
        }, {
            fromName: `${requestingUserFirstName} ${requestingUserLastName}`,
            fromEmail: requestingUserEmail || '',
            toEmail: invite.email as string,
            inviteToken: invite.token,
        }));

        // 4. Send phone invites (with magic link) to non-existent, dedupe-filtered users
        const phoneSendPromises: any[] = persistedPhoneInvites.map((invite) => twilioClient.messages
            .create({
                body: translate(locale, 'invites.phone', {
                    name: `${requestingUserFirstName} ${requestingUserLastName}`,
                    // `brandShortName`, not `brandName`: for Therr the latter is "Therr App",
                    // which would read "invited you to Therr App — the local community…".
                    brandName: contextConfig.brandShortName,
                    brandTagline,
                    inviteUrl: `${hostFull}/invite/link/${invite.token}`,
                }),
                to: invite.phoneNumber as string, // Text this number
                from: getTherrFromPhoneNumber(invite.phoneNumber as string), // From a valid Twilio number
            }));

        // 5. Track existing-user invites (no magic link needed) and fire the
        // outbound sends. Achievement progress counts every intended invite.
        Store.invites.createIfNotExist(existingUsers
            .map((invite) => ({
                requestingUserId: userId,
                email: invite.email,
                phoneNumber: invite.phoneNumber,
                isAccepted: false,
                brandVariation,
            })))
            .then((createdIds) => {
                createOrUpdateAchievement(req.headers, {
                    achievementClass: 'socialite',
                    achievementTier: '1_1',
                    progressCount: createdIds.length + persistedEmailInvites.length + persistedPhoneInvites.length,
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error while creating socialite achievements for multiple sent friend requests, tier 1_1'],
                        traceArgs: {
                            'error.message': err?.message,
                        },
                    });
                });
                return Promise.all(emailSendPromises);
            })
            .then(() => Promise.all(phoneSendPromises))
            .catch((err) => { // TODO: change to Promise.allSettled
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message],
                    traceArgs: {
                        issue: 'failed to create invite',
                    },
                });
            });

        // 4a. Reward inviter with coins
        if (coinRewardsTotal > 0) {
            Store.users.updateUser({
                settingsTherrCoinTotal: coinRewardsTotal,
            }, {
                id: userId,
            }).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message],
                    traceArgs: {
                        issue: 'error while updating user coins',
                        'error.message': err?.message,
                    },
                });
            });
        }

        // 5. Send in-app invites to existing users
        if (existingUsers.length > 0) {
            const connections = await Store.userConnections.findUserConnections(userId, existingUsers.map((user) => user.id));
            // Whichever of the two sent the original request, there is one row per pair
            const connectionsByUserId = new Map<string, any>(connections.map((connection) => [
                connection.requestingUserId === userId ? connection.acceptingUserId : connection.requestingUserId,
                connection,
            ]));
            const newConnectionUserIds: string[] = existingUsers
                .map((user) => user.id)
                .filter((id) => !connectionsByUserId.has(id));
            // A suggestion from contact sync is not a request yet. Everyone else with a row is left
            // alone: connected, already asked, declined or removed.
            const suggestedUserIds: string[] = existingUsers
                .map((user) => user.id)
                .filter((id) => connectionsByUserId.get(id)?.requestStatus === UserConnectionTypes.MIGHT_KNOW
                    && !connectionsByUserId.get(id)?.isConnectionBroken);

            // Each write commits on its own, so one that fails must not hide the others: the people
            // they asked would never hear of it, and a retry would skip them as already asked.
            const results = await Promise.allSettled<ICreatedUserConnection[]>([
                Store.userConnections.createUserConnections(userId, newConnectionUserIds),
                ...suggestedUserIds.map((id) => Store.userConnections
                    .convertToPendingRequest(userId, id, connectionsByUserId.get(id))),
            ]);
            const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
            const savedConnections = results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
            if (failures.length && !savedConnections.length) {
                throw failures[0].reason;
            }
            failures.forEach(({ reason }) => logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Failed to save some connection requests of a batch invite'],
                traceArgs: { 'error.message': reason?.message },
            }));
            const userConnections = savedConnections
                .map(({ id, acceptingUserId, requestingUserId: fromUserId }) => ({
                    id,
                    acceptingUserId,
                    requestingUserId: fromUserId,
                }));

            // 5a. Send notifications for each request that was really created
            userConnections.forEach((userConnection) => {
                const acceptingUser = existingUsers.find((user) => user.id === userConnection.acceptingUserId);

                // The recipient accepts from this notification, as with a single request. This helper
                // drops it when a store-review account asks a real user (#3073).
                notifyUserOfUpdate(req.headers, {
                    userId: userConnection.acceptingUserId,
                    type: Notifications.Types.CONNECTION_REQUEST_RECEIVED,
                    associationId: userConnection.id,
                    isUnread: true,
                    messageLocaleKey: Notifications.MessageKeys.CONNECTION_REQUEST_RECEIVED,
                    messageParams: {
                        userId,
                        firstName: requestingUserFirstName,
                        lastName: requestingUserLastName,
                        userName,
                    },
                }, {
                    toUserId: userConnection.acceptingUserId,
                }, {
                    shouldCreateDBNotification: true,
                    shouldSendPushNotification: false,
                    shouldSendEmail: false,
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error while creating notification for new connection request'],
                        traceArgs: {
                            'error.message': err?.message,
                            'req.routeName': 'CreateOrInviteUserConnections',
                        },
                    });
                });

                // NOTE: no need to refetch user from DB
                sendEmailAndOrPushNotification(() => Promise.resolve([{
                    deviceMobileFirebaseToken: acceptingUser.deviceMobileFirebaseToken,
                    email: acceptingUser.email,
                    isUnclaimed: acceptingUser.isUnclaimed,
                    settingsEmailInvites: acceptingUser.settingsEmailInvites,
                }]), req.headers, {
                    authorization,
                    fromUser: {
                        id: userId,
                        userName: fromUserFullName,
                    },
                    locale,
                    toUserId: acceptingUser.id,
                    type: PushNotifications.Types.newConnectionRequest,
                    retentionEmailType: PushNotifications.Types.newConnectionRequest,
                    whiteLabelOrigin,
                    brandVariation,
                });
            });

            return res.status(201).send({ userConnections });
        }

        return res.status(201).send({});
    } catch (err: any) {
        return handleHttpError({
            err,
            res,
            message: 'SQL:USER_CONNECTIONS_ROUTES:ERROR',
        });
    }
};

const findPeopleYouMayKnow: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];
    const requestingUserId = userId;
    const locale = req.headers['x-localecode'] || 'en-us';
    // Brand-scope contact matching (see getBrandContext — defaults to THERR for legacy tokens)
    // so niche apps do not suggest or seed MIGHT_KNOW edges to cross-brand accounts.
    const { brandVariation } = getBrandContext(req.headers);

    const { contacts } = req.body;
    const contactEmails: IFindUsersByContactInfo[] = [];
    const contactPhones: IFindUsersByContactInfo[] = [];
    contacts.forEach((contact) => {
        if (contact.emailAddresses?.length) {
            contact.emailAddresses.forEach((item: any) => {
                contactEmails.push({
                    email: item.email,
                });
            });
        }
        if (contact.phoneNumbers?.length) {
            contact.phoneNumbers.forEach((item: any) => {
                contactPhones.push({
                    phoneNumber: item.number,
                });
            });
        }
    });

    const contactsLimitedForPerformance = contactEmails.slice(0, 500).concat(contactPhones.slice(0, 500));

    return Store.users.findUsersByContactInfo(
        contactsLimitedForPerformance,
        ['id', 'email', 'phoneNumber', 'firstName', 'lastName', 'userName'],
        brandVariation,
        !isTestAccount(req.headers), // a real user is never matched with a store-review / QA account (#3073)
    ).then((users: { id: string; email?: string; phoneNumber?: string; firstName?: string; lastName?: string; userName?: string }[]) => {
        // TODO: Add db constraint to prevent requestingUserId equal to acceptingUserId
        const filteredUsers = users.filter((u) => u.id !== requestingUserId);
        const mightKnowConnections = filteredUsers.map((user) => ({
            requestingUserId,
            acceptingUserId: user.id,
            requestStatus: UserConnectionTypes.MIGHT_KNOW,
        }));

        return Store.userConnections.createIfNotExist(mightKnowConnections)
            .then(() => filteredUsers);
    })
        .then((matchedUsers) => res.status(201).send({
            mightKnow: matchedUsers.length,
            matchedUsers: matchedUsers.map((u) => ({
                id: u.id,
                email: u.email,
                phoneNumber: u.phoneNumber,
                firstName: u.firstName,
                lastName: u.lastName,
                userName: u.userName,
            })),
        }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_CONNECTIONS_ROUTES:ERROR' }));
};

// READ
// `requestingUserId` is a route param, so without this guard any authenticated user could
// read the connection row of any other pair. Matches the check in `createUserConnection`.
/**
 * Deliberately NOT brand-scoped. This reads a single connection by its
 * (requestingUserId, acceptingUserId) pair — a targeted lookup, not discovery — and the
 * guard below restricts it to pairs the caller is themselves a member of, so there is no
 * id-walking path to another user's connections.
 *
 * Scoping it would break the case it exists for: a connection formed in one app is a fact
 * about two identities, and `main.userConnections` records no brand. A user signed into
 * Habits who is also a Therr user would get a 404 for a connection that demonstrably
 * exists. Brand scoping belongs on discovery (searchUsers, searchUserPairings,
 * findUsersByContactInfo), which is where a cross-brand result actually leaks accounts.
 */
const getUserConnection = (req, res) => {
    const { locale, userId } = parseHeaders(req.headers);

    if (`${req.params.requestingUserId}` !== `${userId}`) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.userConnections.mismatchTokenUserId'),
            statusCode: 403,
        });
    }

    return Store.userConnections.getUserConnections({
        requestingUserId: req.params.requestingUserId,
        acceptingUserId: Number(req.query.acceptingUserId),
    })
        .then((results) => {
            if (!results.length) {
                return handleHttpError({
                    res,
                    message: `No user connection found with id, ${req.params.requestingUserId}.`,
                    statusCode: 404,
                });
            }
            return res.status(200).send(results[0]);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_CONNECTIONS_ROUTES:ERROR' }));
};

const getTopRankedConnections = (req, res) => {
    const {
        authorization,
        locale,
        userId,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const {
        groupSize,
        distanceMeters,
        latitude,
        longitude,
        pageSize,
    } = req.query;
    let requestingUserDetails: any = {};

    return Store.users.getUserById(userId, ['id', 'lastKnownLatitude', 'lastKnownLongitude'])
        .then(([user]) => {
            requestingUserDetails = {
                ...user,
                lastKnownLatitude: latitude || user.lastKnownLatitude,
                lastKnownLongitude: longitude || user.lastKnownLongitude,
            };
            if (!requestingUserDetails.lastKnownLatitude || !requestingUserDetails.lastKnownLongitude) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.userConnections.locationRequired'),
                    statusCode: 400,
                    errorCode: ErrorCodes.LOCATION_REQUIRED,
                });
            }

            return Store.userConnections.searchUserConnections({
                orderBy: 'interactionCount',
                filterBy: 'lastKnownLocation',
                query: distanceMeters || 96560.6, // ~60 miles converted to meters
                order: 'desc',
                pagination: {
                    itemsPerPage: pageSize || 20,
                    pageNumber: 1,
                },
                userId,
                latitude: requestingUserDetails.lastKnownLatitude,
                longitude: requestingUserDetails.lastKnownLongitude,
            }).then((results) => {
                const userIds = results?.reduce((acc, cur) => [...new Set([...acc, cur.requestingUserId, cur.acceptingUserId])], [requestingUserDetails.id]);

                // No column list: getByUserIds selects `userInterests.*` and ignores its
                // `returning` argument, so affinityScore / negativeCount / lastEngagedAt
                // already arrive for the shadow comparison below. Passing a list here would
                // read as though it were filtering the projection when it does nothing —
                // and naming the new columns explicitly would break this read against a
                // pre-migration schema, which selecting `*` tolerates.
                return Store.userInterests.getByUserIds(userIds, {
                    isEnabled: true,
                }, 'engagementCount')
                    .then((userInterests) => {
                        // Shadow only — the ordering below is still the live engagementCount
                        // ranking. This measures how far the affinity-based weight would move
                        // it, so the read path can be flipped on evidence rather than hope.
                        // Scoped to the requesting user's own rows: mixing several users'
                        // interests into one ordering would measure nothing meaningful.
                        logShadowInterestRanking(userId, userInterests.filter((i) => i.userId === userId && i.isEnabled));

                        const interestsIdMap = {};
                        userInterests.forEach((uInterest) => {
                            if (uInterest.isEnabled) {
                                const thisUser = {
                                    id: uInterest.userId,
                                    score: uInterest.score,
                                    engagementCount: uInterest.engagementCount,
                                    ranking: getInterestRanking(uInterest.engagementCount, uInterest.score),
                                    updatedAt: uInterest.updatedAt,
                                };
                                if (!interestsIdMap[uInterest.interestId]) {
                                    interestsIdMap[uInterest.interestId] = {
                                        displayNameKey: uInterest.displayNameKey,
                                        emoji: uInterest.emoji,
                                        users: [thisUser],
                                    };
                                } else {
                                    interestsIdMap[uInterest.interestId].users.push(thisUser);
                                }
                            }
                        });
                        let sharedInterests = {};
                        Object.entries(interestsIdMap).forEach(([key, value]) => {
                            if (interestsIdMap[key]?.users?.length > 1) {
                                sharedInterests[key] = value;
                            }
                        });
                        // Use own user interests when no other users nearby
                        if (!results?.length) {
                            sharedInterests = interestsIdMap;
                        }
                        return res.status(200).send({
                            results,
                            sharedInterests,
                            requestingUserDetails,
                            hasNearbyConnections: !!results?.length,
                            pagination: {
                                itemsPerPage: Number(20),
                                pageNumber: Number(1),
                            },
                        });
                    });
            });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_CONNECTIONS_ROUTES:ERROR' }));
};

const searchUserConnections: RequestHandler = (req: any, res: any) => {
    const {
        filterBy,
        filterOperator,
        query,
        itemsPerPage,
        pageNumber,
        shouldCheckReverse,
    } = req.query;
    const integerColumns = ['interactionCount'];
    const searchArgs = getSearchQueryArgs(req.query, integerColumns);
    const searchPromise = Store.userConnections.searchUserConnections(searchArgs[0], searchArgs[1], shouldCheckReverse);
    const countPromise = Store.userConnections.countRecords({
        filterBy,
        filterOperator,
        query,
    }, shouldCheckReverse);

    return Promise.all([searchPromise, countPromise]).then(([results, countResult]) => {
        const response = {
            results,
            pagination: {
                totalItems: Number(countResult[0].count),
                itemsPerPage: Number(itemsPerPage),
                pageNumber: Number(pageNumber),
            },
        };

        res.status(200).send(response);
    })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_CONNECTIONS_ROUTES:ERROR' }));
};

// UPDATE
// TODO: RSERV-32 - return associated users (same as search userConnections does)
const updateUserConnection = (req, res) => {
    const {
        authorization,
        locale,
        userId,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const acceptingUserId = userId;
    const requestingUserId = req.body.otherUserId;

    return Store.userConnections.getUserConnections({
        requestingUserId,
        acceptingUserId,
    }, true)
        .then((getResults) => {
            const {
                interactionCount,
                isConnectionBroken,
                requestStatus,
            } = req.body;

            if (!getResults.length) {
                return handleHttpError({
                    res,
                    message: `No user connection found with requesting user id, ${requestingUserId}.`,
                    statusCode: 404,
                });
            }

            const [existing] = getResults;
            const isAccepting = requestStatus === UserConnectionTypes.COMPLETE;
            const isAlreadyAccepted = existing.requestStatus === UserConnectionTypes.COMPLETE && !existing.isConnectionBroken;

            // Only the person who was asked can accept. A removed connection comes back through a
            // new request, never from here.
            const isAskedPerson = `${existing.acceptingUserId}` === `${userId}`;
            const isAcceptable = isAlreadyAccepted || (
                !existing.isConnectionBroken
                && isAskedPerson
                && [UserConnectionTypes.PENDING, UserConnectionTypes.DENIED].includes(existing.requestStatus)
            );
            // Everything else this route may do: decline a request, or remove a connection. Both values
            // are checked against what is allowed, because the database accepts any status and reads
            // the string "false" as a boolean.
            // Only the asked person declines, which is why they may still change that to an accept.
            const isDeclining = requestStatus === UserConnectionTypes.DENIED
                && isAskedPerson
                && existing.requestStatus !== UserConnectionTypes.MIGHT_KNOW;
            const isStatusAllowed = requestStatus === undefined || isDeclining || (isAccepting && isAcceptable);
            const isRemovalAllowed = isConnectionBroken === undefined || isConnectionBroken === true;
            if (!isStatusAllowed || !isRemovalAllowed) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.userConnections.notAcceptable'),
                    statusCode: 403,
                });
            }

            if (isAccepting && !isAlreadyAccepted) {
                Store.users.getUserById(userId, ['userName', 'firstName', 'lastName']).then((accepterRows) => {
                    const accepterName = accepterRows[0]?.userName || getSenderName(accepterRows[0] || {}, locale);

                    Promise.all([
                        // For sender
                        createOrUpdateAchievement(headersForOtherUser(req.headers, existing.requestingUserId), {
                            achievementClass: 'socialite',
                            achievementTier: '1_2',
                            progressCount: 1,
                        }),

                        // For accepter, who is always the caller here
                        createOrUpdateAchievement(req.headers, {
                            achievementClass: 'socialite',
                            achievementTier: '1_2',
                            progressCount: 1,
                        }),
                    ]).catch((err) => {
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['Error while creating socialite achievements for accepted friend requests, tier 1_2'],
                            traceArgs: {
                                'error.message': err?.message,
                            },
                        });
                    });

                    // To the person who asked, naming the one who accepted
                    sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
                        authorization,
                        fromUser: {
                            id: userId,
                            userName: accepterName,
                        },
                        locale,
                        toUserId: existing.requestingUserId,
                        type: PushNotifications.Types.connectionRequestAccepted,
                        whiteLabelOrigin,
                        brandVariation,
                    });
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: [err?.message],
                        traceArgs: {
                            'error.message': err?.message,
                        },
                    });
                });
            }

            return Store.userConnections
                .updateUserConnection({
                    requestingUserId: getResults[0].requestingUserId,
                    acceptingUserId: getResults[0].acceptingUserId,
                }, {
                    interactionCount,
                    isConnectionBroken,
                    requestStatus,
                })
                .then(() => Store.userConnections.getExpandedUserConnections({
                    requestingUserId: getResults[0].requestingUserId,
                    acceptingUserId: getResults[0].acceptingUserId,
                }))
                .then((results) => res.status(202).send(results[0]));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_CONNECTIONS_ROUTES:ERROR' }));
};

const updateUserConnectionType = (req, res) => {
    const {
        authorization,
        locale,
        userId,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const acceptingUserId = userId;
    const requestingUserId = req.body.otherUserId;

    return Store.userConnections.getUserConnections({
        requestingUserId,
        acceptingUserId,
    }, true)
        .then((getResults) => {
            if (!getResults.length) {
                return handleHttpError({
                    res,
                    message: `No user connection found with requesting user id, ${requestingUserId}.`,
                    statusCode: 404,
                });
            }

            return Store.userConnections
                .updateUserConnection({
                    requestingUserId: getResults[0].requestingUserId,
                    acceptingUserId: getResults[0].acceptingUserId,
                }, {
                    type: req.body.type,
                })
                .then(() => Store.userConnections.getExpandedUserConnections({
                    requestingUserId: getResults[0].requestingUserId,
                    acceptingUserId: getResults[0].acceptingUserId,
                }))
                .then((results) => res.status(202).send(results[0]));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_CONNECTIONS_ROUTES:ERROR' }));
};

const incrementUserConnection = (req, res) => {
    const {
        authorization,
        locale,
        userId,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const requestingUserId = userId;

    if (!userId) {
        return res.status(200).send({
            message: 'Missing user ID',
        });
    }

    const {
        incrBy,
        acceptingUserId,
    } = req.body;

    const ceilIncrBy = Math.min(5, (incrBy || 1));

    return Store.userConnections
        .incrementUserConnection(acceptingUserId, requestingUserId, ceilIncrBy)
        .then((results) => res.status(200).send(results[0]))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_CONNECTIONS_ROUTES:ERROR' }));
};

// READ (PUBLIC)
// Resolves a magic invite-link token to the data the invite-landing page
// needs to pre-fill the signup form and show who invited the user. Public
// (pre-signup) but keyed on an unguessable UUID token, so exposure is
// limited to whoever holds the token (the invited contact themselves).
//
// Deliberately brand-agnostic on lookup: an invite minted in one brand still resolves
// when opened from another, and the response carries the invite's own brandVariation so
// the landing page can route the invitee to the correct app install.
const getInviteByToken: RequestHandler = async (req: any, res: any) => {
    const { token } = req.params;

    if (!token) {
        return handleHttpError({
            res,
            message: 'Missing invite token',
            statusCode: 400,
        });
    }

    return Store.invites.getInviteByToken(token)
        .then((invite) => {
            if (!invite) {
                return handleHttpError({
                    res,
                    message: 'Invite not found',
                    statusCode: 404,
                });
            }

            const inviterName = (invite.inviterFirstName || invite.inviterLastName)
                ? [invite.inviterFirstName, invite.inviterLastName].filter(Boolean).join(' ')
                : (invite.inviterUserName || '');

            return res.status(200).send({
                email: invite.email || null,
                phoneNumber: invite.phoneNumber || null,
                inviterName,
                isAccepted: invite.isAccepted,
                // Origin brand of the invite. Intentionally resolved cross-brand rather than
                // 404'd: the landing page uses this to deep-link the invitee into the app the
                // invite was actually sent from, instead of dead-ending whoever opened the link.
                brandVariation: invite.brandVariation,
            });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_CONNECTIONS_ROUTES:ERROR' }));
};

export {
    createUserConnection,
    createOrInviteUserConnections,
    findPeopleYouMayKnow,
    getInviteByToken,
    getTopRankedConnections,
    getUserConnection,
    searchUserConnections,
    updateUserConnection,
    updateUserConnectionType,
    incrementUserConnection,
    isSmsInviteDestinationAllowed,
};
