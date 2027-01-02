import { randomUUID } from 'crypto';
import { RequestHandler } from 'express';
import {
    ErrorCodes,
    getPledgeInputError,
    IHabitPledge,
    MetricNames,
    Notifications,
    PushNotifications,
} from 'therr-js-utilities/constants';
import { isTestAccount, parseHeaders } from 'therr-js-utilities/http';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../store';
import type { ICreatePactParams } from '../store/PactsStore';
import handleHttpError from '../utilities/handleHttpError';
import translate from '../utilities/translator';
import sendEmailAndOrPushNotification from '../utilities/sendEmailAndOrPushNotification';
import { buildPactClaimUrl, dispatchPactInvitation } from '../utilities/dispatchPactInvitation';
import {
    INudgeOutcome,
    classifyDispatchResult,
    flattenNudgeOutcomes,
    getCooldownOutcome,
} from '../utilities/pactNudgeOutcome';
import recordFunnelMetric from '../utilities/recordFunnelMetric';
import { resolveUserDisplayName } from '../utilities/notificationNames';
import { checkHabitCapacityForGoal } from './helpers/habitCapacity';
import { activatePactMembership, ensureActiveHabitTracking } from './helpers/pactMembership';
import { claimLinkSeat, getLinkSeatExpiry } from './helpers/pactLinkSeats';
import { withCheersSentToday } from './helpers/pactCheers';
import { attachMemberStatsToPact, attachPactMemberStats } from './helpers/pactMemberStats';
import { toPledgeMiss, withPledgeOutcomes } from './helpers/pledgeMisses';
import { attachUnreadMessageCounts } from './pactChat';
import { withAmountProgress, withSavingsProgress } from './helpers/savings';
import resolveWeekBounds from './helpers/weekBounds';
import { announceOpenedPact } from './helpers/openPactAnnouncement';
import { notifyPactHandedOver } from './helpers/handoverNotifications';
import { ensureCompletedUserConnection } from './helpers/inviteAcceptance';
import { awardLeaderboardPoints } from './helpers/leaderboards';
import { LeaderboardXpValues } from '../utilities/leaderboardHelpers';
import {
    validatePactParams,
    isActivePactParticipant,
    isUserInPact,
    isCreator,
    isPactRenewable,
    selectRenewalInvitees,
    shouldExpirePact,
} from '../utilities/pactHelpers';
import { isPactRunning, MAX_OPEN_PACT_MEMBERS } from '../utilities/openPacts';
import { isDateString } from '../utilities/dailyStreak';
import { canContinueSolo, canRemoveMember } from '../utilities/pactStreak';
import {
    awardPactPioneerCreatedAchievement,
    awardPactPioneerInvitesAchievement,
    awardAccountabilitySelfAchievement,
    awardAccountabilityWingAchievement,
    awardSocialiteInviteAchievement,
    awardTreasurePactCompletionAchievement,
    awardResilienceWithinPactAchievement,
} from './helpers/awardHabitAchievements';

const MAX_BULK_INVITEES = 5;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const dedupeUserIds = (ids: string[]): string[] => Array.from(new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0)));

/**
 * Writes the invitee's in-app notification row. The push alone never reached the notification
 * list, so an invitee already signed in to the app had nothing in it to act on. Written whatever
 * channel `dispatchPactInvitation` picks: a row in this brand's list is what a partner who is
 * not yet on Habits finds after they install and sign in. Fire and forget — the pact and its
 * pending member row already exist, and a failed notification must not fail the request.
 * The insert is deferred into the promise because `scopedInsert` throws synchronously on a
 * missing or unknown brand, which `.catch` alone would not see.
 */
const createPactInvitationNotification = (brandVariation: string, {
    toUserId,
    pactId,
    fromUserId,
    fromUserName,
    habitName,
}: {
    toUserId: string;
    pactId: string;
    fromUserId: string;
    fromUserName: string;
    habitName: string;
}) => Promise.resolve().then(() => Store.notifications.createNotification(brandVariation, {
    userId: toUserId,
    type: Notifications.Types.PACT_INVITATION,
    associationId: pactId,
    isUnread: true,
    messageLocaleKey: Notifications.MessageKeys.PACT_INVITATION,
    messageParams: {
        pactId,
        userId: fromUserId,
        fromUserName,
        habitName,
    },
})).catch((err) => {
    logSpan({
        level: 'error',
        messageOrigin: 'API_SERVER',
        messages: ['Error creating pact invitation notification'],
        traceArgs: { 'error.message': err?.message, toUserId, pactId },
    });
});

/**
 * Marks the invitee's PACT_INVITATION row(s) for this pact read once they accept or decline it
 * anywhere (push, dashboard, pact preview), so the badge stops counting an invite they already
 * answered (#3025). Fire and forget, deferred into the promise for the same reason as
 * `createPactInvitationNotification`: a failure here must never change the accept/decline response.
 */
const markPactInvitationRead = (brandVariation: string, userId: string, pactId: string) => Promise.resolve()
    .then(() => Store.notifications.markReadByAssociation(brandVariation, {
        userId,
        type: Notifications.Types.PACT_INVITATION,
        associationId: pactId,
    }))
    .catch((err) => {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Error marking pact invitation notification read'],
            traceArgs: { 'error.message': err?.message, userId, pactId },
        });
    });

/**
 * The requester accepted an open-pact approval that was held for capacity: the request is
 * `approved` now, and both sides get the XP an approval pays (pactJoinRequests.ts §
 * approveJoinRequest), keyed on the request so a retry pays once. Never throws: they are in.
 */
const settleHeldJoinRequest = async (headers: any, pact: any, requestId: string) => {
    try {
        const settled = await Store.pactJoinRequests.resolveAwaitingCapacity(requestId, 'approved');
        if (!settled) {
            return;
        }
        awardLeaderboardPoints(headers, LeaderboardXpValues.openPactJoined, `open-pact-joined:${requestId}`);
        awardLeaderboardPoints(
            { ...headers, 'x-userid': pact.creatorUserId },
            LeaderboardXpValues.openPactMemberWelcomed,
            `open-pact-welcomed:${requestId}`,
        );
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Error settling held open pact join request'],
            traceArgs: { 'error.message': err?.message, pactId: pact.id, requestId },
        });
    }
};

/**
 * The creator withdrew the seat an approval was held for (pactJoinRequests.ts §
 * holdApprovalForCapacity), so the hold ends with it. Left open, it would attach itself to any later
 * invite for the same person: no guest seat on Accept, and the digest would withdraw that invite
 * when this older hold ran out. Never throws: the member is already removed.
 */
const cancelHeldJoinRequest = async (pactId: string, requesterUserId: string) => {
    try {
        const held = await Store.pactJoinRequests.getAwaitingCapacityByPactAndRequester(pactId, requesterUserId);
        if (held) {
            await Store.pactJoinRequests.resolveAwaitingCapacity(held.id, 'cancelled');
        }
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Error cancelling held open pact join request for a removed member'],
            traceArgs: { 'error.message': err?.message, pactId },
        });
    }
};

/**
 * The pact this same request already created, when it is being sent again after its answer got lost
 * (#3773). The caller answers with it and creates, invites and counts nothing. A failed lookup must
 * not stop someone from creating a pact.
 */
const findResentPact = (params: ICreatePactParams, invitedUserIds: string[]) => Store.pacts.getResentPact(params, invitedUserIds)
    .catch((err) => {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Could not check for a pact request sent twice; creating the pact'],
            traceArgs: { 'error.message': err?.message, 'user.id': params.creatorUserId },
        });
        return undefined;
    });

// CREATE
const createPact: RequestHandler = async (req: any, res: any) => {
    const {
        locale,
        userId,
        userName,
        authorization,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);

    const {
        partnerUserId,
        habitGoalId,
        pactType,
        durationDays,
        consequenceType,
        consequenceDetails,
        isOpen,
    } = req.body;

    if (!habitGoalId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.habitGoalRequired'),
            statusCode: 400,
        });
    }

    // Validate pact parameters
    const validation = validatePactParams({ durationDays, consequenceType, consequenceDetails });
    if (!validation.valid) {
        return handleHttpError({
            res,
            message: translate(locale, validation.errorKey || 'errorMessages.pacts.invalidParams', validation.errorParams),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    // Verify habit goal exists
    const habitGoal = await Store.habitGoals.getByIdForUser(habitGoalId, userId);
    if (!habitGoal) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habits.habitGoalNotFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    // HABITS free-tier cap — on habits tracked, not pacts created, so a pact on a
    // habit the user already tracks is never refused here. Checked
    // before anything is written, because the tracking row this creates would
    // otherwise be counted against its own limit. Returns 402 with paywall
    // metadata so the client can route to the upgrade flow rather than swallow
    // it as a generic error.
    const capacityDenial = await checkHabitCapacityForGoal({
        userId, habitGoalId, brandVariation, locale,
    });
    if (capacityDenial) {
        return res.status(402).send(capacityDenial);
    }

    const pactParams: ICreatePactParams = {
        creatorUserId: userId,
        partnerUserId,
        habitGoalId,
        pactType,
        durationDays,
        consequenceType,
        consequenceDetails,
        // Opt-in: only an explicit `true` opens the pact to join requests (handlers/pactJoinRequests.ts).
        // Sent only when true — the column defaults to false — so a closed pact's insert keeps its old
        // column list and still works in the window before migration 20261005000001 has run.
        ...(isOpen === true ? { isOpen: true } : {}),
    };

    const resentPact = await findResentPact(pactParams, partnerUserId ? [partnerUserId] : []);
    if (resentPact) {
        return res.status(200).send(resentPact);
    }

    // Create the pact
    return Store.pacts.create(pactParams)
        .then(async (pact) => {
            // Register the habit against the creator. Creating a pact is one of
            // the ways a habit starts being tracked, so it has to produce a
            // tracking row or the cap would only ever count solo habits and the
            // dashboard would miss the habit entirely. An archived one comes back,
            // into the slot checked for above. Before the member rows: once those exist, a
            // retry is answered with this pact (`findResentPact`) and would never track it.
            await ensureActiveHabitTracking(userId, habitGoalId);

            // Create pact member entry for creator
            await Store.pactMembers.create({
                pactId: pact.id,
                userId,
                role: 'creator',
                status: 'active',
            });

            recordFunnelMetric(MetricNames.FUNNEL_PACT_CREATED, userId, {
                brandVariation: brandVariation || '',
            });
            if (partnerUserId) {
                recordFunnelMetric(MetricNames.FUNNEL_PACT_INVITE_SENT, userId, {
                    brandVariation: brandVariation || '',
                });
            }

            // Award creator achievements for creating a pact (HABITS brand only — allow-list filters)
            awardPactPioneerCreatedAchievement(req.headers, 1);
            awardAccountabilitySelfAchievement(req.headers, 1);

            // If partner is specified, create their member entry and send notification
            if (partnerUserId) {
                // The push names the inviter. The header `userName` is empty for an account with no handle,
                // which rendered " invited you to …"; this falls back to a first name, then "Your partner".
                const inviterName = await resolveUserDisplayName(userId);
                const partnerMember = await Store.pactMembers.create({
                    pactId: pact.id,
                    userId: partnerUserId,
                    role: 'partner',
                    status: 'pending',
                });

                createPactInvitationNotification(brandVariation, {
                    toUserId: partnerUserId,
                    pactId: pact.id,
                    fromUserId: userId,
                    fromUserName: userName || inviterName,
                    habitName: habitGoal.name,
                });

                // Cross-app routing: if the partner has not used Habits, send
                // an email/SMS install + claim invite instead of the brand-
                // scoped push (which would otherwise misroute via Therr FCM).
                const dispatchResult = await dispatchPactInvitation({
                    pactMemberId: partnerMember.id,
                    partnerUserId,
                    fromUserName: userName,
                    habitName: habitGoal.name,
                    brandVariation,
                    whiteLabelOrigin,
                    locale,
                    isActorTestAccount: isTestAccount(req.headers),
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error dispatching pact invitation'],
                        traceArgs: { 'error.message': err?.message },
                    });
                    return { isOnBrand: true };
                });

                if (dispatchResult.isOnBrand) {
                    sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
                        authorization,
                        fromUser: { id: userId, userName: inviterName },
                        locale,
                        toUserId: partnerUserId,
                        type: PushNotifications.Types.pactInvitation,
                        // Both are read by the push itself: `habitName` fills the body's
                        // "{habitName}", and `pactId` is what its Accept button accepts.
                        // Without them the body read "invited you to do  together" and
                        // Accept could only open the pending tab.
                        pactId: pact.id,
                        habitName: habitGoal.name,
                        whiteLabelOrigin,
                        brandVariation,
                    }).catch((err) => {
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['Error sending pact invitation notification'],
                            traceArgs: { 'error.message': err?.message },
                        });
                    });
                }

                // Each invite to a (potentially new) partner counts as a unique invitation tier-2 hit and a socialite invite
                awardPactPioneerInvitesAchievement(req.headers, 1);
                awardSocialiteInviteAchievement(req.headers, 1);

                // Increment habit goal usage count (fire and forget)
                Store.habitGoals.incrementUsageCount(habitGoalId).catch((e) => e);
            }

            // An open pact is announced to people on the same habit, once (fire and forget; never throws).
            if (pact.isOpen === true) {
                announceOpenedPact(req.headers, pact);
            }

            return res.status(201).send(pact);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' }));
};

// CREATE (bulk) — one pact, N pending member invites. For group pacts, the
// pact's `partnerUserId` is left null; membership is tracked entirely via
// pact_members. Any invitee who accepts joins as an active member.
const bulkInvitePact: RequestHandler = async (req: any, res: any) => {
    const {
        locale,
        userId,
        userName,
        authorization,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);

    const {
        habitGoalId,
        partnerUserIds,
        pactType,
        durationDays,
        consequenceType,
        consequenceDetails,
        isOpen,
    } = req.body;

    if (!habitGoalId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.habitGoalRequired'),
            statusCode: 400,
        });
    }

    if (!Array.isArray(partnerUserIds) || partnerUserIds.length === 0) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.inviteesRequired'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    const invitees = dedupeUserIds(partnerUserIds).filter((id) => id !== userId);
    if (invitees.length === 0) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.inviteesNoneValid'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }
    if (invitees.length > MAX_BULK_INVITEES) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.inviteesTooMany', { limit: MAX_BULK_INVITEES }),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    const validation = validatePactParams({ durationDays, consequenceType, consequenceDetails });
    if (!validation.valid) {
        return handleHttpError({
            res,
            message: translate(locale, validation.errorKey || 'errorMessages.pacts.invalidParams', validation.errorParams),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    const habitGoal = await Store.habitGoals.getByIdForUser(habitGoalId, userId);
    if (!habitGoal) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habits.habitGoalNotFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    // Same free-tier habit cap as createPact. Checked before the write so the
    // tracking row created below is not counted against its own limit.
    const capacityDenial = await checkHabitCapacityForGoal({
        userId, habitGoalId, brandVariation, locale,
    });
    if (capacityDenial) {
        return res.status(402).send(capacityDenial);
    }

    const pactParams: ICreatePactParams = {
        creatorUserId: userId,
        habitGoalId,
        pactType,
        durationDays,
        consequenceType,
        consequenceDetails,
        // Only when true, for the same pre-migration reason as createPact.
        ...(isOpen === true ? { isOpen: true } : {}),
    };

    const resentPact = await findResentPact(pactParams, invitees);
    if (resentPact) {
        const members = await Store.pactMembers.getByPactId(resentPact.id).catch(() => []);
        return res.status(200).send(await attachMemberStatsToPact({ ...resentPact, members }));
    }

    return Store.pacts.create(pactParams)
        .then(async (pact) => {
            // Register the habit against the creator — see createPact. Invitees
            // get their own tracking row when they accept, not now: a pending
            // invite must not consume the invitee's habit slot. Before the member rows,
            // for the same retry reason.
            await ensureActiveHabitTracking(userId, habitGoalId);

            await Store.pactMembers.create({
                pactId: pact.id,
                userId,
                role: 'creator',
                status: 'active',
            });

            const partnerMembers = await Store.pactMembers.createBulk(invitees.map((partnerId) => ({
                pactId: pact.id,
                userId: partnerId,
                role: 'partner' as const,
                status: 'pending',
            })));

            recordFunnelMetric(MetricNames.FUNNEL_PACT_CREATED, userId, {
                brandVariation: brandVariation || '',
            });
            recordFunnelMetric(MetricNames.FUNNEL_PACT_INVITE_SENT, userId, {
                brandVariation: brandVariation || '',
            }, String(invitees.length));

            const inviterName = await resolveUserDisplayName(userId);
            partnerMembers.forEach((member: any) => {
                const toUserId = member.userId;
                createPactInvitationNotification(brandVariation, {
                    toUserId,
                    pactId: pact.id,
                    fromUserId: userId,
                    fromUserName: userName || inviterName,
                    habitName: habitGoal.name,
                });
                // Mirror createPact's recovery: a dispatch error must still
                // try the on-brand push, otherwise a transient DB error in
                // partner lookup silently drops the notification for a Habits
                // invitee. Default to isOnBrand=true on failure.
                dispatchPactInvitation({
                    pactMemberId: member.id,
                    partnerUserId: toUserId,
                    fromUserName: userName,
                    habitName: habitGoal.name,
                    brandVariation,
                    whiteLabelOrigin,
                    locale,
                    isActorTestAccount: isTestAccount(req.headers),
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error dispatching pact invitation'],
                        traceArgs: { 'error.message': err?.message, toUserId },
                    });
                    return { isOnBrand: true };
                }).then((dispatchResult) => {
                    if (!dispatchResult.isOnBrand) {
                        return undefined;
                    }
                    return sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
                        authorization,
                        fromUser: { id: userId, userName: inviterName },
                        locale,
                        toUserId,
                        type: PushNotifications.Types.pactInvitation,
                        pactId: pact.id,
                        habitName: habitGoal.name,
                        whiteLabelOrigin,
                        brandVariation,
                    });
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error sending pact invitation notification'],
                        traceArgs: { 'error.message': err?.message, toUserId },
                    });
                });
            });

            Store.habitGoals.incrementUsageCount(habitGoalId).catch((e) => e);

            // See createPact. Skipped by the helper when the invitees already fill every seat.
            if (pact.isOpen === true) {
                announceOpenedPact(req.headers, pact);
            }

            const members = await Store.pactMembers.getByPactId(pact.id);
            return res.status(201).send(await attachMemberStatsToPact({ ...pact, members }));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' }));
};

// READ
/**
 * How many days ago each active member was last active, for the host only: it is what they go by when
 * choosing who takes the pact over (#3871). Whole days, so it never says when somebody was online. The
 * same measure decides which host has gone quiet (PactJoinRequestsStore). Left out if it can't be read.
 */
const withMemberActivity = async (pact: any, viewerId: string) => {
    const otherIds = (pact.members || [])
        .filter((m: any) => m.status === 'active' && m.userId !== viewerId)
        .map((m: any) => m.userId);
    if (pact.creatorUserId !== viewerId || pact.status !== 'active' || !otherIds.length) {
        return pact;
    }

    try {
        const lastActive = await Store.pactJoinRequests.getLastActiveAtByUser(pact.id, otherIds);
        return {
            ...pact,
            members: pact.members.map((m: any) => (otherIds.includes(m.userId) && lastActive[m.userId]
                ? { ...m, daysSinceActive: Math.max(0, Math.floor((Date.now() - lastActive[m.userId].getTime()) / MS_PER_DAY)) }
                : m)),
        };
    } catch (err: any) {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Failed to read when pact members were last active'],
            traceArgs: { 'error.message': err?.message, 'pact.id': pact.id },
        });
        return pact;
    }
};

const getPact: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;

    return Store.pacts.getByIdWithDetails(id)
        .then(async (pact) => {
            if (!pact) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.pacts.notFound'),
                    statusCode: 404,
                    errorCode: ErrorCodes.NOT_FOUND,
                });
            }

            // Get members
            const members = await Store.pactMembers.getByPactId(id);

            // Verify user is a participant — for 1:1 pacts the partnerUserId
            // column is authoritative; for group pacts membership is tracked
            // entirely via pact_members.
            const isParticipant = isUserInPact(userId, pact.creatorUserId, pact.partnerUserId)
                || members.some((m: any) => m.userId === userId);
            if (!isParticipant) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.pacts.notParticipant'),
                    statusCode: 403,
                    errorCode: ErrorCodes.NOT_PERMITTED,
                });
            }

            const withStats = await attachMemberStatsToPact({ ...pact, members });

            // Savings totals ride the detail response rather than a second endpoint:
            // the pact detail view renders them inline with the member list, and a
            // separate fetch would make the money appear a beat after the people it
            // belongs to. Only computed for savings pacts — see helpers/savings.
            const withSavings = await withSavingsProgress(withStats, members, userId);

            // Weekly amounts on a measured pact, in the viewer's own week. Skipped for
            // savings pacts, which never carry a unit, and for any pact whose goal has no
            // unit — most of them — so an unmeasured pact pays for neither the week lookup
            // nor the goal read in `withAmountProgress`.
            const weekBounds = withSavings.savingsProgress || !withSavings.habitGoalAmountUnit
                ? undefined
                : await resolveWeekBounds(userId, req.query?.timeZone);
            const withAmounts = await withAmountProgress(withSavings, members, userId, weekBounds);
            const [withUnread] = await attachUnreadMessageCounts([withAmounts], userId);
            const withActivity = await withMemberActivity(withUnread, userId);
            const withCheers = await withCheersSentToday(withActivity, userId);
            return res.status(200).send(await withPledgeOutcomes(withCheers, userId));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' }));
};

/**
 * Attaches `members` to a list of pacts in a single query. Clients rely on it
 * to name the partner they're waiting on (or partnered with) without having to
 * fetch each pact's details individually.
 *
 * Members come back with derived progress stats — the pact list card renders a
 * streak and completion rate per member, and the stored columns are never
 * populated (see utilities/pactMemberStats).
 */
const withMembers = async (pacts: any[]) => {
    if (!pacts.length) {
        return pacts;
    }

    const members = await Store.pactMembers.getByPactIds(pacts.map((pact) => pact.id));
    const membersByPactId = members.reduce((acc: any, member: any) => {
        acc[member.pactId] = acc[member.pactId] || [];
        acc[member.pactId].push(member);
        return acc;
    }, {});

    return attachPactMemberStats(pacts.map((pact) => ({
        ...pact,
        members: membersByPactId[pact.id] || [],
    })));
};

/**
 * A user's pacts, newest first.
 *
 * Cycles that have been continued by a renewal are left out unless
 * `includeSuperseded=true` is asked for. A renewal is a new row on the same habit goal, so
 * without this the list grew by one row every time someone re-committed and the newest and
 * the finished cycle sat next to each other looking like duplicates. The predecessor stays
 * reachable through its successor's `renewedFromPactId`, which is what the "extended from"
 * link on the card follows.
 */
const getUserPacts: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);
    const {
        status, limit, offset, includeSuperseded,
    } = req.query;

    return Store.pacts.getByUserId(
        userId,
        status,
        limit ? parseInt(limit, 10) : undefined,
        offset ? parseInt(offset, 10) : undefined,
        includeSuperseded === 'true' || includeSuperseded === true,
    )
        .then(withMembers)
        .then((pacts) => attachUnreadMessageCounts(pacts, userId))
        .then((pacts) => res.status(200).send(pacts))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' }));
};

const getActivePacts: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);

    return Store.pacts.getActivePactsByUserId(userId)
        .then(withMembers)
        .then((pacts) => attachUnreadMessageCounts(pacts, userId))
        .then((pacts) => res.status(200).send(pacts))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' }));
};

const getPendingInvites: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);

    return Store.pacts.getPendingInvitesForUser(userId)
        .then((invites) => res.status(200).send(invites))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' }));
};

/**
 * This person already said no, or was removed. Checked on the member row because
 * `pacts.partnerUserId` can still name them while the pact waits for somebody else.
 */
const isInviteClosed = (member?: { status?: string }) => ['left', 'removed'].includes(member?.status || '');

/**
 * Stops `pacts.partnerUserId` naming someone who is no longer in a pact that goes on without them.
 * Installed apps still read the column. The member row is what the server goes by, so a failure
 * here is logged and never fails the request.
 */
const clearDepartedPartner = async (pact: any, departedUserId: string) => {
    if (pact.partnerUserId !== departedUserId) {
        return;
    }
    await Store.pacts.update(pact.id, { partnerUserId: null }).catch((err) => {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Failed to clear the partner of a pact they are no longer in'],
            traceArgs: { 'error.message': err?.message, pactId: pact.id },
        });
    });
};

/**
 * `denial` is the 402 body when `userId` may not take their seat in `pact`, or null when they may.
 * Shared by accepting the invite and by tapping Renew on a cycle someone else already renewed.
 *
 * Accepting an invite starts tracking a habit, but the invitee is the growth loop, not the
 * revenue: a paywall here is a paywall on the friend who invited them (#3314, #3014 D8). So an
 * accept gets one guest seat over the active cap and skips the start window. It is one seat, not
 * an exemption — an uncapped accept path would make the limit meaningless for anyone with
 * friends — so a user already at limit + 1 gets the same 402 the create paths return.
 *
 * Except an invite that is an open-pact approval held for capacity (pactJoinRequests.ts §
 * holdApprovalForCapacity): the requester asked for that seat themselves and was gated without a
 * guest seat when they asked, so they are gated the same way here. `joinRequestHeld` lets the
 * paywall attribute that one to the held approval. The caller settles `heldJoinRequest` once the
 * person is in (`settleHeldJoinRequest`).
 */
const checkSeatCapacity = async ({
    pact, userId, brandVariation, locale,
}: { pact: any; userId: string; brandVariation?: string; locale?: string }) => {
    const heldJoinRequest = await Store.pactJoinRequests.getAwaitingCapacityByPactAndRequester(pact.id, userId)
        .catch(() => undefined);
    const denial = await checkHabitCapacityForGoal({
        userId, habitGoalId: pact.habitGoalId, brandVariation, locale, guestSeat: !heldJoinRequest,
    });

    return {
        denial: denial && heldJoinRequest ? { ...denial, joinRequestHeld: true } : denial,
        heldJoinRequest,
    };
};

// UPDATE
const acceptPact: RequestHandler = async (req: any, res: any) => {
    const {
        locale,
        userId,
        userName,
        authorization,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const { id } = req.params;

    const pact = await Store.pacts.getById(id);
    if (!pact) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    // Authorize via pact_members so group invitees (where partnerUserId is
    // null) can accept too. Falls back to the partnerUserId field for
    // 1:1 pacts that pre-date pact_members.
    const member = await Store.pactMembers.getByPactAndUser(id, userId);
    const isInvitedPartner = pact.partnerUserId === userId
        || (member && member.role === 'partner' && member.status === 'pending');
    if (!isInvitedPartner) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notInvitedPartner'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    // For 1:1 pacts the pact itself must be pending; for group pacts a
    // prior acceptance may have already activated the pact, but this
    // member's invite must still be pending.
    const memberInvitePending = !member || member.status === 'pending';
    if ((pact.status !== 'pending' && !memberInvitePending) || isInviteClosed(member)) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notPending'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }
    if (pact.status === 'completed' || pact.status === 'abandoned' || pact.status === 'expired') {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notAcceptingMembers'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    const { denial: capacityDenial, heldJoinRequest } = await checkSeatCapacity({
        pact, userId, brandVariation, locale,
    });
    if (capacityDenial) {
        return res.status(402).send(capacityDenial);
    }

    // The first acceptance activates the pact (and the creator); later group acceptances just
    // join an already-active pact. Shared with join-request approval — see helpers/pactMembership.
    return activatePactMembership(pact, userId)
        .then(async (updatedPact) => {
            recordFunnelMetric(MetricNames.FUNNEL_PACT_INVITE_ACCEPTED, userId, {
                brandVariation: brandVariation || '',
                via: 'in-app',
            });

            markPactInvitationRead(brandVariation, userId, id);

            if (heldJoinRequest) {
                await settleHeldJoinRequest(req.headers, pact, heldJoinRequest.id);
            }

            // Award accepting partner for joining their first pact
            awardAccountabilitySelfAchievement(req.headers, 1);

            // Notify creator
            sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
                authorization,
                fromUser: { id: userId, userName },
                locale,
                toUserId: pact.creatorUserId,
                type: PushNotifications.Types.pactAccepted,
                whiteLabelOrigin,
                brandVariation,
            }).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Error sending pact accepted notification'],
                    traceArgs: { 'error.message': err?.message },
                });
            });

            return res.status(200).send(updatedPact);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' }));
};

const LINK_SEAT_ERRORS: { [outcome: string]: { messageKey: string; statusCode: number; errorCode: string } } = {
    'not-found': { messageKey: 'errorMessages.pacts.invitationNotFound', statusCode: 404, errorCode: ErrorCodes.NOT_FOUND },
    expired: { messageKey: 'errorMessages.pacts.invitationExpired', statusCode: 410, errorCode: ErrorCodes.BAD_REQUEST },
    'not-redeemable': { messageKey: 'errorMessages.pacts.invitationNotRedeemable', statusCode: 400, errorCode: ErrorCodes.BAD_REQUEST },
    'not-accepting': { messageKey: 'errorMessages.pacts.notAcceptingMembers', statusCode: 400, errorCode: ErrorCodes.BAD_REQUEST },
};

// Redeem a cross-app pact invitation that was delivered via email/SMS as a
// long claimToken (deep link) or short claimCode (manual entry on Register).
// We trust pact_members.userId — it was written at invite time from the
// inviter's connection list. This endpoint simply maps the claim back to
// the pending pact and runs the same activation flow as acceptPact.
//
// A token that names no member may be a share link's unclaimed seat (#3009),
// which belongs to whoever claims it first — see helpers/pactLinkSeats.
const claimPactInvite: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { token, code } = req.body || {};

    if (!token && !code) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.claimTokenRequired'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    const acceptPactById = (id: string) => {
        const delegatedReq = Object.assign(Object.create(Object.getPrototypeOf(req)), req, {
            params: { ...(req.params || {}), id },
        });
        return acceptPact(delegatedReq, res, () => undefined);
    };

    const member = await Store.pactMembers.findByClaim({ token, code });
    if (!member) {
        try {
            const { outcome, pactId } = await claimLinkSeat(String(token || ''), userId);
            if (outcome === 'invited' && pactId) {
                return acceptPactById(pactId);
            }
            if (outcome === 'already-in' && pactId) {
                return res.status(200).send(await Store.pacts.getByIdWithDetails(pactId));
            }
            const { messageKey, statusCode, errorCode } = LINK_SEAT_ERRORS[outcome] || LINK_SEAT_ERRORS['not-found'];
            return handleHttpError({
                res,
                message: translate(locale, messageKey),
                statusCode,
                errorCode,
            });
        } catch (err: any) {
            return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
        }
    }

    if (member.userId !== userId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.invitationBelongsToAnother'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    if (member.claimTokenExpiresAt && new Date(member.claimTokenExpiresAt).getTime() < Date.now()) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.invitationExpired'),
            statusCode: 410,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    if (member.status === 'active') {
        // Idempotent — already accepted.
        const pact = await Store.pacts.getByIdWithDetails(member.pactId);
        return res.status(200).send(pact);
    }

    if (member.status !== 'pending') {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.invitationNotRedeemable'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    return acceptPactById(member.pactId);
};

// CREATE — reserve a seat behind a share link, for a friend with no account to invite (#3009).
// Idempotent: a pact has one unclaimed link seat, so a repeat returns the same link with a later
// expiry, and only a new seat counts as an invite sent.
const createPactLinkSeat: RequestHandler = async (req: any, res: any) => {
    const {
        locale,
        userId,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const { id } = req.params;

    try {
        const pact = await Store.pacts.getById(id);
        if (!pact) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.notFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            });
        }
        if (pact.creatorUserId !== userId) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.addMembersCreatorOnly'),
                statusCode: 403,
                errorCode: ErrorCodes.NOT_PERMITTED,
            });
        }
        if (!isPactRunning(pact) || await Store.pacts.countSeats(id) >= MAX_OPEN_PACT_MEMBERS) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.notAcceptingMembers'),
                statusCode: 400,
                errorCode: ErrorCodes.BAD_REQUEST,
            });
        }

        const seat = await Store.pactLinkSeats.reserve(id, randomUUID(), getLinkSeatExpiry(), userId);
        if (seat.wasCreated) {
            recordFunnelMetric(MetricNames.FUNNEL_PACT_INVITE_SENT, userId, {
                brandVariation: brandVariation || '',
                via: 'link',
            });
        }

        return res.status(seat.wasCreated ? 201 : 200).send({
            pactId: id,
            token: seat.token,
            url: buildPactClaimUrl(whiteLabelOrigin, brandVariation, seat.token),
            expiresAt: seat.expiresAt,
        });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

const declinePact: RequestHandler = async (req: any, res: any) => {
    const {
        locale,
        userId,
        userName,
        authorization,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const { id } = req.params;

    const pact = await Store.pacts.getById(id);
    if (!pact) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    // For group pacts, decline marks just this member as 'left' without
    // ending the pact for everyone else. When nobody else is left to answer,
    // the pact itself is abandoned too.
    const member = await Store.pactMembers.getByPactAndUser(id, userId);
    const isInvitedPartner = pact.partnerUserId === userId
        || (member && member.role === 'partner' && member.status === 'pending');
    if (!isInvitedPartner) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notInvitedPartner'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    const memberInvitePending = !member || member.status === 'pending';
    if ((pact.status !== 'pending' && !memberInvitePending) || isInviteClosed(member)) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notPending'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    // An open-pact approval held for capacity (pactJoinRequests.ts § holdApprovalForCapacity) is
    // the requester's own ask, not the creator's invitation. Turning it down withdraws only them —
    // never the pact, which may still be pending on nobody else, and which the creator opened to
    // anyone. Silent to the creator, as a declined join request is silent to the requester.
    const heldJoinRequest = member
        ? await Store.pactJoinRequests.getAwaitingCapacityByPactAndRequester(id, userId).catch(() => undefined)
        : undefined;
    if (heldJoinRequest) {
        await Store.pactMembers.leave(id, userId);
        await Store.pactJoinRequests.resolveAwaitingCapacity(heldJoinRequest.id, 'cancelled');
        markPactInvitationRead(brandVariation, userId, id);
        return res.status(200).send(pact);
    }

    const notifyCreator = () => {
        sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
            authorization,
            fromUser: { id: userId, userName },
            locale,
            toUserId: pact.creatorUserId,
            type: PushNotifications.Types.pactDeclined,
            whiteLabelOrigin,
            brandVariation,
        }).catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Error sending pact declined notification'],
                traceArgs: { 'error.message': err?.message },
            });
        });
    };

    // Marks only this member as left, and leaves the pact to the others.
    const leavePactToOthers = async () => {
        await Store.pactMembers.leave(id, userId);
        // Installed apps offer Accept to whoever this column names while the pact is pending.
        await clearDepartedPartner(pact, userId);
        markPactInvitationRead(brandVariation, userId, id);
        notifyCreator();
        return res.status(200).send(pact);
    };

    try {
        // Someone else has accepted, or still can: another invitee, whoever opens an unclaimed share
        // link, or anyone at all on an open pact.
        let isPactLeftToOthers = pact.status !== 'pending' || !!pact.isOpen;
        if (!isPactLeftToOthers && member) {
            const members = await Store.pactMembers.getByPactId(id);
            isPactLeftToOthers = members.some((other: any) => other.userId !== userId
                && other.role === 'partner' && ['pending', 'active'].includes(other.status))
                || !!(await Store.pactLinkSeats.getOpenByPactId(id));
        }
        if (isPactLeftToOthers && member) {
            return await leavePactToOthers();
        }

        const endedPact = await Store.pacts.abandonDeclined(id, pact.status);
        if (!endedPact && member) {
            // Someone accepted after the pact was read, so it has started without this person.
            return await leavePactToOthers();
        }

        // The member row has to close with the pact. Left `pending`, it reads as an open invite,
        // and installed apps go on offering Accept on a pact that refuses it. The pact has
        // already ended, so a failure here must not fail the decline.
        if (member) {
            await Store.pactMembers.leave(id, userId).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Failed to close the member row of a declined pact invite'],
                    traceArgs: { 'error.message': err?.message, pactId: id },
                });
            });
        }

        markPactInvitationRead(brandVariation, userId, id);
        notifyCreator();

        return res.status(200).send(endedPact || pact);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

/**
 * Takes a partner out of a pact, or returns false when they have been made its host since it was read
 * (#3871). The write is conditional on their row, so it waits for a handover under way and then sees it.
 * An empty result is checked against the pact, because an old row can carry the wrong role or be missing.
 */
const departUnlessHost = async (pactId: string, memberId: string, how: 'leave' | 'remove'): Promise<boolean> => {
    if (await Store.pactMembers[how](pactId, memberId, { role: 'partner' })) {
        return true;
    }
    const current = await Store.pacts.getById(pactId);
    if (current?.creatorUserId === memberId) {
        return false;
    }
    await Store.pactMembers[how](pactId, memberId);
    return true;
};

const abandonPact: RequestHandler = async (req: any, res: any) => {
    const {
        locale,
        userId,
        userName,
        authorization,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const { id } = req.params;

    const pact = await Store.pacts.getById(id);
    if (!pact) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    const members = await Store.pactMembers.getByPactId(id);
    const member = members.find((m: any) => m.userId === userId);
    const userIsCreator = isCreator(userId, pact.creatorUserId);
    if (!isActivePactParticipant(pact, member, userId)) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notParticipant'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    if (pact.status !== 'active') {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notActive'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    // A group member leaving ends their own involvement, not the pact: everyone else is still
    // carrying it. Same rule as a group invitee declining (declinePact). When this leaves one
    // active member, `continueSolo` is how they keep it going.
    //
    // The partner of a 1:1 pact ends it, because nobody but the creator is left. A 1:1 pact the
    // creator has since added people to is a group pact, though its `partnerUserId` still names the
    // first partner. So that partner only ends it when no one else has joined.
    const otherActiveMembers = members.filter((m: any) => m.userId !== userId && m.status === 'active');
    const hasOtherPartners = otherActiveMembers.some((m: any) => m.userId !== pact.creatorUserId);

    // Someone the pact passed to did not choose to run it, so for them leaving is only leaving:
    // the next member hosts it (#3730).
    if (userIsCreator && pact.handedOverAt && otherActiveMembers.length) {
        try {
            const passedOnPact = await Store.pacts.passToNextMember(id, userId);
            if (!passedOnPact) {
                const currentMember = await Store.pactMembers.getByPactAndUser(id, userId);
                if (currentMember?.status === 'left') {
                    return res.status(200).send(pact); // the same request, sent twice
                }
                // It changed since it was read. Ending it for the others would be the wrong guess.
                throw new Error('Pact changed while its host was leaving');
            }
            notifyPactHandedOver(passedOnPact, userId, isTestAccount(req.headers));
            return res.status(200).send(passedOnPact);
        } catch (err: any) {
            return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
        }
    }

    // The copy opens with this name, and someone who signed in with Google or Apple may not have a username
    const leaverName = userName || await resolveUserDisplayName(userId);

    if (!userIsCreator && (pact.partnerUserId !== userId || hasOtherPartners)) {
        try {
            if (!await departUnlessHost(id, userId, 'leave')) {
                // They were made its host since it was read, which changes what leaving means.
                throw new Error('Pact changed while a member was leaving');
            }
            await clearDepartedPartner(pact, userId);
        } catch (err: any) {
            return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
        }

        sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
            authorization,
            fromUser: { id: userId, userName: leaverName },
            locale,
            toUserId: pact.creatorUserId,
            type: PushNotifications.Types.pactDeclined,
            pactDeclineReason: 'memberLeft',
            whiteLabelOrigin,
            brandVariation,
        }).catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Error sending pact member left notification'],
                traceArgs: { 'error.message': err?.message },
            });
        });

        return res.status(200).send(pact);
    }

    // Everyone still in the pact hears that it is over. A pact that pre-dates pact_members has no
    // rows to go by, only its two columns.
    const legacyPartnerId = userIsCreator ? pact.partnerUserId : pact.creatorUserId;
    const recipientIds: string[] = members.length
        ? otherActiveMembers.map((m: any) => m.userId)
        : [legacyPartnerId].filter(Boolean);
    // The usual copy says to invite someone else, which only makes sense between two people.
    const isGroupPactEnding = recipientIds.length > 1;

    return Store.pacts.abandon(id, userId, userIsCreator)
        .then(async (updatedPact) => {
            // Mark members as left
            await Store.pactMembers.leave(id, userId);

            // Streaks are deliberately left alone. `habits.streaks` is one row per
            // (userId, habitGoalId) that carries across pacts (see renewPact), so this used to
            // deactivate the *partner's* streak too — someone who did nothing wrong — and
            // nothing ever re-activated it: the habit's freezes stopped covering their daily
            // streak, it vanished from /streaks/active, and the digest stopped warning them
            // when it was at risk. Ending the pact is not the user stopping the habit; archiving
            // the habit is.

            recipientIds.forEach((toUserId) => {
                sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
                    authorization,
                    fromUser: { id: userId, userName: leaverName },
                    locale,
                    toUserId,
                    type: PushNotifications.Types.pactDeclined, // Reuse declined type for abandoned
                    ...(isGroupPactEnding ? { pactDeclineReason: 'groupEnded' as const } : {}),
                    whiteLabelOrigin,
                    brandVariation,
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error sending pact abandoned notification'],
                        traceArgs: { 'error.message': err?.message, toUserId },
                    });
                });
            });

            return res.status(200).send(updatedPact);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' }));
};

// COMPLETE — finalize an active pact, compute completion rates, award achievements
const completePact: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;

    const pact = await Store.pacts.getById(id);
    if (!pact) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    const members = await Store.pactMembers.getByPactId(id);
    // Completing ends it for everyone, so it stays with the two people the pact names, and only
    // while they are still in it.
    const isStillIn = isActivePactParticipant(pact, members.find((m: any) => m.userId === userId), userId);
    if (!isStillIn || !isUserInPact(userId, pact.creatorUserId, pact.partnerUserId)) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notParticipant'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    if (pact.status !== 'active') {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notActive'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    // Derive final stats from check-ins/streaks and freeze them onto
    // pact_members before persisting status=completed. The stored columns are
    // the only record left once the pact is over — the derived window closes
    // with it — so this is the one place they must be written. The streak is
    // frozen as stored, not as the live one, on purpose (#3843).
    const { members: refreshedMembers } = await attachMemberStatsToPact({ ...pact, members });
    await Promise.all(refreshedMembers.map((m: any) => Store.pactMembers.update(m.id, {
        totalCheckins: m.totalCheckins,
        completedCheckins: m.completedCheckins,
        currentStreak: m.storedCurrentStreak,
        longestStreak: m.longestStreak,
        completionRate: m.completionRate,
    })));

    const creatorMember = refreshedMembers.find((m: any) => m.role === 'creator');
    const partnerMember = refreshedMembers.find((m: any) => m.role === 'partner');
    const creatorCompletionRate = creatorMember ? Number(creatorMember.completionRate) || 0 : 0;
    const partnerCompletionRate = partnerMember ? Number(partnerMember.completionRate) || 0 : 0;

    // The rate people see leaves paused days out. Winning, and the achievements below, also need
    // enough check-ins behind it (`rankingRate`, #3830).
    const creatorRankingRate = creatorMember?.rankingRate || 0;
    const partnerRankingRate = partnerMember?.rankingRate || 0;

    let winnerId: string | undefined;
    if (creatorRankingRate > partnerRankingRate) {
        winnerId = pact.creatorUserId;
    } else if (partnerRankingRate > creatorRankingRate) {
        winnerId = pact.partnerUserId;
    }

    return Store.pacts.complete(id, winnerId, creatorCompletionRate, partnerCompletionRate)
        .then(async (updatedPact) => {
            // Inspect goalType to know whether to award treasureBuilder tier-2
            const habitGoal = await Store.habitGoals.getById(pact.habitGoalId);
            const goalType = habitGoal?.goalType || 'build_good';

            const isCreatorRequester = pact.creatorUserId === userId;
            const requesterCompletionRate = isCreatorRequester ? creatorRankingRate : partnerRankingRate;
            const otherCompletionRate = isCreatorRequester ? partnerRankingRate : creatorRankingRate;

            // Tier 1_1 — self pact completion at >=80%
            if (requesterCompletionRate >= 80) {
                awardAccountabilitySelfAchievement(req.headers, 1);
            }
            // Tier 1_2 — wing-person credit if the OTHER member completed at >=80%
            if (otherCompletionRate >= 80) {
                awardAccountabilityWingAchievement(req.headers, 1);
            }
            // Savings pact completion → treasureBuilder 1_2
            if (goalType === 'savings_goal' && requesterCompletionRate >= 80) {
                awardTreasurePactCompletionAchievement(req.headers, 1);
            }
            // Within-pact resilience: detect at least one streak reset event during the pact window
            try {
                const streaks = await Store.streaks.getByPactId(id);
                const requesterStreak = streaks.find((s: any) => s.userId === userId);
                if (requesterStreak && requesterCompletionRate >= 80) {
                    const history = await Store.streaks.getHistoryByStreakId(requesterStreak.id);
                    const hadReset = history.some((h: any) => h.eventType === 'missed' || (h.streakBefore > 0 && h.streakAfter === 0));
                    if (hadReset) {
                        awardResilienceWithinPactAchievement(req.headers, 1);
                    }
                }
            } catch (err) {
                logSpan({
                    level: 'warn',
                    messageOrigin: 'API_SERVER',
                    messages: ['Failed to evaluate within-pact resilience'],
                    traceArgs: { 'error.message': (err as Error)?.message },
                });
            }

            return res.status(200).send(updatedPact);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' }));
};

// DELETE
// RENEW — the fixed-cycle restart (docs/WORK_IN_PROGRESS.md § 2.6.3).
//
// The gamification meta-analysis this is drawn from measured a Hedges' g of
// 0.42 on physical activity that decayed to 0.15 at 12-24 week follow-up: the
// effect is real and it fades, which is why the intervention has to be renewed
// on a cycle rather than run open-ended. Pacts already have the cycle
// (durationDays of 7/14/30/90); until now nothing closed it, so a pact reached
// its endDate and the app had nothing further to say.
//
// A renewal is a *new pact on the same habit goal*, not a mutation of the old
// one — the old pact keeps its own history, completion rates and dates. The
// streak is untouched by design: `habits.streaks` is keyed on
// (userId, habitGoalId), never on pactId, so it carries across the boundary on
// its own. Resetting it here would take the article's strongest mechanic away
// from the user on a day they did nothing wrong.
//
// The new row records which cycle it continues (`renewedFromPactId`) and how many
// cycles deep it is (`renewalCycleNumber`). Without that edge the list had no way
// to tell "two pacts" from "one pact, second cycle" and rendered both, so a
// re-commit read as the app duplicating the pact. It is also what makes a second
// tap idempotent: see the successor check below.
//
// Previously-active partners are re-invited as `pending`, not silently
// re-enrolled. A pact is a mutual commitment for a fixed number of days, and
// one member tapping "re-commit" must not sign the others up for another 30.
// That keeps the new pact on exactly the same pending -> activate-on-first-
// acceptance path every other pact follows.
const renewPact: RequestHandler = async (req: any, res: any) => {
    const {
        locale,
        userId,
        userName,
        authorization,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const { id } = req.params;
    const { durationDays } = req.body || {};

    // Every read below can reject, and an async handler that rejects is an
    // unhandled rejection rather than a response — Express 4 does not catch
    // one, so the request hangs until the client gives up. The create chain
    // at the end has always had its own .catch; this extends the same
    // treatment to the reads and validation in front of it.
    try {
        const pact = await Store.pacts.getById(id);
        if (!pact) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.notFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            });
        }

        const previousMembers = await Store.pactMembers.getByPactId(id);
        const membership = previousMembers.find((member: any) => member.userId === userId);
        const isParticipant = isUserInPact(userId, pact.creatorUserId, pact.partnerUserId) || !!membership;
        if (!isParticipant) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.notParticipant'),
                statusCode: 403,
                errorCode: ErrorCodes.NOT_PERMITTED,
            });
        }

        // Only a finished cycle can be renewed — see isPactRenewable for which
        // statuses qualify and why `abandoned` is not one of them — or one inside its
        // final days, which is what the `pactExpiring` push's Renew button sends.
        if (!isPactRenewable(pact, { allowEarly: true })) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.notRenewable'),
                statusCode: 409,
                errorCode: ErrorCodes.BAD_REQUEST,
            });
        }

        // Re-commit is idempotent. If this cycle has already been continued, hand back
        // the cycle that continues it instead of starting another one.
        //
        // This is the fix for the reported "each tap adds a duplicate". A renewal that
        // has partners is created `pending` and only becomes `active` on the first
        // acceptance, so it was invisible to the live-cycle guard below — which reads
        // `status = 'active'` — and every further tap on the ended pact's still-visible
        // CTA created another parallel pending cycle. One tap, one apparent duplicate.
        //
        // 200 rather than a 409, because from the user's side the intent already
        // succeeded and a second tap is not an error to explain: they wanted another
        // cycle on this habit and there is one. The client puts the returned pact into
        // state exactly as it would a fresh renewal, which also self-heals a list that
        // had gone stale. 201-vs-200 is what tells the two apart.
        const existingRenewal = await Store.pacts.getLatestRenewalOf(pact.id);
        if (existingRenewal) {
            let continuing = existingRenewal;
            let existingMembers = await Store.pactMembers.getByPactId(existingRenewal.id);
            // The partner's tap. Both members get the Renew button, and whoever taps second
            // finds the first one's renewal — in which they are a *pending* invitee. Handing
            // it back unchanged left them pending: they had said "renew" and the cycle still
            // waited on an invite they would have to find and accept separately, so a pact
            // both partners renewed could sit `pending` forever. Tapping renew on a cycle you
            // are invited to is accepting it, so accept it here, under the same capacity rule:
            // it only bites when they archived the habit and joining would bring it back.
            const ownSeat = existingMembers.find((member: any) => member.userId === userId);
            const isOpenCycle = existingRenewal.status === 'pending' || existingRenewal.status === 'active';
            if (ownSeat && ownSeat.status === 'pending' && ownSeat.role === 'partner' && isOpenCycle) {
                const { denial: seatDenial, heldJoinRequest } = await checkSeatCapacity({
                    pact: existingRenewal, userId, brandVariation, locale,
                });
                if (seatDenial) {
                    return res.status(402).send(seatDenial);
                }

                continuing = await activatePactMembership(existingRenewal, userId);
                if (heldJoinRequest) {
                    await settleHeldJoinRequest(req.headers, existingRenewal, heldJoinRequest.id);
                }
                existingMembers = await Store.pactMembers.getByPactId(existingRenewal.id);
                recordFunnelMetric(MetricNames.FUNNEL_PACT_INVITE_ACCEPTED, userId, {
                    brandVariation: brandVariation || '',
                    via: 'renew-tap',
                });
                sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
                    authorization,
                    fromUser: { id: userId, userName },
                    locale,
                    toUserId: existingRenewal.creatorUserId,
                    type: PushNotifications.Types.pactAccepted,
                    whiteLabelOrigin,
                    brandVariation,
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error sending pact accepted notification after a renew tap'],
                        traceArgs: { 'error.message': err?.message },
                    });
                });
            } else if (ownSeat?.status === 'active' && isOpenCycle) {
                // Already in this cycle, but they may have archived the habit since. "Renewed" has
                // to mean it is tracked, so bring it back under the same rule as the create path.
                const capacityDenial = await checkHabitCapacityForGoal({
                    userId, habitGoalId: existingRenewal.habitGoalId, brandVariation, locale,
                });
                if (capacityDenial) {
                    return res.status(402).send(capacityDenial);
                }
                await ensureActiveHabitTracking(userId, existingRenewal.habitGoalId);
            }
            return res.status(200).send(await attachMemberStatsToPact({
                ...continuing,
                members: existingMembers,
            }));
        }

        // One live cycle per habit at a time. Without this, two members each renewing
        // the same ended pact — or a renewal raced against a separately created pact on
        // the same goal — produces two parallel pacts on one goal, which the check-in
        // path would then credit twice over.
        //
        // `getUnfinishedByUserAndHabitGoal` counts `pending` as in-flight, which
        // `getActiveByUserAndHabitGoal` (the check-in credit path) deliberately does not
        // — an unanswered invite is a cycle in flight even though no check-in should be
        // credited to it. It already excludes anything past its endDate, so a
        // finished-but-unswept pact — including the very one being renewed — does not
        // come back here. The filter below is kept as a second line of defence rather
        // than as the fix: this guard is what stands between two members' simultaneous
        // taps and two parallel pacts crediting the same check-in twice, and it should
        // not silently depend on a predicate living in another file. A regression on
        // either side alone still leaves renewal correct.
        const livePacts = await Store.pacts.getUnfinishedByUserAndHabitGoal(userId, pact.habitGoalId);
        const blockingPacts = livePacts.filter((live: any) => live.id !== pact.id
            && (live.status === 'pending' || !shouldExpirePact(live.status, live.endDate ?? null)));
        if (blockingPacts.length) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.alreadyRenewed'),
                statusCode: 409,
                errorCode: ErrorCodes.BAD_REQUEST,
            });
        }

        const nextDurationDays = durationDays || pact.durationDays || 30;
        const validation = validatePactParams({
            durationDays: nextDurationDays,
            consequenceType: pact.consequenceType,
            consequenceDetails: pact.consequenceDetails,
        });
        if (!validation.valid) {
            return handleHttpError({
                res,
                message: translate(locale, validation.errorKey || 'errorMessages.pacts.invalidParams', validation.errorParams),
                statusCode: 400,
                errorCode: ErrorCodes.BAD_REQUEST,
            });
        }

        const habitGoal = await Store.habitGoals.getById(pact.habitGoalId);
        if (!habitGoal) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.habits.habitGoalNotFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            });
        }

        // A habit still tracked passes whatever the counts say. One the user archived comes back
        // with the renewal (below), so it needs a free slot.
        const capacityDenial = await checkHabitCapacityForGoal({
            userId, habitGoalId: pact.habitGoalId, brandVariation, locale,
        });
        if (capacityDenial) {
            return res.status(402).send(capacityDenial);
        }

        const inviteeIds = selectRenewalInvitees(previousMembers, userId);

        // Keep the 1:1 shape where the last cycle had one: several read paths still
        // fall back to `partnerUserId` for pacts with no member rows. A group pact
        // leaves it null, exactly as bulkInvitePact does.
        const nextPartnerUserId = inviteeIds.length === 1 ? inviteeIds[0] : undefined;

        return Store.pacts.create({
            creatorUserId: userId,
            partnerUserId: nextPartnerUserId,
            habitGoalId: pact.habitGoalId,
            pactType: pact.pactType,
            durationDays: nextDurationDays,
            consequenceType: pact.consequenceType,
            consequenceDetails: pact.consequenceDetails,
            renewedFromPactId: pact.id,
            // Legacy rows carry no cycle number, and a pact with no recorded predecessor
            // is a first cycle as far as anything can know — so an unset value counts as 1
            // and its renewal becomes cycle 2.
            renewalCycleNumber: (pact.renewalCycleNumber || 1) + 1,
            // An open pact stays open into its next cycle — the creator chose it, and re-committing
            // is not the moment to quietly undo that choice. Carried only when the renewer is the
            // one who opened it: whoever renews becomes the new cycle's creator, and a partner
            // renewing must not inherit someone else's decision to let strangers ask in. Only sent when
            // true, for the same pre-migration reason as createPact.
            ...(pact.isOpen === true && pact.creatorUserId === userId ? { isOpen: true } : {}),
        })
            .then(async (renewed) => {
                await Store.pactMembers.create({
                    pactId: renewed.id,
                    userId,
                    role: 'creator',
                    status: 'active',
                });

                const partnerMembers = inviteeIds.length
                    ? await Store.pactMembers.createBulk(inviteeIds.map((partnerId) => ({
                        pactId: renewed.id,
                        userId: partnerId,
                        role: 'partner' as const,
                        status: 'pending',
                    })))
                    : [];

                await ensureActiveHabitTracking(userId, pact.habitGoalId);

                // Close out the pact being renewed if the sweep has not yet. Done
                // after the new pact exists so a failure here cannot leave the user
                // with neither an old cycle nor a new one.
                if (pact.status === 'active') {
                    await Store.pacts.expire(pact.id).catch((err) => {
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['Failed to expire the pact being renewed'],
                            traceArgs: { 'error.message': err?.message, pactId: pact.id },
                        });
                    });
                }

                // A pact with nobody left to invite has no acceptance coming, so it
                // would sit `pending` forever. Every other pact activates on the
                // first partner acceptance, and this one keeps that rule.
                const activated = partnerMembers.length
                    ? renewed
                    : await Store.pacts.activate(renewed.id);

                recordFunnelMetric(MetricNames.FUNNEL_PACT_CREATED, userId, {
                    brandVariation: brandVariation || '',
                    isRenewal: 'true',
                });
                if (partnerMembers.length) {
                    recordFunnelMetric(MetricNames.FUNNEL_PACT_INVITE_SENT, userId, {
                        brandVariation: brandVariation || '',
                        isRenewal: 'true',
                    }, String(partnerMembers.length));
                }

                const inviterName = await resolveUserDisplayName(userId);
                partnerMembers.forEach((member: any) => {
                    const toUserId = member.userId;
                    createPactInvitationNotification(brandVariation, {
                        toUserId,
                        pactId: renewed.id,
                        fromUserId: userId,
                        fromUserName: userName || inviterName,
                        habitName: habitGoal.name,
                    });
                    dispatchPactInvitation({
                        pactMemberId: member.id,
                        partnerUserId: toUserId,
                        fromUserName: userName,
                        habitName: habitGoal.name,
                        brandVariation,
                        whiteLabelOrigin,
                        locale,
                        isActorTestAccount: isTestAccount(req.headers),
                    }).catch((err) => {
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['Error dispatching pact renewal invitation'],
                            traceArgs: { 'error.message': err?.message, toUserId },
                        });
                        return { isOnBrand: true };
                    }).then((dispatchResult) => {
                        if (!dispatchResult.isOnBrand) {
                            return undefined;
                        }
                        return sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
                            authorization,
                            fromUser: { id: userId, userName: inviterName },
                            locale,
                            toUserId,
                            type: PushNotifications.Types.pactInvitation,
                            pactId: renewed.id,
                            habitName: habitGoal.name,
                            whiteLabelOrigin,
                            brandVariation,
                        });
                    }).catch((err) => {
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['Error sending pact renewal notification'],
                            traceArgs: { 'error.message': err?.message, toUserId },
                        });
                    });
                });

                Store.habitGoals.incrementUsageCount(pact.habitGoalId).catch((e) => e);

                const members = await Store.pactMembers.getByPactId(renewed.id);
                return res.status(201).send(await attachMemberStatsToPact({ ...activated, members }));
            })
            .catch((err) => handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' }));
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

// ADD MEMBERS — invite more people into an existing pact. Only the creator can add, and only
// to a pact that is still live (pending or active). Group pacts grow this way after creation;
// a 1:1 pact becomes a group pact the first time a third person is added. New members are
// created `pending` and dispatched the same cross-app invitation as bulkInvitePact — they join
// as `active` only when they accept.
const addPactMembers: RequestHandler = async (req: any, res: any) => {
    const {
        locale,
        userId,
        userName,
        authorization,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const { id } = req.params;
    const { partnerUserIds } = req.body || {};

    const pact = await Store.pacts.getById(id);
    if (!pact) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    if (pact.creatorUserId !== userId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.addMembersCreatorOnly'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    if (pact.status !== 'pending' && pact.status !== 'active') {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notAcceptingMembers'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    if (!Array.isArray(partnerUserIds) || partnerUserIds.length === 0) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.inviteesRequired'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    // Exclude the creator and anyone already on the pact in any non-terminal state — re-adding
    // a `left`/`removed` member is allowed (invitePartnersBulk turns their old row back into a
    // fresh pending invite, #3562), but an active or still pending member is not re-invited;
    // filtering first gives a clean message when that leaves nobody to invite.
    const existingMembers = await Store.pactMembers.getByPactId(id);
    const blockedIds = new Set(
        existingMembers
            .filter((m: any) => m.status === 'active' || m.status === 'pending')
            .map((m: any) => m.userId),
    );
    const invitees = dedupeUserIds(partnerUserIds).filter((inviteeId) => inviteeId !== userId && !blockedIds.has(inviteeId));

    if (invitees.length === 0) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.inviteesNoneValid'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }
    if (invitees.length > MAX_BULK_INVITEES) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.inviteesTooMany', { limit: MAX_BULK_INVITEES }),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    const habitGoal = await Store.habitGoals.getById(pact.habitGoalId);
    const habitName = habitGoal?.name || 'your habit';

    try {
        const newMembers = await Store.pactMembers.invitePartnersBulk(id, invitees);

        recordFunnelMetric(MetricNames.FUNNEL_PACT_INVITE_SENT, userId, {
            brandVariation: brandVariation || '',
        }, String(invitees.length));

        const inviterName = await resolveUserDisplayName(userId);
        newMembers.forEach((member: any) => {
            const toUserId = member.userId;
            createPactInvitationNotification(brandVariation, {
                toUserId,
                pactId: id,
                fromUserId: userId,
                fromUserName: userName || inviterName,
                habitName,
            });
            dispatchPactInvitation({
                pactMemberId: member.id,
                partnerUserId: toUserId,
                fromUserName: userName,
                habitName,
                brandVariation,
                whiteLabelOrigin,
                locale,
                isActorTestAccount: isTestAccount(req.headers),
            }).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Error dispatching pact member-add invitation'],
                    traceArgs: { 'error.message': err?.message, toUserId },
                });
                return { isOnBrand: true };
            }).then((dispatchResult) => {
                if (!dispatchResult.isOnBrand) {
                    return undefined;
                }
                return sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
                    authorization,
                    fromUser: { id: userId, userName: inviterName },
                    locale,
                    toUserId,
                    type: PushNotifications.Types.pactInvitation,
                    pactId: id,
                    habitName,
                    whiteLabelOrigin,
                    brandVariation,
                });
            }).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Error sending pact member-add notification'],
                    traceArgs: { 'error.message': err?.message, toUserId },
                });
            });
        });

        awardPactPioneerInvitesAchievement(req.headers, invitees.length);
        awardSocialiteInviteAchievement(req.headers, invitees.length);

        const members = await Store.pactMembers.getByPactId(id);
        return res.status(200).send(await attachMemberStatsToPact({ ...pact, members }));
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

// REMOVE MEMBER — the creator removes a partner from the pact. Refused when it would drop the
// pact below the two-member minimum: at that point the remaining member takes the deliberate
// continue-solo path instead (see continueSoloPact) rather than being left alone as a side
// effect of removing someone else. The removed member's personal streak is untouched — it is
// keyed on (userId, habitGoalId) and belongs to them, not the pact.
const removePactMember: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id, userId: targetUserId } = req.params;

    const pact = await Store.pacts.getById(id);
    if (!pact) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    if (pact.creatorUserId !== userId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.removeMemberCreatorOnly'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    if (targetUserId === pact.creatorUserId) {
        // The creator leaving is abandonment, not removal — a different endpoint with different
        // consequences for everyone else.
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.cannotRemoveCreator'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    // Its days are won: taking someone out afterwards would take back the ones that protect their streak.
    if (pact.status !== 'pending' && pact.status !== 'active') {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notActive'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    const member = await Store.pactMembers.getByPactAndUser(id, targetUserId);
    if (!member || (member.status !== 'active' && member.status !== 'pending')) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.memberNotFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    // Only an *active* member counts against the floor — removing a still-pending invite never
    // reduces the group that is actually carrying the pact.
    if (member.status === 'active') {
        const activeMemberCount = await Store.pactMembers.countActiveByPactId(id);
        if (!canRemoveMember(activeMemberCount)) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.removeMemberBelowMinimum'),
                statusCode: 409,
                errorCode: ErrorCodes.BAD_REQUEST,
            });
        }
    }

    try {
        if (!await departUnlessHost(id, targetUserId, 'remove')) {
            // The pact was handed to them since it was read, so this user no longer hosts it.
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.removeMemberCreatorOnly'),
                statusCode: 403,
                errorCode: ErrorCodes.NOT_PERMITTED,
            });
        }
        await clearDepartedPartner(pact, targetUserId);
        if (member.status === 'pending') {
            await cancelHeldJoinRequest(id, targetUserId);
        }
        const members = await Store.pactMembers.getByPactId(id);
        return res.status(200).send(await attachMemberStatsToPact({ ...pact, members }));
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

// HAND OVER — the host picks an active member to run the pact and stays in it as a partner (#3871).
// The new host does not have to accept. They are told straight away, and `handedOverAt` lets them
// leave without ending it for the others (abandonPact).
const handOverPact: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;
    const { userId: newHostId } = req.body || {};

    const refuse = (messageKey: string, statusCode: number, errorCode: string) => handleHttpError({
        res,
        message: translate(locale, `errorMessages.pacts.${messageKey}`),
        statusCode,
        errorCode,
    });

    try {
        const pact = await Store.pacts.getByIdWithDetails(id);
        if (!pact) {
            return refuse('notFound', 404, ErrorCodes.NOT_FOUND);
        }
        if (pact.creatorUserId !== userId) {
            return refuse('handOverHostOnly', 403, ErrorCodes.NOT_PERMITTED);
        }
        if (pact.status !== 'active') {
            return refuse('notActive', 400, ErrorCodes.BAD_REQUEST);
        }
        const members = await Store.pactMembers.getByPactId(id);
        const newHost = members.find((m: any) => m.userId === newHostId && m.userId !== userId);
        if (newHost?.status !== 'active') {
            return refuse('handOverMemberUnavailable', 400, ErrorCodes.BAD_REQUEST);
        }

        const handedOver = await Store.pacts.handToMember(id, userId, newHostId);
        if (!handedOver) {
            // The pact or the member changed since they were read, or the member deactivated their account.
            return refuse('handOverMemberUnavailable', 409, ErrorCodes.BAD_REQUEST);
        }
        notifyPactHandedOver(handedOver, userId, isTestAccount(req.headers), new Date(), { isHostStaying: true });
        // A pact's host is connected to everyone in it, as after any other handoff (openPactHandoff.ts),
        // but someone else's choice of host does not override a block, a declined request or an ended connection.
        Promise.all(members
            .filter((m: any) => m.status === 'active' && m.userId !== newHostId)
            .map((m: any) => ensureCompletedUserConnection(newHostId, m.userId, { isUnasked: true })))
            .catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Failed to connect a pact\'s new host to its members'],
                    traceArgs: { 'error.message': err?.message, 'pact.id': id },
                });
            });

        // The roles are set here rather than read back: a read replica can still have the old ones.
        const roles: Record<string, string> = { [newHostId]: 'creator', [userId]: 'partner' };
        return res.status(200).send(await attachMemberStatsToPact({
            ...pact,
            ...handedOver,
            members: members.map((m: any) => ({ ...m, role: roles[m.userId] || m.role })),
        }));
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

// CONTINUE SOLO — the last remaining active member opts to keep the pact going alone rather
// than let it wind down. The pact stays `active`; `isSolo` records the choice so the shared
// streak keeps advancing on the solo member's own check-ins (majority of one) and the offer is
// not shown again. Only the sole remaining active member may call this.
const continueSoloPact: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;

    const pact = await Store.pacts.getById(id);
    if (!pact) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    const member = await Store.pactMembers.getByPactAndUser(id, userId);
    if (!member || member.status !== 'active') {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notParticipant'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    const activeMemberCount = await Store.pactMembers.countActiveByPactId(id);
    if (!canContinueSolo({ status: pact.status, isSolo: pact.isSolo, activeMemberCount })) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.cannotContinueSolo'),
            statusCode: 409,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    try {
        await Store.pacts.setSolo(id);
        const [updatedPact, members] = await Promise.all([
            Store.pacts.getById(id),
            Store.pactMembers.getByPactId(id),
        ]);
        return res.status(200).send(await attachMemberStatsToPact({ ...updatedPact, members }));
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

// PLEDGE — a member's own charity pledge on a pact (WORK_IN_PROGRESS § 2.8, Phase A). No money
// moves: the weekly verdict in the habits digest reminds the member of it after a missed week.
//
// Per member, never per pact: a pledge on habits.pacts would bind every member to a promise one
// of them made. Only an `active` member of a pact still in play can pledge — a pending invitee
// has not joined, and a finished pact has no week left to judge.
const PLEDGEABLE_PACT_STATUSES = ['pending', 'active'];

const resolvePledgeablePact = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;

    const pact = await Store.pacts.getById(id);
    if (!pact) {
        handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
        return null;
    }

    const member = await Store.pactMembers.getByPactAndUser(id, userId);
    if (!member || member.status !== 'active') {
        handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notParticipant'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
        return null;
    }

    if (!PLEDGEABLE_PACT_STATUSES.includes(pact.status)) {
        handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.pledgeNotAllowed'),
            statusCode: 409,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
        return null;
    }

    return { pact, member };
};

const setPactPledge: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;
    const { amount, charityKey } = req.body || {};

    const inputError = getPledgeInputError({ amount, charityKey });
    if (inputError) {
        return handleHttpError({
            res,
            message: translate(locale, inputError === 'invalidAmount'
                ? 'errorMessages.pacts.invalidPledgeAmount'
                : 'errorMessages.pacts.invalidPledgeCharity'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    try {
        const resolved = await resolvePledgeablePact(req, res);
        if (!resolved) {
            return undefined;
        }

        // Editing the amount or the charity keeps the original `pledgedAt`. It dates which weeks
        // the pledge governs, and changing the recipient should not quietly postpone that.
        const existing: IHabitPledge | null = resolved.member.pledge || null;
        const pledge: IHabitPledge = {
            amount: Number(amount),
            charityKey,
            pledgedAt: existing?.pledgedAt || new Date().toISOString(),
        };

        const updated = await Store.pactMembers.setPledge(id, userId, pledge);
        return res.status(200).send({ pactId: id, pledge: updated?.pledge ?? pledge });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

// Clearing takes effect for the week in progress: the verdict reads the pledge at the moment the
// week closes, so a pledge removed on Sunday evening is never judged.
const clearPactPledge: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);
    const { id } = req.params;

    try {
        const resolved = await resolvePledgeablePact(req, res);
        if (!resolved) {
            return undefined;
        }

        await Store.pactMembers.setPledge(id, userId, null);
        return res.status(200).send({ pactId: id, pledge: null });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

// "Done, I gave": the member answers for a week the verdict recorded as missed. Self-reported, and
// the only proof is that they said so. The miss row is the permission: it exists only for the
// caller's own week, so it needs no active pact. A pact often ends the day its last week is judged.
const honourPactPledge: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;
    const { weekStartDate } = req.body || {};

    try {
        const miss = isDateString(weekStartDate)
            ? await Store.pledgeMisses.honour(id, userId, weekStartDate)
            : undefined;
        if (!miss) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.pledgeMissNotFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            });
        }

        return res.status(200).send({ pactId: id, miss: toPledgeMiss(miss) });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

const deletePact: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;

    return Store.pacts.delete(id, userId)
        .then((deleted) => {
            if (!deleted) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.pacts.cannotDelete'),
                    statusCode: 403,
                });
            }
            return res.status(200).send({ deleted: true });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' }));
};

// NUDGE — resend the invite notification to partners who haven't responded to
// a pending pact. Only the creator can nudge, and each partner is rate-limited
// to one nudge per NUDGE_COOLDOWN_MS (7 days). The response includes a
// per-partner `nudgeResults` list so the client can surface which partners were
// re-nudged and which are still in cooldown (with `nextNudgeAvailableAt`).
const nudgePact: RequestHandler = async (req: any, res: any) => {
    const {
        locale,
        userId,
        userName,
        authorization,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const { id } = req.params;

    const pact = await Store.pacts.getById(id);
    if (!pact) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    if (pact.creatorUserId !== userId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.nudgeCreatorOnly'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    if (pact.status !== 'pending') {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.nudgeNotPending'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    // Find pending partner members to nudge
    const members = await Store.pactMembers.getByPactId(id);
    const pendingPartners = members.filter(
        (m: any) => m.role === 'partner' && m.status === 'pending',
    );

    if (pendingPartners.length === 0) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.nudgeNoPendingPartners'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    const habitGoal = await Store.habitGoals.getById(pact.habitGoalId);
    const habitName = habitGoal?.name || 'your habit';

    const settledOutcomes = await Promise.allSettled<INudgeOutcome>(
        pendingPartners.map(async (partner: any) => {
            const cooldownOutcome = getCooldownOutcome(partner.userId, partner.nudgedAt);
            if (cooldownOutcome) {
                return cooldownOutcome;
            }

            // Re-dispatch invitation via the same channel as the original invite.
            // A throw here used to be swallowed into `{ isOnBrand: true }`, which pushed the
            // partner down the on-brand path and then marked them nudged — reporting success
            // and burning the 7-day cooldown on a nudge that failed.
            const dispatchResult = await dispatchPactInvitation({
                pactMemberId: partner.id,
                partnerUserId: partner.userId,
                fromUserName: userName,
                habitName,
                brandVariation,
                whiteLabelOrigin,
                locale,
                isActorTestAccount: isTestAccount(req.headers),
            }).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Error dispatching pact nudge'],
                    traceArgs: { 'error.message': err?.message },
                });
                return null;
            });

            const outcome = classifyDispatchResult(partner.userId, dispatchResult);

            if (!outcome.nudged) {
                // Nothing went out, so the cooldown must not start — otherwise a partner with no
                // reachable channel locks the creator out for a week for no benefit.
                return outcome;
            }

            if (dispatchResult?.isOnBrand) {
                // Partner is on Habits — send brand-scoped push
                sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
                    authorization,
                    locale,
                    toUserId: partner.userId,
                    type: PushNotifications.Types.pactNudge,
                    whiteLabelOrigin,
                    brandVariation,
                    partnerName: userName,
                    pactId: pact.id,
                    habitName,
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error sending pact nudge push notification'],
                        traceArgs: { 'error.message': err?.message },
                    });
                });
            }

            await Store.pactMembers.markNudged(id, partner.userId);
            return outcome;
        }),
    );

    // Flatten settled results into a clean per-partner outcome list. A rejected
    // entry means the dispatch/markNudged chain threw for that partner.
    const nudgeResults = flattenNudgeOutcomes(
        settledOutcomes,
        pendingPartners.map((partner: any) => partner.userId),
    );

    logSpan({
        level: 'info',
        messageOrigin: 'API_SERVER',
        messages: ['Pact nudge dispatched'],
        traceArgs: { pactId: id, results: JSON.stringify(nudgeResults) },
    });

    // Return the updated pact (with habit-goal detail fields, matching the
    // get-details / accept response shape) plus refreshed members and the
    // per-partner nudge outcomes.
    const [updatedPact, updatedMembers] = await Promise.all([
        Store.pacts.getByIdWithDetails(id),
        Store.pactMembers.getByPactId(id),
    ]);
    const hydratedPact = await attachMemberStatsToPact({ ...updatedPact, members: updatedMembers });
    return res.status(200).send({ ...hydratedPact, nudgeResults });
};

export {
    createPact,
    bulkInvitePact,
    getPact,
    getUserPacts,
    getActivePacts,
    getPendingInvites,
    nudgePact,
    acceptPact,
    claimPactInvite,
    createPactLinkSeat,
    declinePact,
    abandonPact,
    completePact,
    renewPact,
    addPactMembers,
    removePactMember,
    handOverPact,
    continueSoloPact,
    setPactPledge,
    clearPactPledge,
    honourPactPledge,
    deletePact,
};
