import { internalRestRequest, InternalConfigHeaders } from 'therr-js-utilities/internal-rest-request';
import { PushNotifications } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { isTestAccount } from 'therr-js-utilities/http';
import sendPendingInviteEmail from '../api/email/for-social/retention/sendPendingInviteEmail';
import sendNewGroupMembersEmail from '../api/email/for-social/sendNewGroupMembersEmail';
import sendNewGroupInviteEmail from '../api/email/for-social/sendNewGroupInviteEmail';
import * as globalConfig from '../../../../global-config';
import Store from '../store';
import { IFindUserArgs } from '../store/UsersStore';
import translate from './translator';

// Brand-scoped push routing (Phase 2 of the multi-app data isolation rollout, now complete).
//
// A device token identifies one *app install*, not a user and not a Firebase project. Therr
// and Friends with Habits ship from a single Firebase project, so FCM accepts either app's
// token from either brand's service account — which means a mis-addressed push does not
// error, it silently renders in the wrong app. That is what makes this the one lookup that
// has to be exactly right: `main.userDeviceTokens` keyed on (userId, brandVariation) is the
// only thing standing between a Habits streak reminder and the user's Therr install.
//
// This used to fall back to the legacy `users.deviceMobileFirebaseToken` column when the
// brand had no row. That column is shared across every branded app on the device and is
// overwritten by whichever registered last, so the fallback did precisely the thing this
// function exists to prevent: a Habits send for a user with no `habits` row resolved their
// *Therr* install and delivered there, under Therr's name. It was invisible — the caller
// had a valid-looking token, nothing logged, and FCM reported success.
//
// The fallback is gone. `20260904000001_main.userDeviceTokens.backfill.js` migrated the
// population it legitimately served (single-brand accounts that had never re-registered)
// into real rows, and TherrMobile now writes the brand-scoped row once per app session
// unconditionally. What is left is the ambiguous multi-brand case, where the right answer
// is no token at all: the send is skipped as 'no-device-token', which is visible and
// self-healing on the user's next app open, rather than delivered to the wrong product.
//
// `shouldThrowOnError` (opt-in, the notification queue worker only): a failed read rejects
// instead of resolving null. The worker treats null as final ('no-device-token', never
// retried), so a read outage would otherwise drop the push for good and count the
// recipient as someone who never enabled push (#3403). Request-path callers keep the
// null default — a database blip must not fail a user's request. On error this never
// falls back to another token; that is how pushes once reached the wrong app.
//
// Exported for unit testing.
export const resolveDeviceTokenForBrand = async (
    brand: string,
    toUserId: string,
    options: { shouldThrowOnError?: boolean } = {},
): Promise<string | null> => {
    if (!brand || !toUserId) {
        // Always a caller bug — every producer either pins a brand or reads one off the
        // request. Logged at error level because it is now a dropped notification rather
        // than a silently mis-routed one, and a dropped one is what someone will come
        // looking for.
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Push send with no brandVariation or userId — cannot resolve a device token, notification dropped'],
            traceArgs: {
                'user.id': toUserId,
                'pushNotification.brandVariation': String(brand ?? ''),
                source: 'users-service',
            },
        });
        return null;
    }
    try {
        const rows = await Store.userDeviceTokens.getTokensForUser(brand, toUserId);
        return rows[0]?.token || null;
    } catch (err: any) {
        // By default this resolves null, the same as "this user has no device", so this
        // log is the only thing telling a read-pool outage apart from users who never
        // enabled push. Callers that must tell them apart pass shouldThrowOnError.
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Failed to read userDeviceTokens — treating as no device token'],
            traceArgs: {
                'error.message': err?.message,
                'user.id': toUserId,
                'pushNotification.brandVariation': String(brand),
                source: 'users-service',
            },
        });
        if (options.shouldThrowOnError) {
            throw err;
        }
        return null;
    }
};

// Batch variant of resolveDeviceTokenForBrand for fan-out endpoints (group-message notify, etc.).
// Returns a new array with deviceMobileFirebaseToken replaced by the brand-scoped token, or null
// where this brand has no registration. Same no-fallback contract as the single-user resolver —
// see the note above for why an un-addressable recipient must resolve to null rather than to the
// shared legacy column. Callers fan out to a push service that cannot send without a token, so
// they are expected to drop the null entries rather than pass them on.
export const resolveDeviceTokensForBrand = async <U extends { id: string; deviceMobileFirebaseToken?: string | null }>(
    brand: string,
    users: U[],
): Promise<U[]> => {
    if (users.length === 0) return users;
    if (!brand) {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Push fan-out with no brandVariation — cannot resolve device tokens, batch dropped'],
            traceArgs: {
                'pushNotification.recipientCount': users.length,
                source: 'users-service',
            },
        });
        return users.map((u) => ({ ...u, deviceMobileFirebaseToken: null }));
    }
    const ids = users.map((u) => u.id).filter(Boolean);
    if (!ids.length) return users;
    let rows: { userId: string; token: string }[] = [];
    try {
        rows = await Store.userDeviceTokens.getTokensForUsers(brand, ids);
    } catch (err: any) {
        // A read failure drops the batch rather than falling back. Delivering a group
        // message to everyone's wrong app is worse than delivering it to no one, and the
        // sender is not waiting on the push.
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Failed to read userDeviceTokens for fan-out — treating as no device tokens'],
            traceArgs: {
                'error.message': err?.message,
                'pushNotification.brandVariation': String(brand),
                'pushNotification.recipientCount': users.length,
                source: 'users-service',
            },
        });
    }
    const tokenByUserId = new Map<string, string>();
    rows.forEach((row) => {
        if (!tokenByUserId.has(row.userId)) tokenByUserId.set(row.userId, row.token);
    });
    return users.map((u) => ({
        ...u,
        deviceMobileFirebaseToken: tokenByUserId.get(u.id) || null,
    }));
};

export interface ISendPushNotification extends PushNotifications.INotificationData {
    authorization: any;
    fromUserNames?: string[];
    locale: any;
    toUserId: any;
    type: PushNotifications.Types;
    retentionEmailType?: PushNotifications.Types;
    whiteLabelOrigin: string;
    brandVariation: string;
    // HABITS payload fields. Forwarded as-is to push-notifications-service so
    // streak / pact / partner copy can render rich, name-anchored content.
    streakCount?: number;
    previousRecordDays?: number;
    partnerName?: string;
    pactId?: string;
    pactName?: string;
    habitId?: string;
    habitName?: string;
    // The habit goal a one-press "Check In" action would complete. Distinct
    // from `habitName` (copy) and `habitId`: this is the id the device POSTs to
    // /habits/checkins straight from the notification, so it must only be set
    // when the notification unambiguously names one habit.
    habitGoalId?: string;
    // Set by the digest's per-user roll-up. `habitCount > 1` means one
    // notification stands in for several habits, which selects the plural copy
    // and suppresses the check-in action.
    habitCount?: number;
    habitNames?: string[];
    daysRemaining?: number;
    // The length of the cycle a `pactEnded` notification is about. This list is
    // an allow-list, not a passthrough — a field the producer sets but that is
    // missing here is dropped silently, and the copy renders a zero.
    durationDays?: number;
    // Streak freezes ("build in the miss"). `freezesRemaining` is what is left
    // *after* the spend, so the copy can promise a net that is still there.
    freezesRemaining?: number;
    /**
     * The check-in nudge's single-habit extras, set by the digest roll-up (checkinNudgeRollup):
     * where the habit stands in its week (selects the weekly body), whether it is a savings goal
     * and in what currency (selects the "Log Amount" button), and whether to offer "Pause" (a
     * streak with no freezes left on a pausable habit). They ride the queue row's payload, and
     * until they were listed here and below they were dropped before the push service saw them.
     */
    weekDone?: number;
    weekTarget?: number;
    daysLeft?: number;
    isSavingsGoal?: boolean;
    currencyCode?: string;
    offerPause?: boolean;
    /** The join-by-link challenge a `challengeJoined` push is about. The client opens it on tap. */
    joinToken?: string;
    freezeDaysUsed?: number;
    // HABITS lifecycle payload (docs/HABIT_LIFECYCLE_MESSAGING.md). Age of the
    // habit in days, trailing-window consistency as a whole percent, and the
    // user's best-ever streak — the comeback copy leans on that last one to
    // reference a past success rather than a present failure.
    dayCount?: number;
    consistencyPercent?: number;
    bestStreakCount?: number;
    // Leaderboards: the user's new weekly rank, for rank-milestone copy
    rank?: number;
    // Leaderboards: XP short of the weekly podium and hours left before the reset
    pointsBehind?: number;
    hoursLeft?: number;
    // HABITS weekly recap. `weekStartDate` is the Monday of the week being
    // recapped and is the only one of these the client acts on — the screen
    // opens that exact week rather than whatever week it is when the user taps.
    // The rest are a snapshot for the copy; the screen re-reads everything.
    weekStartDate?: string;
    // Which story the recap tells, decided once in
    // users-service/utilities/weeklyRecap.ts so the push body and the screen's
    // header cannot disagree. Selects the body key; see selectWeeklyRecapBodyKey.
    recapHeadline?: string;
    checkinCount?: number;
    perfectDays?: number;
    // pactAutoContinued (#3271): which renewal cycle just started. Selects the title's "Cycle N".
    cycleNumber?: number;
    // HABITS seasonal push (#3296): the year the user is invited to pick a habit for.
    year?: number;
    // HABITS charity pledge (WORK_IN_PROGRESS § 2.8). Copy only: the push names the member's
    // own promise. `charityKey` is one of PLEDGE_CHARITIES; the push service resolves its name.
    pledgeAmount?: number;
    charityKey?: string;
    // `pactDeclined` copy selector: 'memberLeft' when an active group member left a pact that
    // carries on without them, 'groupEnded' when the creator ended it for everyone. Copy only — see push-notifications-service/api/pactDeclinedCopy.ts.
    pactDeclineReason?: 'memberLeft' | 'groupEnded';
    // `pactJoinApproved` copy selector: set when the habits digest let the recipient into an open pact
    // whose creator went quiet — 'handoffHost' for whoever now hosts it, 'handoff' for the requesters
    // let in, 'handoffFormerCreator' for the creator it moved on from, 'handoffPartner' for partners
    // already in it (handlers/helpers/openPactHandoff.ts); 'buddyMatched' for someone waiting for a pact buddy
    // who has just been paired (handlers/pactBuddies.ts); 'hostLeft' for whoever a pact passed to because
    // its host left, 'partnerLeft' when nobody else is in it, 'hostPassed' when its host chose them and
    // stayed (handlers/helpers/handoverNotifications.ts).
    // Absent for an ordinary approval. Copy only.
    pactJoinApprovedReason?: 'handoff' | 'handoffHost' | 'handoffFormerCreator' | 'handoffPartner' | 'buddyMatched'
        | 'awaitingCapacity' | 'awaitingCapacityStartLimit' | 'hostLeft' | 'hostPassed' | 'partnerLeft';
    // `challengeJoined` copy selector: 'handoffHost' when the challenge passed to the recipient because
    // its host left. Absent when somebody joined. Copy only.
    challengeJoinedReason?: 'handoffHost';
    // Pact chat: the first line of the message a `pactMessage` push announces (capped by the
    // producer, handlers/pactChat.ts). Copy only.
    messagePreview?: string;
    // Pact chat: the message tags the recipient. Selects the copy that says so.
    isMention?: boolean;
    // HABITS retention copy selector on a `dailyHabitReminder` — 'first-checkin', 'day-two',
    // 'comeback', 'comeback-no-bonus' or 'fresh-start' (users-service utilities/retentionLadder.ts).
    // Also reaches the device, so a tap can be attributed to the variant in analytics.
    messageVariant?: string;
    // Set only by the notification queue worker: the row this push is sent from. It reaches
    // the device in the FCM data map and comes back on tap (POST /users/notifications/push-opens),
    // which is what attributes an open to a send. Inline callers leave it unset.
    notificationQueueId?: string;
}

interface ISendPushNotificationAndOrEmailConfig {
    shouldSendPushNotification?: boolean;
    shouldSendEmail?: boolean;
    /**
     * Re-throw after logging instead of resolving.
     *
     * Defaults to false, which is right for every inline caller: they run inside
     * a user-facing request that must succeed whether or not a notification got
     * out, so a dead device token can never fail someone's check-in.
     *
     * The notification queue worker is the exception. It records a per-row
     * outcome and retries, and a swallowed error there means every row is marked
     * 'sent' regardless — which would make `markFailed`, `requeueFailed` and
     * `MAX_ATTEMPTS` unreachable for real send failures and quietly reduce the
     * queue's retry story to "crash recovery only".
     */
    shouldThrowOnError?: boolean;
}

/**
 * The pact messages sent the moment somebody else acts. A deactivated account gets none of them
 * (#3850), as it gets no reminder and no queued push (`notificationQueueWorker`, 'account-deactivated').
 * A new pact message sent inline belongs here too.
 *
 * Therr's social messages share this sender and are left out: what a deactivated account hears from
 * those is not decided. So are `streakMilestone` and `streakFreezeUsed`, which answer the
 * recipient's own check-in.
 */
const TYPES_WITHHELD_FROM_DEACTIVATED: ReadonlySet<PushNotifications.Types> = new Set([
    PushNotifications.Types.pactInvitation,
    PushNotifications.Types.pactNudge,
    PushNotifications.Types.pactAccepted,
    PushNotifications.Types.pactDeclined,
    PushNotifications.Types.pactJoinRequested,
    PushNotifications.Types.pactJoinApproved,
]);

const sendUnguarded = (
    findUser: (args: IFindUserArgs, returning: any[]) => Promise<{
        deviceMobileFirebaseToken: string;
        email: string;
        isUnclaimed: boolean;
        settingsEmailInvites: boolean;
        settingsIsAccountSoftDeleted?: boolean | null;
    }[]>,
    headers: InternalConfigHeaders,
    {
        area,
        authorization,
        drop,
        groupName,
        groupId,
        fromUser,
        fromUserNames,
        locale,
        postType,
        toUserId,
        thought,
        type,
        retentionEmailType,
        whiteLabelOrigin,
        brandVariation,
        streakCount,
        previousRecordDays,
        partnerName,
        pactId,
        pactName,
        habitId,
        habitName,
        habitGoalId,
        habitCount,
        habitNames,
        daysRemaining,
        durationDays,
        freezesRemaining,
        freezeDaysUsed,
        weekDone,
        weekTarget,
        daysLeft,
        isSavingsGoal,
        currencyCode,
        offerPause,
        joinToken,
        dayCount,
        consistencyPercent,
        bestStreakCount,
        rank,
        pointsBehind,
        hoursLeft,
        weekStartDate,
        recapHeadline,
        checkinCount,
        perfectDays,
        cycleNumber,
        year,
        pledgeAmount,
        charityKey,
        pactDeclineReason,
        pactJoinApprovedReason,
        challengeJoinedReason,
        messagePreview,
        isMention,
        messageVariant,
        notificationQueueId,
    }: ISendPushNotification,
    config: ISendPushNotificationAndOrEmailConfig = {
        shouldSendPushNotification: true,
        shouldSendEmail: true,
    },
): Promise<any> => findUser(
    { id: toUserId },
    ['deviceMobileFirebaseToken', 'email', 'isUnclaimed', 'settingsEmailInvites', 'settingsLocale', 'settingsIsAccountSoftDeleted'],
)
    .then(async (userResults) => {
        const destinationUser = userResults?.[0];
        if (!destinationUser || destinationUser.isUnclaimed) {
            // Don't send notification/email
            return Promise.resolve({});
        }
        if (destinationUser.settingsIsAccountSoftDeleted && TYPES_WITHHELD_FROM_DEACTIVATED.has(type)) {
            logSpan({
                level: 'info',
                messageOrigin: 'API_SERVER',
                messages: ['Pact message skipped: recipient has deactivated their account'],
                traceArgs: {
                    'pushNotification.skipReason': 'account-deactivated',
                    'pushNotification.type': type,
                    'pushNotification.brandVariation': brandVariation,
                    'user.id': toUserId,
                    source: 'users-service',
                },
            });
            return Promise.resolve({});
        }
        const resolvedDeviceToken = await resolveDeviceTokenForBrand(brandVariation, toUserId);

        const emailLocale = (destinationUser as any).settingsLocale || locale || 'en-us';
        let sendEmail: () => Promise<any> = () => Promise.resolve();

        // Only send email if configured
        if (config.shouldSendEmail) {
            if (retentionEmailType === PushNotifications.Types.newConnectionRequest) {
                if (fromUser?.userName) {
                    sendEmail = () => sendPendingInviteEmail({
                        subject: translate(emailLocale, 'emails.sendEmailAndOrPush.connectionRequestSubject', { userName: fromUser.userName }),
                        locale: emailLocale,
                        toAddresses: [destinationUser.email],
                        agencyDomainName: whiteLabelOrigin,
                        brandVariation,
                        recipientIdentifiers: {
                            id: toUserId,
                            accountEmail: destinationUser.email,
                            settingsEmailInvites: destinationUser.settingsEmailInvites,
                        },
                    }, {
                        fromName: fromUser.userName,
                    });
                } else {
                    logSpan({
                        level: 'warn',
                        messageOrigin: 'API_SERVER',
                        messages: ['"fromUser.userName" is not defined. Skipping email.'],
                        traceArgs: {
                            issue: 'error with sendPendingInviteEmail',
                        },
                    });
                }
            } else if (retentionEmailType === PushNotifications.Types.newGroupMembers
                    && groupName && groupId) {
                sendEmail = () => sendNewGroupMembersEmail({
                    subject: translate(emailLocale, 'emails.sendEmailAndOrPush.newGroupMembersSubject'),
                    locale: emailLocale,
                    toAddresses: [destinationUser.email],
                    agencyDomainName: whiteLabelOrigin,
                    brandVariation,
                    recipientIdentifiers: {
                        id: toUserId,
                        accountEmail: destinationUser.email,
                        settingsEmailInvites: destinationUser.settingsEmailInvites,
                    },
                }, {
                    groupId,
                    groupName,
                    membersList: fromUserNames,
                });
            } else if (retentionEmailType === PushNotifications.Types.newGroupInvite
                    && groupName && groupId) {
                sendEmail = () => sendNewGroupInviteEmail({
                    subject: translate(emailLocale, 'emails.sendEmailAndOrPush.newGroupInviteSubject', { userName: fromUser?.userName || 'A user', groupName }),
                    locale: emailLocale,
                    toAddresses: [destinationUser.email],
                    agencyDomainName: whiteLabelOrigin,
                    brandVariation,
                    recipientIdentifiers: {
                        id: toUserId,
                        accountEmail: destinationUser.email,
                        settingsEmailInvites: destinationUser.settingsEmailInvites,
                    },
                }, {
                    groupId,
                    groupName,
                    fromUserName: fromUser?.userName || 'A user',
                });
            }
        }

        sendEmail().catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Error sending retention email', err?.message],
                traceArgs: {
                    issue: 'error with sendEmailAndOrPushNotification email',
                },
            });
        });

        // No registration for this brand means there is nothing to address. Sending anyway is
        // what made "Exactly one of topic, token or condition is required" the most frequent
        // push-service 5xx (#3391): FCM rejects a tokenless message, the push service answers
        // 502, and the noise buries real delivery failures. The email above still goes out.
        // The notification queue worker makes the same call before it gets here
        // (markSkipped 'no-device-token'); this covers the request-path callers.
        if (config.shouldSendPushNotification && !resolvedDeviceToken) {
            logSpan({
                level: 'info',
                messageOrigin: 'API_SERVER',
                messages: ['Push skipped: recipient has no device token for this brand'],
                traceArgs: {
                    'pushNotification.skipReason': 'no-device-token',
                    'pushNotification.type': type,
                    'pushNotification.brandVariation': brandVariation,
                    'user.id': toUserId,
                    source: 'users-service',
                },
            });

            // The queue worker has already found a token for this row, so reaching here means the
            // second lookup failed (a read error also resolves to null) or the token was just
            // removed. Resolving would mark an unsent row 'sent'; throwing lets the next attempt decide.
            if (config.shouldThrowOnError) {
                throw new Error('no-device-token: push was not sent');
            }
        }

        const pushNotificationPromise: Promise<any> = config.shouldSendPushNotification && resolvedDeviceToken
            ? internalRestRequest({
                headers,
            }, {
                method: 'post',
                url: `${globalConfig[process.env.NODE_ENV].basePushNotificationsServiceRoute}/notifications/send`,
                headers: {
                    authorization,
                    'x-localecode': locale,
                    'x-userid': fromUser?.id || '',
                    'x-therr-origin-host': whiteLabelOrigin,
                },
                data: {
                    area,
                    drop,
                    fromUserName: fromUser?.userName,
                    fromUserId: fromUser?.id,
                    groupId,
                    groupName,
                    groupMembersList: fromUserNames,
                    postType,
                    toUserDeviceToken: resolvedDeviceToken,
                    // The token's owner. `x-userid` above is the sender (empty for system
                    // pushes), so without this the push service cannot clear a dead token.
                    toUserId,
                    type,
                    thought,
                    streakCount,
                    previousRecordDays,
                    partnerName,
                    pactId,
                    pactName,
                    habitId,
                    habitName,
                    habitGoalId,
                    habitCount,
                    habitNames,
                    daysRemaining,
                    durationDays,
                    freezesRemaining,
                    freezeDaysUsed,
                    weekDone,
                    weekTarget,
                    daysLeft,
                    isSavingsGoal,
                    currencyCode,
                    offerPause,
                    joinToken,
                    dayCount,
                    consistencyPercent,
                    bestStreakCount,
                    rank,
                    pointsBehind,
                    hoursLeft,
                    weekStartDate,
                    recapHeadline,
                    checkinCount,
                    perfectDays,
                    cycleNumber,
                    year,
                    pledgeAmount,
                    charityKey,
                    pactDeclineReason,
                    pactJoinApprovedReason,
                    challengeJoinedReason,
                    messagePreview,
                    isMention,
                    messageVariant,
                    notificationQueueId,
                    // achievementsCount,
                    // likeCount,
                    // notificationsCount,
                    // totalAreasActivated,
                    // viewCount,
                },
            })
            : Promise.resolve();

        return pushNotificationPromise;
    }).catch((error) => {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: [error?.message],
            traceArgs: {
                issue: 'error with sendEmailAndOrPushNotification',
            },
        });

        // Opt-in only. See shouldThrowOnError above: swallowing is the correct
        // default for request-path callers and the wrong one for the queue.
        if (config.shouldThrowOnError) {
            throw error;
        }
    });

type SendArgs = Parameters<typeof sendUnguarded>;

/**
 * A store-review / QA account must never cause a push or email to a real user (#3073). Every
 * pact invite, nudge, join-request, check-in and connection-request notification comes through
 * here, so one guard covers them all; `notifyUserOfUpdate` keeps its own check because it also
 * stops the in-app notification row. The recipient lookup runs only when the actor is a test
 * account, so ordinary traffic pays nothing. Test accounts still reach each other, so a
 * two-device review of a flow works end to end. Background jobs send with synthetic headers
 * that carry no access levels, so they are unaffected.
 */
const sendEmailAndOrPushNotification = (...args: SendArgs): Promise<any> => {
    const [, headers, { toUserId }, config] = args;

    if (isTestAccount(headers) && toUserId && toUserId !== headers?.['x-userid']) {
        return Store.users.getUserById(toUserId, ['accessLevels'])
            .then(([recipient]: any[]) => (isTestAccount(recipient?.accessLevels)
                ? sendUnguarded(...args)
                : {}))
            .catch((error) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [error?.message],
                    traceArgs: {
                        issue: 'error checking a test account\'s notification recipient',
                    },
                });
                if (config?.shouldThrowOnError) {
                    throw error;
                }
            });
    }

    return sendUnguarded(...args);
};

export default sendEmailAndOrPushNotification;
