import { RequestHandler } from 'express';
import { PushNotifications } from 'therr-js-utilities/constants';
import { parseHeaders } from 'therr-js-utilities/http';
import { InternalConfigHeaders } from 'therr-js-utilities/internal-rest-request';
import logSpan from 'therr-js-utilities/log-or-update-span';
import handleHttpError from '../utilities/handleHttpError';
import { IRawSendResult, predictAndSendNotification } from '../api/firebaseAdmin';
// import translate from '../utilities/translator';

// CREATE/UPDATE
const predictAndSendPushNotification: RequestHandler = (req, res) => {
    const {
        authorization,
        brandVariation,
        userId,
        locale,
    } = parseHeaders(req.headers);

    const headers = {
        authorization,
        locale: (locale as string),
        userId: (userId as string),
    };

    const {
        fromUserName,
        fromUser,
        toUserDeviceToken,
        // The recipient, so a dead token can be cleared — `x-userid` is the sender.
        toUserId,
        thought,
        type,
        // The queue row this send came from, echoed back by the device on tap.
        notificationQueueId,

        // optional
        area,
        // Drops: { id, placeName }. Routes the tap and supplies the push body's place name.
        drop,
        achievementsCount,
        fromUserId,
        groupId,
        groupName,
        groupMembersList,
        likeCount,
        notificationsCount,
        postType,
        totalAreasActivated,
        viewCount,
        // HABITS streak / pact / partner payload fields
        streakCount,
        previousRecordDays,
        partnerName,
        pactId,
        pactName,
        habitId,
        habitName,
        // The habit goal a one-press check-in completes, plus the roll-up
        // shape. Set together by the habits digest: `habitCount > 1` means the
        // nudge covers several habits, which selects the plural copy and
        // suppresses the check-in action (there is no single goal to complete).
        habitGoalId,
        // Whether that one habit is a savings goal, and in what currency. Together
        // they turn the notification's check-in button into one that asks how much was
        // put away — see buildCheckinPressActions.
        isSavingsGoal,
        currencyCode,
        habitCount,
        habitNames,
        daysRemaining,
        // The length of the cycle a `pactEnded` notification is about. Absent
        // here until now, although users-service has always sent it: the copy
        // interpolates `{durationDays}` and `createMessage` coerces a missing
        // value to 0, so every pact-ended push read "0 days in" and the renew
        // action carried no cycle length.
        durationDays,
        freezesRemaining,
        freezeDaysUsed,
        // HABITS weekly cadence — where the user stands in their own week. `weekTarget` is what
        // selects the weekly body copy; absent or 7 keeps the unchanged daily wording.
        weekDone,
        weekTarget,
        daysLeft,
        // A check-in nudge for one habit whose streak has no freezes left and which can be
        // paused: adds the "Pause" button and the body that names it (users-service markPauseOffers).
        offerPause,
        // The join-by-link challenge a `challengeJoined` push opens. Routing only.
        joinToken,
        // HABITS lifecycle payload (docs/HABIT_LIFECYCLE_MESSAGING.md)
        dayCount,
        consistencyPercent,
        bestStreakCount,
        // Leaderboards
        rank,
        pointsBehind,
        hoursLeft,
        // HABITS weekly recap. `weekStartDate` is the only one the client acts
        // on; the rest are the copy's snapshot of the week.
        weekStartDate,
        recapHeadline,
        checkinCount,
        cycleNumber,
        perfectDays,
        year,
        // HABITS charity pledge — copy only.
        pledgeAmount,
        charityKey,
        // Which `pactDeclined` story to tell — copy only.
        pactDeclineReason,
        // Which `pactJoinApproved` story to tell (an open pact handed off by the digest) — copy only.
        pactJoinApprovedReason,
        challengeJoinedReason,
        // Pact chat — the first line of the message being announced. Copy only.
        messagePreview,
        isMention,
        // Which retention story a `dailyHabitReminder` tells (first-checkin, day-two, comeback, …).
        messageVariant,
    } = req.body;

    // Backstop for #3391. FCM rejects a message with no token ("Exactly one of topic, token
    // or condition is required"), and reporting that as a 502 made "the recipient has no
    // device" the most frequent push 5xx. It is the caller's mistake, not a delivery failure,
    // so it is answered as one before FCM is called. users-service already skips these
    // (sendEmailAndOrPushNotification, and the queue worker's 'no-device-token').
    if (typeof toUserDeviceToken !== 'string' || !toUserDeviceToken.trim()) {
        return res.status(400).send({
            errorCode: 'missing-device-token',
            errorMessage: 'toUserDeviceToken is required to send a push notification',
        });
    }

    return predictAndSendNotification(
        // TODO: This endpoint should accept a type
        type || PushNotifications.Types.newDirectMessage,
        {
            area,
            drop,
            groupId,
            fromUser: fromUser || {
                id: fromUserId,
                userName: fromUserName,
            },
            postType,
            thought,
        },
        {
            deviceToken: toUserDeviceToken,
            userId: headers.userId,
            toUserId: typeof toUserId === 'string' ? toUserId : undefined,
            notificationQueueId: typeof notificationQueueId === 'string' ? notificationQueueId : undefined,
            userLocale: headers.locale,
            fromUserName: fromUserName || fromUser?.userName,
            achievementsCount,
            likeCount,
            notificationsCount,
            totalAreasActivated,
            viewCount,
            groupName,
            groupMembersList,
            streakCount,
            previousRecordDays,
            partnerName,
            pactId,
            pactName,
            habitId,
            habitName,
            habitGoalId,
            isSavingsGoal,
            currencyCode,
            habitCount,
            habitNames,
            daysRemaining,
            durationDays,
            freezesRemaining,
            freezeDaysUsed,
            weekDone,
            weekTarget,
            daysLeft,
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
            cycleNumber,
            perfectDays,
            year,
            pledgeAmount,
            charityKey,
            pactDeclineReason,
            pactJoinApprovedReason,
            challengeJoinedReason,
            messagePreview,
            isMention,
            messageVariant: typeof messageVariant === 'string' ? messageVariant : undefined,
        },
        undefined,
        brandVariation,
        req.headers as unknown as InternalConfigHeaders,
    )
        .then((result) => {
            // The single-send route is what the users-service notification queue
            // worker calls, and it needs the truth: `predictAndSendNotification`
            // never rejects, so answering 201 unconditionally (as this did) made
            // every dropped push look delivered and the queue marked the row
            // 'sent'. Reporting the failure is what makes markFailed /
            // requeueFailed / MAX_ATTEMPTS reachable at all.
            //
            // Request-path callers are unaffected: they reach this route through
            // sendEmailAndOrPushNotification, whose default
            // `shouldThrowOnError: false` still swallows a non-2xx, so a dead
            // device token cannot fail someone's check-in.
            if (!result?.ok) {
                return res.status(502).send({
                    errorCode: result?.errorCode || 'unknown',
                    errorMessage: result?.errorMessage || 'Push notification was not sent',
                });
            }

            return res.status(201).send({ messageId: result.messageId });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PUSH_NOTIFICATIONS_ROUTES:ERROR' }));
};

const predictAndSendMultiPushNotification: RequestHandler = (req, res) => {
    const {
        brandVariation,
        userId,
        locale,
    } = parseHeaders(req.headers);

    const headers = {
        locale: (locale as string),
        userId: (userId as string),
    };

    const {
        area,
        users,
        type,
        fromUser,
        fromUserDetails,
        groupDetails,
        postType,
        thought,

        // optional
        achievementsCount,
        likeCount,
        notificationsCount,
        totalAreasActivated,
        viewCount,
        // HABITS streak / pact / partner payload fields
        streakCount,
        previousRecordDays,
        partnerName,
        pactId,
        pactName,
        habitId,
        habitName,
        habitGoalId,
        // Whether that one habit is a savings goal, and in what currency. Together
        // they turn the notification's check-in button into one that asks how much was
        // put away — see buildCheckinPressActions.
        isSavingsGoal,
        currencyCode,
        habitCount,
        habitNames,
        daysRemaining,
        // The length of the cycle a `pactEnded` notification is about. Absent
        // here until now, although users-service has always sent it: the copy
        // interpolates `{durationDays}` and `createMessage` coerces a missing
        // value to 0, so every pact-ended push read "0 days in" and the renew
        // action carried no cycle length.
        durationDays,
        freezesRemaining,
        freezeDaysUsed,
        // HABITS weekly cadence — where the user stands in their own week. `weekTarget` is what
        // selects the weekly body copy; absent or 7 keeps the unchanged daily wording.
        weekDone,
        weekTarget,
        daysLeft,
        // A check-in nudge for one habit whose streak has no freezes left and which can be
        // paused: adds the "Pause" button and the body that names it (users-service markPauseOffers).
        offerPause,
        // The join-by-link challenge a `challengeJoined` push opens. Routing only.
        joinToken,
        // HABITS lifecycle payload (docs/HABIT_LIFECYCLE_MESSAGING.md)
        dayCount,
        consistencyPercent,
        bestStreakCount,
        // Leaderboards
        rank,
        pointsBehind,
        hoursLeft,
        // HABITS weekly recap. `weekStartDate` is the only one the client acts
        // on; the rest are the copy's snapshot of the week.
        weekStartDate,
        recapHeadline,
        checkinCount,
        cycleNumber,
        perfectDays,
        year,
        // HABITS charity pledge — copy only.
        pledgeAmount,
        charityKey,
        // Which `pactDeclined` story to tell — copy only.
        pactDeclineReason,
        // Which `pactJoinApproved` story to tell (an open pact handed off by the digest) — copy only.
        pactJoinApprovedReason,
        challengeJoinedReason,
        // Pact chat — the first line of the message being announced. Copy only.
        messagePreview,
        isMention,
        // Which retention story a `dailyHabitReminder` tells (first-checkin, day-two, comeback, …).
        messageVariant,
    } = req.body;

    const recipients: any[] = (users || []).filter((user: any) => !user.shouldMuteNotifs);
    const promises = recipients.map((user: any) => predictAndSendNotification(
        // TODO: This endpoint should accept a type
        type || PushNotifications.Types.newGroupMessage,
        {
            area,
            groupId: groupDetails?.id,
            fromUserDetails,
            groupDetails,
            fromUser: fromUser || {
                id: fromUserDetails?.id,
                userName: fromUserDetails?.userName,
            },
            postType,
            thought,
        },
        {
            deviceToken: user.deviceMobileFirebaseToken,
            // Identify the recipient, not the request initiator, so invalid-
            // token cleanup and error logging target the right user.
            userId: user.id || headers.userId,
            userLocale: user.settingsLocale || headers.locale,
            fromUserName: fromUserDetails?.userName,
            groupName: groupDetails?.name,
            achievementsCount,
            likeCount,
            notificationsCount,
            totalAreasActivated,
            viewCount,
            streakCount,
            previousRecordDays,
            partnerName,
            pactId,
            pactName,
            habitId,
            habitName,
            habitGoalId,
            isSavingsGoal,
            currencyCode,
            habitCount,
            habitNames,
            daysRemaining,
            durationDays,
            freezesRemaining,
            freezeDaysUsed,
            weekDone,
            weekTarget,
            daysLeft,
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
            cycleNumber,
            perfectDays,
            year,
            pledgeAmount,
            charityKey,
            pactDeclineReason,
            pactJoinApprovedReason,
            challengeJoinedReason,
            messagePreview,
            isMention,
            messageVariant: typeof messageVariant === 'string' ? messageVariant : undefined,
        },
        undefined,
        brandVariation,
        req.headers as unknown as InternalConfigHeaders,
    ));

    // allSettled (not all) so one bad token doesn't mask the rest. predictAnd-
    // SendNotification already swallows send errors internally, so these will
    // usually all fulfill — the fallback is belt-and-suspenders.
    return Promise.allSettled(promises)
        .then((results) => {
            const rejected = results.filter((r) => r.status === 'rejected');
            if (rejected.length) {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Multi push notification: unexpected rejection(s) escaped predictAndSendNotification'],
                    traceArgs: {
                        'pushNotification.recipientCount': recipients.length,
                        'pushNotification.rejectedCount': rejected.length,
                    },
                });
            }
            // `sent` counts messages FCM accepted, not promises that settled.
            // predictAndSendNotification now reports its outcome, so a dropped
            // push no longer inflates this number — a fan-out where every token
            // was stale used to report `sent: <recipientCount>`.
            const delivered = results.filter(
                (r) => r.status === 'fulfilled' && (r as PromiseFulfilledResult<IRawSendResult>).value?.ok,
            );

            return res.status(201).send({
                sent: delivered.length,
                failed: results.length - delivered.length - rejected.length,
                rejected: rejected.length,
            });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PUSH_NOTIFICATIONS_ROUTES:ERROR' }));
};

// eslint-disable-next-line max-len
// Example: curl -H "x-userid: 123" "http://localhost:7775/v1/notifications/test?toUserDeviceToken=eGEh3WckRjy_aqM784gNM3:APA91bE2b-eXIOq3Wj-moMhjiwv3Ap-b2N8u7vhXiAsWNKRpkTROogV9Cge-r2CNb7wckP8AkQ4PKtD_Gr3FIuwtbtbdsLF5Bpem1gPNateVCH0wgGbc5I1kx-OUegM4TOp3WY5cbnoY&type=nudge-space-engagement"
// eslint-disable-next-line max-len
// Example: curl -H "x-userid: 123" "http://localhost:7775/v1/notifications/test?toUserDeviceToken=eGEh3WckRjy_aqM784gNM3:APA91bE2b-eXIOq3Wj-moMhjiwv3Ap-b2N8u7vhXiAsWNKRpkTROogV9Cge-r2CNb7wckP8AkQ4PKtD_Gr3FIuwtbtbdsLF5Bpem1gPNateVCH0wgGbc5I1kx-OUegM4TOp3WY5cbnoY&type=new-group-message"
// eslint-disable-next-line max-len
// Example: curl -H "x-userid: 123" "http://localhost:7775/v1/notifications/test?toUserDeviceToken=eGEh3WckRjy_aqM784gNM3:APA91bE2b-eXIOq3Wj-moMhjiwv3Ap-b2N8u7vhXiAsWNKRpkTROogV9Cge-r2CNb7wckP8AkQ4PKtD_Gr3FIuwtbtbdsLF5Bpem1gPNateVCH0wgGbc5I1kx-OUegM4TOp3WY5cbnoY&type=new-direct-message"
// eslint-disable-next-line max-len
// Example: curl -H "x-userid: 123" "http://localhost:7775/v1/notifications/test?toUserDeviceToken=e6HW-ZgHi-p6jgOUJyk-oc:APA91bGIlp4qZYEKXnDyAi1nvbiqIeTs7RAAgj6QzWVZV7vqtZnCzfnfAVmkB3nK_49DmeOEn70s5xm_kIcEyLJ_NntfcQvlTafof7dZo9gZwhBvCmrCXGr6jw_gvpHaxtS2VAYB0FUG&type=nudge-space-engagement"
const testPushNotification: RequestHandler = (req, res) => {
    const {
        authorization,
        brandVariation,
        userId,
        locale,
    } = parseHeaders(req.headers);

    const headers = {
        authorization,
        locale: (locale as string),
        userId: (userId as string),
    };

    const {
        fromUserName,
        toUserDeviceToken,
        type,
    } = req.query;

    let notificationData: any = {
        fromUser: {
            id: 'b5e97b45-3d2e-41c2-a28a-5c47aa36eb32',
            userName: fromUserName?.toString() || 'rilimain',
        },
    };
    const notificationConfig: any = {
        deviceToken: toUserDeviceToken,
        userId: headers.userId,
        userLocale: headers.locale,
        fromUserName: fromUserName?.toString() || 'rilimain',
    };

    if (type === PushNotifications.Types.nudgeSpaceEngagement) {
        notificationData = {
            area: {
                id: 'e512af11-0a70-406a-bb81-794d328dbadb',
            },
        };
    }

    if (type === PushNotifications.Types.newDirectMessage
        || type === PushNotifications.Types.newConnectionRequest
    ) {
        notificationData = {
            fromUser: {
                id: 'b5e97b45-3d2e-41c2-a28a-5c47aa36eb32',
                userName: 'rilimain',
            },
        };
    }

    if (type === PushNotifications.Types.newGroupMessage) {
        notificationData = {
            groupId: '2a220814-2915-46b7-b870-ceb96c388b8f',
            groupName: 'Test Group',
        };
        notificationConfig.groupName = 'Test Group';
    }

    return predictAndSendNotification(
        type as any || PushNotifications.Types.newLikeReceived,
        notificationData,
        notificationConfig,
        undefined,
        brandVariation,
        req.headers as unknown as InternalConfigHeaders,
    ).then(() => res.status(201).send(`Sent ${type} notification!`))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PUSH_NOTIFICATIONS_ROUTES:ERROR' }));
};

export {
    predictAndSendPushNotification,
    predictAndSendMultiPushNotification,
    testPushNotification,
};
