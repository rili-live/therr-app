import { RequestHandler } from 'express';
import {
    ErrorCodes, HabitGoalType, HABIT_CHECKIN_THOUGHT_CATEGORY, MetricNames, PushNotifications, parseSavingsAmount,
    hasHabitsPremiumEntitlement,
} from 'therr-js-utilities/constants';
import { getBrandContext, isTestAccount, parseHeaders } from 'therr-js-utilities/http';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../store';
import type { IStreakDayHistory, IStreakUndoSnapshot } from '../store/StreaksStore';
import UserDailyStreaksStore from '../store/UserDailyStreaksStore';
import handleHttpError from '../utilities/handleHttpError';
import translate from '../utilities/translator';
import sendEmailAndOrPushNotification from '../utilities/sendEmailAndOrPushNotification';
import enqueueNotification from '../utilities/enqueueNotification';
import { resolveUserDisplayName } from '../utilities/notificationNames';
import { createHabitNotificationPreferenceResolver } from '../utilities/habitNotificationPreferences';
import {
    checkMilestoneReached,
    isComebackStart,
    isPhoenixMoment,
    normalizeDateString,
} from '../utilities/streakHelpers';
import {
    Cadence,
    getCadence,
    getCadenceEffectiveFrom,
    getRunStartedOn,
    getStreakJudgedFrom,
    getWeeklyTarget,
    addFrozenDates,
    countMissedPeriods,
} from '../utilities/habitCadence';
import { isActivePactParticipant, shouldExpirePact } from '../utilities/pactHelpers';
import { computeNextPactStreak, hasReachedMajority } from '../utilities/pactStreak';
import {
    canReadProofs,
    filterProofsForViewer,
    resolveProofAccess,
    serializeProofs,
} from '../utilities/checkinProofs';
import { isOwnMediaPath } from '../utilities/drops';
import { SAVINGS_AMOUNT_ERROR_KEYS } from '../utilities/savingsProgress';
import { evaluateSavingsAfterCheckin } from './helpers/savings';
import moderateProofs from '../utilities/moderateProofs';
import { copyProofToPublicBucket, deleteSharedCheckinPublicObject } from '../utilities/shareCheckinMedia';
import { createReactions } from '../api/reactions';
import { checkIsMediaSafeForWork } from './helpers';
import recordFunnelMetric from '../utilities/recordFunnelMetric';
import { evaluateReferralRewardsAfterCheckin } from './helpers/referralReward';
import { getTaggedUsers, notifyTaggedUsers } from './helpers/mentionNotifications';
import { resolvePactPartnerIds } from './helpers/pactPartners';
import { checkHabitCapacity } from './helpers/habitCapacity';
import { describeSoloGrace, SOLO_GRACE_DAYS, SOLO_GRACE_KEEP_INVITE_COUNT } from './helpers/soloHabitAccess';
import {
    awardStreakAchievement,
    awardConsistencyAchievement,
    awardResilienceComebackAchievement,
    awardAccountabilityWingAchievement,
    scanMultiHabitConsistency,
    headersForOtherUser,
} from './helpers/awardHabitAchievements';
import { awardLeaderboardPoints } from './helpers/leaderboards';
import { IClaimCheckinXpParams } from '../store/CheckinXpAwardsStore';
import { endPauseOnCheckin, loadExcusedDatesForHabit } from './helpers/habitPause';
import { loadDaysWonAsMember } from './helpers/pactCover';
import { IHabitPauseRow } from '../utilities/habitPause';
import {
    checkinProofXp,
    LeaderboardXpValues,
    openPactCheckinBonusXp,
    weeklyQuotaBonus,
} from '../utilities/leaderboardHelpers';
import {
    addDays,
    daysBetween,
    MAX_BACKDATE_DAYS,
    getLocalDate,
    getWeekStart,
    resolveCheckinHabitDate,
    resolveCheckinLocalDate,
    resolveCheckinTimeZone,
} from '../utilities/dailyStreak';
import {
    evaluateDailyStreak,
    rewindDailyStreak,
    getDailyStreakView,
    onCheckinCompleted,
    onCheckinDeleted,
    IDailyStreakView,
} from './helpers/dailyStreak';
import {
    getMaxFreezes, mayBePlus, planShieldRefill, STREAK_REPAIR_WINDOW_MS,
} from '../utilities/streakShield';
import { isValidTimeZone } from '../utilities/localReminderSchedule';

// CREATE
/**
 * Pay check-in XP once per (user, habit, kind, period) (#3482).
 *
 * The award is claimed in `habits.checkin_xp_awards` before it is paid, and the claim outlives
 * the check-in. So a check-in that is undone and redone pays nothing the second time. This
 * matters for a day before the streak's last completion: the streak guard does not recognise
 * that redo, because a backdated check-in never moves `lastCompletedDate`.
 *
 * Fire-and-forget, like the award it wraps: the check-in response never waits on XP. A failed
 * claim pays nothing (the same choice the proof XP claim makes), so a database blip can't reopen the
 * replay.
 */
const claimAndAwardCheckinXp = (
    headers: any,
    params: Omit<IClaimCheckinXpParams, 'brandVariation'> & { brandVariation?: string },
    label: string,
): Promise<void> => Store.checkinXpAwards
    .claim({ ...params, brandVariation: params.brandVariation || 'habits' })
    .then((claimed) => {
        if (claimed) {
            awardLeaderboardPoints(headers, params.xp, label);
        }
    })
    .catch((err) => {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Failed to claim check-in XP'],
            traceArgs: {
                'error.message': err?.message,
                'checkin.id': params.checkinId,
                'checkinXp.kind': params.kind,
            },
        });
    });

const toDateStringOrNull = (value?: string | Date | null): string | null => (value ? normalizeDateString(value) : null);

/** The streak as this check-in found it, for `HabitCheckinsStore.undo` to put back. */
const toUndoSnapshot = (streak: any): IStreakUndoSnapshot => ({
    currentStreak: Number(streak.currentStreak) || 0,
    currentStreakStartDate: toDateStringOrNull(streak.currentStreakStartDate),
    lastCompletedDate: toDateStringOrNull(streak.lastCompletedDate),
    longestStreak: Number(streak.longestStreak) || 0,
    longestStreakStartDate: toDateStringOrNull(streak.longestStreakStartDate),
    longestStreakEndDate: toDateStringOrNull(streak.longestStreakEndDate),
    graceDaysUsed: Number(streak.graceDaysUsed) || 0,
});

/**
 * Shared pact streak. A check-in may be the one that pushes a pact's
 * active members to a majority for today — if so, credit the day once and
 * advance the group's streak. Evaluated on every qualifying check-in (not
 * just the majority-crossing one) because whichever member's check-in
 * crosses the threshold cannot be known in advance; the ledger's UNIQUE
 * (pactId, streakDate) makes the credit idempotent, so only the first one
 * through advances the streak and the rest no-op.
 *
 * Deliberately NOT gated on the day being required by the cadence. Under a
 * weekly quota a well-run week has no required days at all — the target is
 * met before skipping could endanger it — so gating the credit that way
 * would stop a 4x/week pact ever winning a day. A day the majority showed
 * up is a day the group earned, whatever the schedule said about it;
 * whether that adds up to an unbroken streak is `computeNextPactStreak`'s
 * question, and it asks it in weeks.
 *
 * A failure is logged and swallowed, so it never fails the check-in.
 */
const creditPactDays = async ({
    pacts, habitGoalId, checkinDate, cadence, cadenceEffectiveFrom, timeZone,
}: {
    pacts: any[];
    habitGoalId: string;
    checkinDate: string;
    cadence: Cadence;
    cadenceEffectiveFrom: string | null;
    timeZone: string;
}): Promise<void> => {
    await Promise.all(pacts.map(async (p: any) => {
        const [activeMemberCount, completedTodayCount] = await Promise.all([
            Store.pactMembers.countActiveByPactId(p.id),
            Store.habitCheckins.countCompletedActiveMembersForPact(p.id, habitGoalId, checkinDate),
        ]);

        if (!hasReachedMajority(completedTodayCount, activeMemberCount)) {
            return;
        }

        const isBeforeLastPactDay = !!p.lastPactStreakDate
            && checkinDate < normalizeDateString(p.lastPactStreakDate);
        const credited = await Store.pactStreakDays.create({
            pactId: p.id,
            streakDate: checkinDate,
            activeMemberCount,
            completedCount: completedTodayCount,
            // What an undo puts back. Left out for a day that will not move the streak.
            ...(isBeforeLastPactDay ? {} : {
                previousStreak: {
                    currentPactStreak: Number(p.currentPactStreak) || 0,
                    longestPactStreak: Number(p.longestPactStreak) || 0,
                    lastPactStreakDate: toDateStringOrNull(p.lastPactStreakDate),
                },
            }),
        });
        // Someone else already won the day for this pact — nothing to advance.
        if (!credited) {
            return;
        }

        // A day before the pact streak's last credited one is recorded in the
        // ledger (it still covers members on that day) but cannot advance the
        // streak, and writing it would move `lastPactStreakDate` backwards — the
        // next day the group wins would then read a phantom gap and reset to 1.
        if (isBeforeLastPactDay) {
            return;
        }

        // A quota's verdict on a closed week needs that week's credited days, not
        // just the gap's endpoints. Fetched only for that cadence — daily and
        // fixed-weekday pacts decide from the endpoints and should not pay for a
        // query on every check-in that wins a day.
        const creditedDates = cadence.kind === 'weeklyQuota' && p.lastPactStreakDate
            ? await Store.pactStreakDays.getCreditedDatesForPacts(
                [p.id],
                getWeekStart(normalizeDateString(p.lastPactStreakDate)),
                checkinDate,
            ).catch(() => new Set<string>())
            : undefined;

        const nextPactStreak = computeNextPactStreak({
            lastPactStreakDate: p.lastPactStreakDate,
            currentPactStreak: p.currentPactStreak || 0,
            streakDate: checkinDate,
            cadence,
            creditedDates,
            cadenceEffectiveFrom,
            pactStartDate: p.startDate ? getLocalDate(timeZone, new Date(p.startDate)) : null,
        });
        await Store.pacts.updatePactStreak(p.id, {
            currentPactStreak: nextPactStreak,
            longestPactStreak: Math.max(nextPactStreak, Number(p.longestPactStreak) || 0),
            lastPactStreakDate: checkinDate,
        });
    })).catch((err) => {
        // Best-effort: the personal check-in has already committed and been
        // credited. A failure computing the shared streak must not fail the
        // check-in. Another member's check-in that day evaluates it again; saving
        // this one again does not.
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Error evaluating shared pact streak'],
            traceArgs: { 'error.message': err?.message, habitGoalId },
        });
    });
};

const createCheckin: RequestHandler = async (req: any, res: any) => {
    const {
        locale,
        userId,
        userName,
        authorization,
        whiteLabelOrigin,
        brandVariation,
        userAccessLevels,
    } = parseHeaders(req.headers);

    const {
        pactId,
        habitGoalId,
        scheduledDate,
        status,
        notes,
        selfRating,
        difficultyRating,
        proofMedias,
        // Sent as true only by app builds that tell the user their pact will see the photo
        // (#3160). Anything else, including an older build that never sends it, keeps the proof
        // owner-only.
        proofsVisibleToPact,
        // The device's IANA zone and, optionally, the calendar day the client believes it is
        // checking in for. Both only ever refine `localDate` — see resolveCheckinLocalDate.
        timeZone: deviceTimezone,
        localDate: requestedLocalDate,
    } = req.body;

    // Paths come from the client: one outside the caller's own upload prefix is dropped, like an
    // unresolvable path in maps-service `createMediaUrls`, and never counts as proof.
    const ownProofMedias = (Array.isArray(proofMedias) ? proofMedias : [])
        .filter((m: any) => isOwnMediaPath(m?.path, userId));
    const hasProof = ownProofMedias.length > 0;

    // How much this check-in put away, on a savings habit.
    //
    // Parsed through the shared isomorphic parser rather than `Number()` because this
    // endpoint has two callers with very different input hygiene: the check-in form,
    // which sends a number, and the notification quick-reply, which sends whatever the
    // user typed into a system text field ("$20", "20,00", " 20 "). See
    // `parseSavingsAmount`.
    //
    // Three states, and they are not interchangeable:
    //   - key absent          → undefined → the upsert leaves any existing amount alone,
    //                           which is what an "add a note" edit must do.
    //   - key present, empty  → null      → clear a previously recorded amount.
    //   - key present, valued → the amount.
    let savedAmount: number | null | undefined;
    if ('savedAmount' in req.body) {
        if (req.body.savedAmount === null || req.body.savedAmount === '') {
            savedAmount = null;
        } else {
            const parsedAmount = parseSavingsAmount(req.body.savedAmount);
            if (parsedAmount.error) {
                return handleHttpError({
                    res,
                    message: translate(locale, SAVINGS_AMOUNT_ERROR_KEYS[parsedAmount.error]),
                    statusCode: 400,
                    errorCode: ErrorCodes.BAD_REQUEST,
                });
            }
            savedAmount = parsedAmount.amount ?? null;
        }
    }

    if (!habitGoalId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habitCheckins.habitGoalRequired'),
            statusCode: 400,
        });
    }

    // Verify the habit goal exists and is one this person may use. A check-in starts tracking it.
    const habitGoal = await Store.habitGoals.getByIdForUser(habitGoalId, userId);
    if (!habitGoal) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habits.habitGoalNotFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    // The habit's cadence, resolved once and used by every streak decision below — the personal
    // streak's gap handling, the pact streak's, and the quota bonus. `cadenceEffectiveFrom` is
    // what keeps a cadence change (or the one-time grandfathering of habits that were already
    // non-daily) from retroactively re-judging days lived under the previous rules.
    const cadence = getCadence(habitGoal);
    const cadenceEffectiveFrom = getCadenceEffectiveFrom(habitGoal);

    // Resolve which pacts this check-in counts toward.
    //
    // Clients log a check-in against a habit goal, never a pact — the pact is
    // a property of the goal — so an explicit `pactId` is the exception. Until
    // this resolution existed nothing downstream of it ever ran: check-in rows
    // were written with a null pactId (leaving GET /pacts/:pactId/checkins
    // permanently empty), partners were never told their accountability
    // partner checked in, and mid-pact Wing Person credit never landed.
    let pacts: any[] = [];
    if (pactId) {
        const requestedPact = await Store.pacts.getById(pactId);
        if (!requestedPact) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.notFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            });
        }

        // Authorize via pact_members as well: a group pact has no
        // partnerUserId, so its invitees would otherwise be refused a check-in
        // on their own pact.
        const membership = await Store.pactMembers.getByPactAndUser(pactId, userId);
        const isParticipant = isActivePactParticipant(requestedPact, membership, userId);
        const isRunning = requestedPact.status === 'active'
            && !shouldExpirePact(requestedPact.status, requestedPact.endDate ?? null);
        if (isParticipant && isRunning) {
            pacts = [requestedPact];
        } else if (isParticipant || membership) {
            // The pact is over, or they have left it, or not joined it yet. The app sends the pact of
            // the push that was tapped, and a reminder can outlive both. The habit is still theirs, so
            // the check-in counts for whichever pacts they are in now, and not for this one.
            pacts = await Store.pacts.getActiveByUserAndHabitGoal(userId, habitGoalId);
        } else {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.notParticipant'),
                statusCode: 403,
                errorCode: ErrorCodes.NOT_PERMITTED,
            });
        }
    } else {
        pacts = await Store.pacts.getActiveByUserAndHabitGoal(userId, habitGoalId);
    }

    // `habit_checkins.pactId` is singular. When a goal backs several active
    // pacts the row is attributed to the earliest-started one (the store
    // orders by startDate); every pact is still credited below.
    const attributedPactId = pacts[0]?.id;

    // Make sure the habit is registered as tracked. Every deliberate entry
    // point already does this, so in practice the row exists — but a check-in
    // is proof the user is tracking the habit, and a habit that is being
    // checked into while missing from `user_habits` would be invisible on the
    // dashboard and uncounted by the free-tier cap. getOrCreate will not
    // resurrect a row the user archived.
    //
    // Creating that row takes a habit slot, so it is gated like every other
    // entry point. "In practice the row exists" did not hold: the pact wizard
    // creates the goal before the pact, so a pact refused at the cap left a
    // goal with no tracking row, the dashboard listed it anyway, and checking
    // into it here quietly started a sixth habit. A goal backing an active
    // pact is exempt — that slot was paid for when the pact was created or
    // accepted, and refusing a partner's check-in would break the pact.
    //
    // Judged per pact rather than on `pacts.length`: an explicit `pactId` is
    // only checked for participation above, so any pact the user was ever in —
    // ended, or for a different goal — would otherwise switch the gate off for
    // every untracked goal.
    const backsActivePact = pacts.some((p) => p.status === 'active' && p.habitGoalId === habitGoalId);
    // Set when the solo grace has ended without an invite but the check-in is accepted on a live
    // streak; echoed on the 201 so the client can ask for the invite after the celebration.
    let lockedSoloGrace: ReturnType<typeof describeSoloGrace> = null;

    if (!backsActivePact) {
        const existingTracking = await Store.userHabits.getByUserAndHabit(userId, habitGoalId);

        if (!existingTracking) {
            const denial = await checkHabitCapacity({ userId, brandVariation, locale });

            if (denial) {
                return res.status(402).send(denial);
            }
        }

        // The first-habit solo grace (helpers/soloHabitAccess.ts): free for SOLO_GRACE_DAYS, then
        // kept by one sent invite (or a shared invite link). Only a row the grace was spent on is
        // ever judged here, and only once the window has passed, so the invite count is read just
        // for that case. A pact on this goal going active (above) lifts it too, and so does a paid
        // entitlement: the invite requirement is a free-tier limit, so a user who spent the grace
        // and then bought the founder unlock or premium must not be locked out of their own streak.
        //
        // A soft lock since #3267. The hard 403 on day 8 hit exactly the users who had built a
        // week-long streak, on their first tap of week 2, with no warning. Now a check-in that keeps
        // a live streak going is accepted and the 201 carries `soloGrace` so the client asks for an
        // invite after the win. Only a habit with no streak left to keep is still refused, and the
        // real gate stays on starting a second solo habit (HABITS_SOLO_UNLOCK_INVITE_COUNT).
        if (existingTracking && describeSoloGrace(existingTracking, SOLO_GRACE_KEEP_INVITE_COUNT)?.hasEnded) {
            const invitedCount = await Store.pactMembers.countDistinctInvitedByCreator(userId);
            const soloGrace = describeSoloGrace(existingTracking, invitedCount);
            // Read only once the habit would otherwise lock, so ordinary check-ins pay nothing.
            const isEntitled = soloGrace?.isLocked
                ? await Store.users.findUser({ id: userId }, ['accessLevels'])
                    .then(([requester]) => hasHabitsPremiumEntitlement(requester?.accessLevels as string[] | undefined))
                : false;

            if (soloGrace?.isLocked && !isEntitled) {
                const existingStreak = await Store.streaks.getByUserAndHabit(userId, habitGoalId);
                const hasLiveStreak = (existingStreak?.currentStreak || 0) > 0;

                if (!hasLiveStreak) {
                    return res.status(403).send({
                        error: 'solo-grace-ended',
                        message: translate(locale, 'errorMessages.habits.soloGraceEnded', {
                            days: SOLO_GRACE_DAYS,
                            required: SOLO_GRACE_KEEP_INVITE_COUNT,
                        }),
                        habitGoalId,
                        invitedCount,
                        requiredCount: SOLO_GRACE_KEEP_INVITE_COUNT,
                        soloGrace,
                    });
                }

                lockedSoloGrace = soloGrace;
            }
        }
    }

    const trackedHabit = await Store.userHabits.getOrCreate(userId, habitGoalId);

    // The user's own calendar day for this check-in. Both dates are now resolved in the user's
    // zone: `scheduledDate` is the habit day the per-habit streak counts, `localDate` is what
    // the app-level daily streak reads. "Check in before midnight" means the user's midnight
    // for both. See utilities/dailyStreak.ts.
    const [checkinUser] = await Store.users.getUserById(userId, ['id', 'settingsTimezone']).catch(() => [] as any[]);
    const timeZone = resolveCheckinTimeZone(checkinUser?.settingsTimezone, deviceTimezone);

    const habitStartedOn = trackedHabit?.startedAt ? getLocalDate(timeZone, new Date(trackedHabit.startedAt)) : null;

    // Push registration is the only other writer of `settingsTimezone`, so an account with no
    // push token would otherwise stay on the America/Chicago fallback for the weekly recap,
    // digest scheduling and league close (#3291). Save the device zone once, in the
    // background; the store's conditional UPDATE never overwrites a saved zone.
    if (checkinUser && !isValidTimeZone(checkinUser.settingsTimezone) && isValidTimeZone(deviceTimezone)) {
        Store.users.setTimezoneIfUnset(userId, deviceTimezone.trim()).catch((err) => logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Failed to save the device timezone at check-in'],
            traceArgs: { 'error.message': err?.message, 'user.id': userId },
        }));
    }

    const todayLocal = getLocalDate(timeZone);
    const checkinDate = resolveCheckinHabitDate({ requestedDate: scheduledDate, timeZone });
    const localDate = resolveCheckinLocalDate({
        scheduledDate: checkinDate,
        requestedLocalDate,
        timeZone,
    });

    // Create or update the checkin
    // Set while this request holds the check-in's streak-credit claim but has not yet written
    // the streak it stands for; see the `.catch` at the end of the chain (#3325).
    let heldStreakClaimId: string | null = null;
    // A pause this request ended, until the streak is credited. A failure before that opens it again.
    let pauseToReopenOnFailure: IHabitPauseRow | null = null;

    return Store.habitCheckins.createOrUpdate({
        userId,
        pactId: attributedPactId,
        habitGoalId,
        scheduledDate: checkinDate,
        localDate,
        status: status || 'completed',
        completedAt: status === 'completed' ? new Date() : undefined,
        notes,
        selfRating,
        difficultyRating,
        // Only ever raised here. A later save that carries no media (adding a note to a
        // check-in that already has a photo) must not write false over the row: the proof
        // rows are untouched on that path, and a false flag hides them from the day view
        // and drops the photo from the check-in's proof XP. Knex leaves an undefined key
        // out of the merge.
        hasProof: hasProof || undefined,
        savedAmount,
    })
        .then(async (checkin) => {
            // Persist any attached proofs
            if (hasProof) {
                await Store.proofs.deleteByCheckinId(checkin.id);
                const createdProofs = await Store.proofs.createMany(
                    ownProofMedias
                        .map((m: any) => ({
                            userId,
                            checkinId: checkin.id,
                            habitGoalId,
                            pactId: attributedPactId,
                            mediaType: m.type === 'video' ? 'video' : 'image',
                            mediaPath: m.path,
                            thumbnailPath: isOwnMediaPath(m.thumbnailPath, userId) ? m.thumbnailPath : undefined,
                            fileSizeBytes: m.fileSizeBytes,
                            durationSeconds: m.durationSeconds,
                            // Meaningless without a pact to share it with.
                            isVisibleToPact: proofsVisibleToPact === true && !!attributedPactId,
                        })),
                );

                // Fire-and-forget: the check-in commits on the first tap and must not
                // wait on a third-party content check, nor fail when it is down. See
                // `utilities/moderateProofs` for why this is not awaited.
                moderateProofs(createdProofs).catch((err) => logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['proof moderation dispatch failed'],
                    traceArgs: {
                        'error.message': err?.message,
                        'checkin.id': checkin.id,
                    },
                }));
            }

            // Bonus XP for proof — a note, a photo, or both. Decided before the streak work and
            // outside its first-completion gate, because proof usually arrives on a later save
            // of the same row (the "add a note or photo" screen), which takes the same-day
            // branch below. Claimed per (habit, day) in the check-in XP ledger, which pays only
            // what that day has not been paid yet. So re-saves, remove-then-re-add, and a check-in
            // that is undone and redone earn nothing (#3514). The ledger row outlives the deleted
            // check-in; `habit_checkins.proofXpAwarded` did not. Reported back so the client's toast
            // can say what the proof was worth.
            const proofXpTotal = checkinProofXp(checkin);
            const proofXpEarned = proofXpTotal <= 0 ? 0 : await Store.checkinXpAwards
                .claimUpTo({
                    userId,
                    habitGoalId,
                    brandVariation: brandVariation || 'habits',
                    kind: 'proof',
                    periodKey: checkinDate,
                    checkinId: checkin.id,
                    xp: proofXpTotal,
                }, checkin.proofXpAwarded)
                .catch((err) => {
                    logSpan({
                        level: 'warn',
                        messageOrigin: 'API_SERVER',
                        messages: ['Failed to claim check-in proof XP'],
                        traceArgs: { 'error.message': err?.message, 'checkin.id': checkin.id },
                    });
                    return 0;
                });
            if (proofXpEarned > 0) {
                awardLeaderboardPoints(req.headers, proofXpEarned, `habit-checkin-proof:${checkin.id}`);
            }

            // Freeze accounting for this request. Reported back on the 201 so
            // the client can confirm in-app rather than leaving the user to
            // infer from an unchanged streak number that something caught them.
            let graceDaysConsumed = 0;
            let streakSavedByFreeze = 0;
            // Set when this check-in found a gap the freezes could not cover and reset the
            // streak. The moment a user learns a run is gone is the moment Streak Shield's
            // 48 h repair (a Plus perk, `POST /streaks/:id/repair`) is worth offering, and
            // nothing else tells the client a repairable break exists.
            let streakBroken: { streakId: string; streakBefore: number; repairableUntil: string } | null = null;
            // The app-level daily streak as of this check-in, so the client can run its
            // celebration without a second round trip. Null when nothing about the daily
            // streak could have moved (a pending/skipped check-in).
            let dailyStreak: IDailyStreakView | null = null;
            // Set when this check-in ended a pause on the habit, so the client can say so and an undo
            // can open it again.
            let endedPause: IHabitPauseRow | null = null;

            // If completed, update streak
            if (checkin.status === 'completed') {
                let streak = await Store.streaks.getOrCreate(userId, habitGoalId, attributedPactId);
                const lastCompletedStr = streak.lastCompletedDate
                    ? normalizeDateString(streak.lastCompletedDate)
                    : null;

                // Re-submission of a check-in the streak has already credited (createOrUpdate
                // updated the existing row): incrementing again would double-count it, and
                // history/achievements/partner pushes already fired. Proofs and notes were
                // still updated above.
                //
                // Judged on the row's own `contributedToStreak` as well as on the streak's last
                // date. The date alone only recognises the *latest* day: re-saving an older
                // check-in (a note added to yesterday after checking in today, or a retried
                // request landing late) used to run the whole credit path again — +1 streak,
                // `lastCompletedDate` moved backwards, and the next check-in then saw a
                // phantom gap that spent a freeze or reset the streak.
                //
                // Both of those are reads, and two concurrent requests for the same check-in
                // pass them together (#3284). So the credit is then *claimed* atomically —
                // `contributedToStreak` false → true in one UPDATE — before anything is
                // credited, and the loser takes this resubmission branch. The claim used to be
                // the last write of the credit path, ~30 awaits after the reads.
                let alreadyCredited = lastCompletedStr === checkinDate || !!checkin.contributedToStreak;
                if (!alreadyCredited) {
                    alreadyCredited = !(await Store.habitCheckins.claimStreakContribution(checkin.id));
                    // Held until the streak write below resolves. A throw before then is
                    // released in the `.catch` (#3325): otherwise the row says credited, the
                    // streak never moved, and every retry takes this resubmission branch.
                    if (!alreadyCredited) {
                        heldStreakClaimId = checkin.id;
                    }
                }
                if (alreadyCredited) {
                    // A new row for a day the streak already holds: the first check-in was undone
                    // and the streak could not be put back. Undoing re-opened the daily streak's
                    // day, so it has to be credited again or the day is lost. The claim keeps this
                    // to one request, and a row that was only edited has already been claimed.
                    const isRedoOfCreditedDay = !checkin.contributedToStreak
                        && lastCompletedStr === checkinDate
                        && await Store.habitCheckins.claimStreakContribution(checkin.id).catch(() => false);
                    if (isRedoOfCreditedDay) {
                        if (checkinDate === todayLocal) {
                            endedPause = await endPauseOnCheckin(userId, habitGoalId, todayLocal);
                        }
                        await onCheckinCompleted({
                            userId, localDate, today: todayLocal, headers: req.headers, isRedo: true,
                        }).catch((err) => logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['Failed to restore the daily streak after a redone check-in'],
                            traceArgs: { 'error.message': err?.message, 'user.id': userId, 'checkin.id': checkin.id },
                        }));
                        // The undo took back the day the first check-in won for a pact as well (#3814).
                        await creditPactDays({
                            pacts, habitGoalId, checkinDate, cadence, cadenceEffectiveFrom, timeZone,
                        });
                    }

                    // Otherwise the daily streak was credited by the check-in this one updated, so
                    // it is read rather than re-driven — but it is still returned, since this is
                    // the response the "add a note or photo" save renders from.
                    const existingView = await getDailyStreakView(userId, todayLocal).catch(() => null);

                    // Savings is re-evaluated on this path and not skipped with the rest.
                    // This *is* the "add the details afterwards" path: someone who tapped
                    // Check In this morning and comes back at night to record what they put
                    // away lands here, with the amount already written by the upsert above.
                    // Skipping it would leave the money recorded and the target unnoticed
                    // until the next day's check-in — the goal silently reached late.
                    //
                    // Unlike the streak work this is safe to repeat: it derives totals from
                    // the rows rather than incrementing anything, and completion is guarded
                    // on the pact still being active.
                    const resubmitSavings = await evaluateSavingsAfterCheckin({
                        goal: habitGoal,
                        pacts,
                        userId,
                        brandVariation,
                        locale,
                        whiteLabelOrigin,
                    });

                    return res.status(201).send({
                        ...checkin,
                        proofXpEarned,
                        dailyStreak: existingView,
                        ...(endedPause ? { endedPause: true } : {}),
                        ...(lockedSoloGrace ? { soloGrace: lockedSoloGrace } : {}),
                        ...(resubmitSavings ? {
                            savingsProgress: resubmitSavings.progress,
                            completedPactIds: resubmitSavings.completedPactIds,
                        } : {}),
                    });
                }

                // A check-in today on a paused habit means the user is back: end the pause before
                // anything below reads it (the notification switches read a paused habit as muted).
                // The pause's own days stay excused; today, the day they came back, counts.
                //
                // Only the request that won the claim does this, because it is the one that records
                // the pause for an undo. Adding a note to a check-in made before the pause says
                // nothing about being back, and leaves the habit paused.
                if (checkinDate === todayLocal) {
                    endedPause = await endPauseOnCheckin(userId, habitGoalId, todayLocal);
                    pauseToReopenOnFailure = endedPause;
                }

                // This habit's notification switches, for the sends below. One
                // resolver for the request, so the streak notifications and the
                // partner fan-out share a single read per (user, habit) pair.
                // Fails open — everything on — if the row cannot be read; see
                // `utilities/habitNotificationPreferences`.
                const notificationPrefs = createHabitNotificationPreferenceResolver();
                const ownPrefs = await notificationPrefs.get(userId, habitGoalId);

                // First completion for this habit+date: this request won the claim above, so
                // re-submitted or concurrent check-ins (edits, added proofs, retries) never
                // double-award XP.
                const isFirstCompletionForDate = true;

                // A first completion for a day *before* the streak's last one — a backdated
                // check-in, or a queued request delivered after a later day's. It counts as a
                // check-in (XP, pact stats, the daily streak), but it cannot extend a run that
                // already ends later, and crediting it would move `lastCompletedDate` backwards.
                // The per-habit streak is left exactly as it was.
                const isBeforeLastCompletion = Boolean(lastCompletedStr) && checkinDate < (lastCompletedStr as string);
                if (isFirstCompletionForDate) {
                    // Direct XP hook — base XP for every completed check-in, independent of the
                    // achievement ladder. Streak/consistency achievements below add their own
                    // XP on top when they progress (bonus stacking is intentional, and their
                    // milestone-rung gating means they don't fire on every check-in).
                    //
                    // Claimed per (habit, day) before it is paid, so a check-in that is undone and
                    // redone pays once (#3482). See `claimAndAwardCheckinXp`.
                    const xpAward = {
                        userId,
                        habitGoalId,
                        brandVariation,
                        checkinId: checkin.id,
                    };
                    claimAndAwardCheckinXp(req.headers, {
                        ...xpAward, kind: 'checkin', periodKey: checkinDate, xp: LeaderboardXpValues.habitCheckin,
                    }, 'habit-checkin');

                    // More for showing up in an open pact someone else has joined — once per day's
                    // first completion however many open pacts it counts toward.
                    const openPactBonus = openPactCheckinBonusXp(pacts);
                    if (openPactBonus > 0) {
                        claimAndAwardCheckinXp(req.headers, {
                            ...xpAward, kind: 'open-pact', periodKey: checkinDate, xp: openPactBonus,
                        }, `open-pact-checkin:${checkin.id}`);
                    }

                    // The check-in that discharges a week's quota earns the cadence bonus, which
                    // exists so a fully-honoured 4x/week commitment can place against a daily
                    // one. Awarded here rather than at week close because this moment is unique
                    // per week — the tally crosses the target exactly once — and re-submissions
                    // of the same day already returned above.
                    //
                    // Zero for a daily habit, so nothing about an existing user's XP changes.
                    const quotaBonus = weeklyQuotaBonus(getWeeklyTarget(cadence));
                    if (quotaBonus > 0) {
                        const weekStart = getWeekStart(checkinDate);
                        const weekRows = await Store.habitCheckins.getByUserAndDateRange(
                            userId,
                            weekStart,
                            checkinDate,
                            habitGoalId,
                        ).catch(() => [] as any[]);
                        const doneThisWeek = new Set(
                            (weekRows || [])
                                .filter((row: any) => row.status === 'completed')
                                .map((row: any) => normalizeDateString(row.scheduledDate)),
                        ).size;

                        // Strictly equal, not >=: only the crossing check-in pays. A later
                        // check-in in the same week would otherwise collect the bonus again.
                        // The ledger also stops a crossing check-in that is undone and redone from
                        // paying the bonus a second time this week (#3482).
                        if (doneThisWeek === getWeeklyTarget(cadence)) {
                            claimAndAwardCheckinXp(req.headers, {
                                ...xpAward, kind: 'weekly-quota', periodKey: weekStart, xp: quotaBonus,
                            }, `habit-weekly-quota:${habitGoalId}:${weekStart}`);
                        }
                    }
                }

                // Whether a period that could have been missed has closed since the last completion.
                const isQuota = cadence.kind === 'weeklyQuota';
                const hasGapToJudge = !!lastCompletedStr && streak.currentStreak > 0 && !isBeforeLastCompletion
                    && (isQuota
                        ? getWeekStart(lastCompletedStr) < getWeekStart(checkinDate)
                        : daysBetween(lastCompletedStr, checkinDate) > 1);

                // Plus Streak Shield (#3276): entitlement read once, lazily, and only for an
                // account whose token says it may be Plus, or whose streak has a gap to judge — an
                // ordinary free check-in pays nothing. With a gap the token isn't enough: someone who
                // has just bought Plus still holds the old one, and the app, which goes by the DB,
                // already shows the streak as saved (#3805).
                // Confirmed from the DB so a stale token after a lapse grants no perk.
                let isPlusCache: Promise<boolean> | undefined;
                const isPlus = (): Promise<boolean> => {
                    const cached = isPlusCache || (mayBePlus(userAccessLevels) || hasGapToJudge
                        ? Store.users.findUser({ id: userId }, ['accessLevels'])
                            .then(([row]) => hasHabitsPremiumEntitlement(row?.accessLevels as string[] | undefined))
                            .catch(() => false)
                        : Promise.resolve(false));
                    isPlusCache = cached;
                    return cached;
                };

                // The daily streak may have closed the very day being checked in, with this habit's
                // freeze (a check-in for yesterday that arrives after the daily pass). Open it again
                // first, so the freeze is back when the missed days before it are judged (#3859), and
                // before the weekly refill: that gives a spent freeze back too, and the count can't go
                // below 0, so refunding this one after it would lose it.
                if (hasGapToJudge && daysBetween(localDate, todayLocal) <= MAX_BACKDATE_DAYS
                    && (await Store.dailyStreakDays.getDatesFrozenByHabit(userId, habitGoalId, localDate, localDate)).size) {
                    await rewindDailyStreak(userId, localDate);
                    streak = await Store.streaks.getById(streak.id) || streak;
                }

                // The weekly refill lands before the gap is judged, so a Plus user who missed
                // a day this week has the refilled freeze available to cover it.
                if (!isBeforeLastCompletion && await isPlus()) {
                    const refill = planShieldRefill(streak, Date.now());
                    if (refill) {
                        streak = await Store.streaks.update(streak.id, refill).catch((err: any) => {
                            logSpan({
                                level: 'error',
                                messageOrigin: 'API_SERVER',
                                messages: ['Failed to apply the Streak Shield weekly refill'],
                                traceArgs: { 'error.message': err?.message, streakId: streak.id },
                            });
                            return streak;
                        }) || streak;
                    }
                }

                // Settle the daily streak for the days of the gap first. It covers a missed day with a
                // freeze from one of the habits, and the gap below then counts that day as paid for.
                // Usually the digest has done this already. When it hasn't, judging the gap first would
                // spend the freeze here and leave the daily streak none for the same day (#3842).
                // Before the snapshot, so an undo doesn't give back a freeze the daily streak spent.
                if (hasGapToJudge) {
                    await evaluateDailyStreak(userId, addDays(checkinDate, -1), req.headers).catch((err: any) => {
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['Failed to settle the daily streak before a check-in'],
                            traceArgs: { 'error.message': err?.message, 'user.id': userId, 'checkin.id': checkin.id },
                        });
                    });
                    // Read again even when nothing was left to settle: the digest may have done it since
                    // the streak was read, and spent one of its freezes.
                    streak = await Store.streaks.getById(streak.id) || streak;
                }

                const dayHistory: IStreakDayHistory = isBeforeLastCompletion
                    ? { wasUndone: false, paidStreaks: [] }
                    : await Store.streaks.getDayHistory(
                        streak.id,
                        checkinDate,
                        checkin.id,
                        toDateStringOrNull(streak.currentStreakStartDate),
                    )
                        .catch(() => ({ wasUndone: false, paidStreaks: [] }));

                // This day was checked in once already and then undone. The streak is credited
                // again below, because the undo took it back. What the first check-in paid or
                // announced was not taken back, so it is not repeated.
                const isRedo = dayHistory.wasUndone;

                // What an undo puts back. Taken after the weekly refill, which is due whether or
                // not this check-in stands, and before the gap below spends or resets anything.
                // A failed first attempt may have done that already, and then its snapshot counts.
                const undoSnapshot = dayHistory.snapshot || toUndoSnapshot(streak);

                // Days a freeze lent to the daily streak already paid for, and this check-in needs paid.
                let prepaidDates: string[] = [];

                // Gap handling — streak freezes. When required periods were
                // missed since the last completion, consume available grace
                // days ("streak freezes") to preserve the streak; otherwise
                // record the miss and reset before crediting today.
                //
                // The unit is the habit's own cadence, not the calendar. For a
                // daily habit a period is a day and this is unchanged; for
                // "4x per week" it is a week, judged only once that week has
                // closed — so an off day in the middle of a good week is not a
                // miss and costs no freeze.
                if (lastCompletedStr && streak.currentStreak > 0 && !isBeforeLastCompletion) {
                    // Days the user had this habit paused are never misses — the whole promise of
                    // pausing. Read only when there is something to judge, so an ordinary
                    // consecutive check-in pays nothing for it: a day-unit cadence judges only the
                    // days strictly inside the gap, a quota only weeks that closed in it. A quota
                    // judges the whole week of the last completion, so its window starts on that
                    // week's Monday — a pause earlier in that week still excuses it.
                    const excusedDates = hasGapToJudge
                        ? await loadExcusedDatesForHabit(
                            userId,
                            habitGoalId,
                            isQuota ? getWeekStart(lastCompletedStr) : lastCompletedStr,
                            checkinDate,
                        )
                        : new Set<string>();
                    // Days the daily streak covered with a freeze from this habit. Not caught: read as
                    // none, a failure would reset a streak that is already paid for.
                    const frozenDates = hasGapToJudge
                        ? await Store.dailyStreakDays.getDatesFrozenByHabit(
                            userId,
                            habitGoalId,
                            isQuota ? getWeekStart(lastCompletedStr) : lastCompletedStr,
                            checkinDate,
                        )
                        : new Set<string>();

                    // Majority-day protection: a day the user's pact carried (a majority of its
                    // active members checked in) is not held against the user's personal streak.
                    // The group won that day; the rules should not reset a member for a day they
                    // were covered on. Freezes are spent only on what remains missed after this.
                    //
                    // The gap is the person's own, so every pact of theirs on this habit covers it: not
                    // only the one a push names (#3805), and also one that has ended or was renewed
                    // since (#3832). The streak on screen says the same (`loadLiveStreaks`).
                    //
                    // Not caught, like the pauses above: a failed read would reset a streak the pact
                    // had saved. The request fails instead, and a retry judges the gap again.
                    const daysWon = hasGapToJudge
                        ? await loadDaysWonAsMember(
                            userId,
                            habitGoalId,
                            isQuota ? getWeekStart(lastCompletedStr) : lastCompletedStr,
                            checkinDate,
                        )
                        : new Set<string>();

                    // How it is applied depends on the unit the cadence is missed in.
                    let effectiveMissed: number;
                    // Missed periods a freeze has already been spent on.
                    let prepaidMissed = 0;

                    if (cadence.kind === 'weeklyQuota') {
                        // A quota is missed in whole *weeks*, so a count of covered days cannot be
                        // subtracted from it — "three covered days" says nothing about which week
                        // they fell in, and subtracting them from a week count would forgive three
                        // whole weeks for three days of cover. Instead a covered day is folded in
                        // as if the user had checked in that day, which is what the protection
                        // actually means, and the week is then judged on its own tally.
                        const weekStart = getWeekStart(lastCompletedStr);
                        const gapRows = hasGapToJudge
                            ? await Store.habitCheckins.getByUserAndDateRange(userId, weekStart, checkinDate, habitGoalId)
                            : [];

                        const completedDatesInGap = new Set<string>(daysWon);
                        (gapRows || [])
                            .filter((row: any) => row.status === 'completed')
                            .forEach((row: any) => completedDatesInGap.add(normalizeDateString(row.scheduledDate)));

                        const countMissed = (excused: Set<string>) => countMissedPeriods(cadence, {
                            lastCompletedDate: lastCompletedStr,
                            throughDate: checkinDate,
                            completedDates: completedDatesInGap,
                            // The week this run began in is never held to a full weekly quota.
                            effectiveFrom: getStreakJudgedFrom(
                                cadence,
                                cadenceEffectiveFrom,
                                getRunStartedOn(habitStartedOn, toDateStringOrNull(streak.currentStreakStartDate)),
                            ),
                            excusedDates: excused,
                        });
                        effectiveMissed = countMissed(excusedDates);
                        if (frozenDates.size) {
                            const unpaid = countMissed(addFrozenDates(excusedDates, frozenDates));
                            prepaidMissed = effectiveMissed - unpaid;
                            prepaidDates = [...frozenDates].filter((date) => countMissed(
                                addFrozenDates(excusedDates, new Set([...frozenDates].filter((other) => other !== date))),
                            ) > unpaid);
                            effectiveMissed = unpaid;
                        }
                    } else {
                        // Day-unit cadences (daily, fixed weekdays) are decided day by day, strictly
                        // inside the gap: the endpoints are the user's own last completion and
                        // today's check-in. A won day is excused like a paused one. Subtracting a
                        // count instead let a day that was both forgive another, missed one.
                        const notHeldAgainstThem = new Set([...excusedDates, ...daysWon]);
                        const countMissed = (excused: Set<string>) => countMissedPeriods(cadence, {
                            lastCompletedDate: lastCompletedStr,
                            throughDate: checkinDate,
                            effectiveFrom: cadenceEffectiveFrom,
                            excusedDates: excused,
                        });
                        effectiveMissed = countMissed(notHeldAgainstThem);
                        if (frozenDates.size) {
                            const unpaid = countMissed(addFrozenDates(notHeldAgainstThem, frozenDates));
                            prepaidMissed = effectiveMissed - unpaid;
                            prepaidDates = [...frozenDates].filter((date) => countMissed(
                                addFrozenDates(notHeldAgainstThem, new Set([...frozenDates].filter((other) => other !== date))),
                            ) > unpaid);
                            effectiveMissed = unpaid;
                        }
                    }

                    // A retry of this check-in after an attempt that spent freezes on this gap and
                    // then failed before the credit (its claim was released, #3325) sees the same
                    // gap with `graceDaysUsed` already raised. Judging it again would spend the
                    // freezes twice, or reset the streak they saved.
                    const freezesAlreadySpent = (effectiveMissed > 0 || prepaidMissed > 0)
                        && await Store.streaks.hasGraceUsedForCheckin(streak.id, checkin.id).catch(() => false);
                    if (effectiveMissed <= 0 && prepaidMissed > 0 && !freezesAlreadySpent) {
                        // Nothing left to spend, but a freeze did save this streak. It is recorded and
                        // announced like any other: the pledge verdict reads the event.
                        await Store.streaks.recordGraceUsed(streak.id, userId, checkinDate, streak.currentStreak, checkin.id, undoSnapshot);
                        graceDaysConsumed = prepaidMissed;
                        streakSavedByFreeze = streak.currentStreak;
                    }
                    if (effectiveMissed > 0 && !freezesAlreadySpent) {
                        const graceAvailable = (streak.gracePeriodDays || 0) - (streak.graceDaysUsed || 0);
                        if (effectiveMissed <= graceAvailable) {
                            // The history row goes first: it is the marker the guard above reads,
                            // so a failure part-way through the spend errs toward a freeze unspent
                            // rather than one spent twice.
                            await Store.streaks.recordGraceUsed(streak.id, userId, checkinDate, streak.currentStreak, checkin.id, undoSnapshot);
                            // eslint-disable-next-line no-plusplus
                            for (let i = 0; i < effectiveMissed; i++) {
                                // eslint-disable-next-line no-await-in-loop
                                await Store.streaks.useGraceDay(streak.id);
                            }
                            graceDaysConsumed = effectiveMissed + prepaidMissed;
                            streakSavedByFreeze = streak.currentStreak;
                        } else {
                            await Store.streaks.recordMissed(streak.id, userId, checkinDate, streak.currentStreak, checkin.id, undoSnapshot);
                            await Store.streaks.resetStreak(streak.id);
                            if ((Number(streak.currentStreak) || 0) > 0) {
                                // Measurement only (#3491): its failure must not fail the
                                // check-in. Written after the reset, so a retry sees a streak of 0
                                // and records no second break.
                                await Store.streaks.recordBroken(
                                    streak.id,
                                    userId,
                                    checkin.id,
                                    checkinDate,
                                    Number(streak.currentStreak),
                                ).catch((err: any) => {
                                    logSpan({
                                        level: 'error',
                                        messageOrigin: 'API_SERVER',
                                        messages: ['Failed to record streak break'],
                                        traceArgs: { 'error.message': err?.message, streakId: streak.id },
                                    });
                                });
                                streakBroken = {
                                    streakId: streak.id,
                                    streakBefore: Number(streak.currentStreak),
                                    // Measured from the history row just written, as
                                    // `findRepairableBreak` measures it.
                                    repairableUntil: new Date(Date.now() + STREAK_REPAIR_WINDOW_MS).toISOString(),
                                };
                            }
                        }
                        streak = await Store.streaks.getById(streak.id);
                    }
                }

                // Announce the freeze at the moment it is spent.
                //
                // The mechanic has always worked silently, which makes it
                // worthless as a rule: "build in the miss" only changes
                // behaviour if the user learns the first bad day happened
                // inside the rules rather than ending them. Both channels are
                // deliberate — the toast reaches the user who is holding the
                // phone right now (they just tapped check in), the push reaches
                // the same user later on a device that was backgrounded.
                //
                // Muting this habit's streak alerts suppresses the push but not
                // the toast: `graceDaysConsumed` still rides back on the 201, and
                // the user who just tapped check-in is looking at the screen. The
                // preference is about what interrupts them later.
                if (graceDaysConsumed > 0 && ownPrefs.notifyStreakAlerts && !isRedo) {
                    sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
                        authorization,
                        fromUser: { id: userId, userName },
                        locale,
                        toUserId: userId,
                        type: PushNotifications.Types.streakFreezeUsed,
                        streakCount: streakSavedByFreeze,
                        habitId: habitGoalId,
                        habitName: habitGoal.name,
                        freezeDaysUsed: graceDaysConsumed,
                        freezesRemaining: Math.max(
                            0,
                            (streak.gracePeriodDays || 0) - (streak.graceDaysUsed || 0),
                        ),
                        whiteLabelOrigin,
                        brandVariation,
                    }).catch((err) => {
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['Error sending streak freeze used notification'],
                            traceArgs: { 'error.message': err?.message, habitGoalId },
                        });
                    });
                }

                const streakBefore = streak.currentStreak;
                const longestBefore = streak.longestStreak;
                // An earlier day leaves the streak untouched (see `isBeforeLastCompletion`), so
                // nothing below that reacts to the streak *moving* — history, the streak
                // ladders, the milestone push and its freeze — may fire for it. A streak sitting
                // on 7 would otherwise re-announce its milestone and earn another freeze.
                const isStreakCredited = !isBeforeLastCompletion;
                if (isStreakCredited) {
                    await Store.streaks.incrementStreak(streak.id, checkinDate);
                }
                // The credit is real from here (or, for an earlier day, there is none to lose).
                // Releasing the claim after this point would let a retry credit it twice.
                heldStreakClaimId = null;
                pauseToReopenOnFailure = null;
                const updatedStreak = isStreakCredited ? await Store.streaks.getById(streak.id) : streak;

                // Rewards for reaching a count are skipped only for a count this run was already
                // paid for. That can be on a later day than the undone check-in, and a redo can reach
                // a count that was not paid, when an earlier day's check-in arrived in between.
                const isStreakAlreadyPaid = dayHistory.paidStreaks.includes(updatedStreak.currentStreak);

                if (!isRedo) {
                    recordFunnelMetric(MetricNames.FUNNEL_HABIT_CHECKIN, userId, {
                        brandVariation: brandVariation || '',
                        streak: String(updatedStreak.currentStreak),
                    });
                }

                // This user may have just become an active friend for whoever brought them in,
                // which can earn that person the founder unlock. Fire-and-forget: it never throws,
                // and the check-in response must not wait on someone else's reward.
                evaluateReferralRewardsAfterCheckin(userId);

                // Record history and check for milestone
                if (isStreakCredited) {
                    await Store.streaks.recordCompletion(
                        streak.id,
                        userId,
                        checkin.id,
                        checkinDate,
                        streakBefore,
                        updatedStreak.currentStreak,
                        {
                            ...undoSnapshot,
                            graceDaysUsedChange: (Number(updatedStreak.graceDaysUsed) || 0) - undoSnapshot.graceDaysUsed,
                            ...(endedPause ? { endedPause } : {}),
                            // A reset streak relied on nothing
                            ...(prepaidDates.length && !streakBroken ? { prepaidDates } : {}),
                        },
                    );
                }
                if (isStreakCredited && !isStreakAlreadyPaid) {
                    // Award achievements (HABITS only; brand allow-list filters non-HABITS calls)
                    const goalType: HabitGoalType = (habitGoal.goalType as HabitGoalType) || 'build_good';
                    awardStreakAchievement(req.headers, {
                        goalType,
                        currentStreak: updatedStreak.currentStreak,
                    });
                    awardConsistencyAchievement(req.headers, updatedStreak.currentStreak);
                    if (isComebackStart(streakBefore, updatedStreak.currentStreak, longestBefore)) {
                        awardResilienceComebackAchievement(req.headers, 1);
                    }
                    if (isPhoenixMoment(updatedStreak.currentStreak, longestBefore)) {
                        awardResilienceComebackAchievement(req.headers, 1);
                    }
                }
                // Multi-habit consistency (Two At Once / Triple Threat / All Things at Once).
                // No-op if the user has fewer than 2 active habits or no perfect 7-day window.
                // Reads the check-in rows, not the streak, so a filled-in earlier day counts.
                scanMultiHabitConsistency(req.headers, userId, checkinDate);

                const milestone = isStreakCredited ? checkMilestoneReached(updatedStreak.currentStreak) : null;
                if (milestone) {
                    if (isFirstCompletionForDate && !isStreakAlreadyPaid) {
                        awardLeaderboardPoints(
                            req.headers,
                            milestone * LeaderboardXpValues.streakMilestoneMultiplier,
                            `streak-milestone:${milestone}`,
                        );
                    }

                    // Earn a streak freeze at every 7+ day milestone (capped: 3, or 5 on Plus).
                    // This is the Duolingo-style loss-aversion loop: freezes
                    // are earned by consistency and spent automatically when
                    // a day slips, softening the all-or-nothing cliff.
                    // Plus holds up to PLUS_MAX_GRACE_PERIOD_DAYS (utilities/streakShield.ts).
                    const freezeCap = getMaxFreezes(await isPlus());
                    if (milestone >= 7 && (updatedStreak.gracePeriodDays || 0) < freezeCap) {
                        const freezesAfter = (updatedStreak.gracePeriodDays || 0) + 1;
                        const freezeGranted = await Store.streaks.update(streak.id, {
                            gracePeriodDays: freezesAfter,
                        }).then(() => true).catch((err) => {
                            logSpan({
                                level: 'error',
                                messageOrigin: 'API_SERVER',
                                messages: ['Failed to award streak freeze at milestone'],
                                traceArgs: { 'error.message': err?.message, streakId: streak.id },
                            });
                            return false;
                        });
                        if (freezeGranted) {
                            // Measurement only (#3491), like the break above.
                            await Store.streaks.recordFreezeEarned(
                                streak.id,
                                userId,
                                checkin.id,
                                checkinDate,
                                updatedStreak.currentStreak,
                                milestone,
                                freezesAfter,
                            ).catch((err: any) => {
                                logSpan({
                                    level: 'error',
                                    messageOrigin: 'API_SERVER',
                                    messages: ['Failed to record earned streak freeze'],
                                    traceArgs: { 'error.message': err?.message, streakId: streak.id },
                                });
                            });
                        }
                    }

                    await Store.streaks.recordMilestone(
                        streak.id,
                        userId,
                        checkin.id,
                        checkinDate,
                        streakBefore,
                        milestone,
                    );

                    // Send milestone notification.
                    //
                    // The copy is "{streakCount} days strong on {habitName}" and
                    // this call used to pass neither, so it rendered as
                    // " days strong on " — `translate` only substitutes the
                    // params it is handed.
                    //
                    // The milestone is still *recorded* above when this habit's
                    // streak alerts are muted — only the push is withheld. The
                    // history row is what the weekly recap, the achievement
                    // ladder and the freeze allowance below all read.
                    if (ownPrefs.notifyStreakAlerts && !isStreakAlreadyPaid) {
                        sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
                            authorization,
                            fromUser: { id: userId, userName },
                            locale,
                            toUserId: userId,
                            type: PushNotifications.Types.streakMilestone,
                            whiteLabelOrigin,
                            brandVariation,
                            habitName: habitGoal.name,
                            habitGoalId,
                            streakCount: updatedStreak.currentStreak,
                        }).catch((err) => {
                            logSpan({
                                level: 'error',
                                messageOrigin: 'API_SERVER',
                                messages: ['Error sending streak milestone notification'],
                                traceArgs: { 'error.message': err?.message },
                            });
                        });
                    }

                    // Partner credit (Wing Person ladder) when the milestone is
                    // also a new longest streak. The completePact handler awards
                    // wing-person credit when the partner *finishes* the pact at
                    // ≥80% — this fills the gap mid-pact: every time the
                    // pact-mate sets a new personal best, the partner is part of
                    // why. Skip when there's no pact (solo habits only credit
                    // the user's own ladder).
                    const isNewLongestStreak = updatedStreak.longestStreak > longestBefore;
                    if (isNewLongestStreak && pacts.length && !isStreakAlreadyPaid) {
                        (await resolvePactPartnerIds(pacts, userId)).forEach((partnerForMilestoneId) => {
                            awardAccountabilityWingAchievement(
                                headersForOtherUser(req.headers, partnerForMilestoneId),
                                1,
                            );
                        });
                    }
                }

                // Credit every pact this habit goal backs.
                //
                // The pact endpoints derive member progress from check-ins and
                // streaks rather than reading these columns (see
                // utilities/pactMemberStats), so the counters are no longer
                // load-bearing for display — but completePact freezes the
                // derived values over them, and keeping them warm means the
                // stored row isn't wildly stale in the meantime.
                if (pacts.length) {
                    const ownMemberships = await Promise.all(
                        pacts.map((p: any) => Store.pactMembers.getByPactAndUser(p.id, userId)),
                    );
                    await Promise.all(ownMemberships
                        // The undone check-in is still in these counters.
                        .filter((member: any) => member && !isRedo)
                        .map(async (member: any) => {
                            await Store.pactMembers.incrementCheckinStats(
                                member.id,
                                true,
                                updatedStreak.currentStreak,
                            );
                            return Store.pactMembers.updateCompletionRate(member.id);
                        }));

                    await creditPactDays({
                        pacts, habitGoalId, checkinDate, cadence, cadenceEffectiveFrom, timeZone,
                    });

                    // Notify partners. Someone in two pacts on this same habit
                    // is told once, not once per pact.
                    //
                    // Queued rather than sent inline. This is the one habits
                    // notification whose volume is driven by *other people* —
                    // every partner check-in on every shared habit produces one
                    // — so it is the type most able to arrive as a burst, and
                    // inline sending has neither dedup nor the per-user daily
                    // cap. The worker drains within a tick (30s), so it stays
                    // effectively immediate while gaining both, plus the
                    // minimum spacing in notificationQueueWorker.
                    //
                    // The dedupe key names the checker and the habit, not the
                    // recipient — the recipient is already in the UNIQUE
                    // (brandVariation, userId, dedupeKey) constraint. Two
                    // partners checking in on the same habit today are two
                    // notifications; the same partner checking in twice is one.
                    const partnerIds = await resolvePactPartnerIds(pacts, userId, {
                        onlyCelebrating: true,
                    });
                    if (partnerIds.length) {
                        const checkerDisplayName = await resolveUserDisplayName(userId);
                        // Each partner's own switch for this habit, in one read.
                        // Gated on the recipient rather than the checker: it is
                        // the recipient who said they did not want partner
                        // activity, and the checker has no say over someone
                        // else's tray.
                        await notificationPrefs.prime(partnerIds.map((partnerId) => ({
                            userId: partnerId,
                            habitGoalId,
                        })));
                        const celebratingPartnerIds = partnerIds.filter((partnerId) => (
                            notificationPrefs.peek(partnerId, habitGoalId).notifyPartnerActivity
                        ));
                        await Promise.all(celebratingPartnerIds.map((partnerId) => enqueueNotification({
                            brandVariation,
                            toUserId: partnerId,
                            type: PushNotifications.Types.partnerCheckedIn,
                            dedupeKey: `partner-checked-in:${habitGoalId}:${userId}:${checkinDate}`,
                            payload: {
                                // The worker rebuilds the send from this payload
                                // alone — this request's headers are gone by the
                                // time it drains.
                                locale,
                                whiteLabelOrigin,
                                fromUserId: userId,
                                partnerName: checkerDisplayName,
                                habitName: habitGoal.name,
                                habitGoalId,
                                pactId: pacts[0]?.id,
                                streakCount: updatedStreak.currentStreak,
                                // One habit, so a "Check In" button on this
                                // notification has something unambiguous to do —
                                // which is the point: "don't let them lap you"
                                // should be answerable from the tray.
                                habitCount: 1,
                            },
                        }).catch((err) => {
                            logSpan({
                                level: 'error',
                                messageOrigin: 'API_SERVER',
                                messages: ['Error queueing partner checkin notification'],
                                traceArgs: { 'error.message': err?.message, partnerId },
                            });
                            return 'failed' as const;
                        })));
                    }
                }

                // App-level daily streak. Distinct from the per-habit streak above: it counts
                // days on which the user checked in on *anything*, in their own timezone. Only
                // today and yesterday move it (a deeper backdate still counts for the habit).
                //
                // Awaited rather than fired and forgotten: the response carries the streak the
                // celebration screen renders, and the client must not have to guess it.
                // A failure here is logged and swallowed — the check-in itself has committed
                // and the next read re-derives the same state.
                dailyStreak = await onCheckinCompleted({
                    userId,
                    localDate,
                    today: todayLocal,
                    headers: req.headers,
                    isRedo,
                })
                    .then((state) => (state ? getDailyStreakView(userId, todayLocal, state) : null))
                    .catch((err) => {
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['Failed to update the daily streak after a check-in'],
                            traceArgs: { 'error.message': err?.message, 'user.id': userId, 'checkin.id': checkin.id },
                        });
                        return null;
                    });
            }

            // Savings: recompute the goal's totals and complete any pact this check-in
            // just carried over its target.
            //
            // Placed after the streak work and awaited, because the response is what
            // the client celebrates from — a "you did it" screen that had to wait for a
            // second request would either flash the wrong state or not fire at all. It
            // returns null (rather than throwing) for every non-savings habit, which is
            // the overwhelming majority of check-ins, and costs nothing for them.
            const savings = await evaluateSavingsAfterCheckin({
                goal: habitGoal,
                pacts,
                userId,
                brandVariation,
                locale,
                whiteLabelOrigin,
            });

            return res.status(201).send({
                ...checkin,
                proofXpEarned,
                graceDaysConsumed,
                streakSavedByFreeze,
                dailyStreak,
                // Present only when this check-in reset a running streak (see above).
                ...(streakBroken ? { streakBroken } : {}),
                // True only when this check-in ended a pause on the habit.
                ...(endedPause ? { endedPause: true } : {}),
                // Present only when the solo grace has ended without an invite (#3267).
                ...(lockedSoloGrace ? { soloGrace: lockedSoloGrace } : {}),
                // Absent on a non-savings check-in. See ISavingsProgress — a savings
                // habit with nothing saved yet returns zeroed totals, not absence.
                ...(savings ? {
                    savingsProgress: savings.progress,
                    completedPactIds: savings.completedPactIds,
                } : {}),
            });
        })
        .catch(async (err) => {
            if (heldStreakClaimId) {
                const claimId = heldStreakClaimId;
                heldStreakClaimId = null;
                await Store.habitCheckins.releaseStreakContribution(claimId).catch((releaseErr) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Failed to release streak credit claim after a failed check-in'],
                        traceArgs: { 'error.message': releaseErr?.message, 'checkin.id': claimId },
                    });
                });
            }
            // Same for a pause it ended: the retry finds it open, ends it and keeps it for an undo.
            if (pauseToReopenOnFailure) {
                await Store.habitPauses.reopen(pauseToReopenOnFailure).catch((reopenErr) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Failed to re-open a pause after a failed check-in'],
                        traceArgs: { 'error.message': reopenErr?.message, 'user.id': userId, habitGoalId },
                    });
                });
            }
            return handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' });
        });
};

// SHARE — turn a check-in with a proof photo into a public post (main.thoughts).
//
// This is the opt-in step past pact visibility (§ 2.6.2): a check-in's proof is owner-only in
// the private bucket, so making one public is not a flag flip but a copy. The proof image is
// copied into the public bucket, moderated *on that public copy* (fail-closed — a share can
// wait on a content check in a way the check-in tap deliberately cannot), and only then does a
// public `main.thoughts` row get created carrying the copy. The check-in's `sharedThoughtId`
// records the link so a repeat share is a no-op and the calendar day can deep-link to the post.
//
// brandVariation flows from the request headers onto the thought, so a HABITS share is a HABITS
// thought — which BRAND_THOUGHTS_VISIBILITY already surfaces in the Therr feed too, and keeps
// out of other niche feeds. No visibility change is needed here for cross-brand reach.
//
// It is read with getBrandContext, NOT parseHeaders, and the difference is not cosmetic:
// parseHeaders returns '' for a missing x-brand-variation header, and ThoughtsStore.create
// does not extend BrandScopedStore, so nothing asserts the value — withBrandOnInsert would
// write brandVariation = '' straight into main.thoughts. The share would return 201, the
// check-in would be stamped `sharedThoughtId` (making a retry a permanent no-op), and the
// post would be invisible in every feed forever, since every read filters on a known brand.
// getBrandContext defaults to THERR, which is what handlers/thoughts.ts does for the same call.
// Pins an author's own share to the top of their stream. Distributor scores are hot scores
// (`(replies + 1) / (ageHours + offset)^gravity`, times a boost of a few ×), so anything in
// the thousands is already unreachable; a million leaves room without approaching float limits.
// A later distributor run that re-selects the post overwrites this with a real score, which is
// the intended hand-off into the ranked stream.
const OWN_SHARE_RELEVANCE_SCORE = 1_000_000;

const shareCheckin: RequestHandler = async (req: any, res: any) => {
    const {
        locale,
        userId,
    } = parseHeaders(req.headers);
    const { brandVariation } = getBrandContext(req.headers);
    const { id } = req.params;
    const { message } = req.body;

    let checkin;
    try {
        checkin = await Store.habitCheckins.getById(id);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' });
    }

    // Ownership is the whole access story for a proof image (see checkinProofs.canReadProofs):
    // only the check-in's owner may promote it to a public post.
    const { allowed, error } = canReadProofs(checkin, userId);
    if (!allowed) {
        return error === 'notFound'
            ? handleHttpError({
                res,
                message: translate(locale, 'errorMessages.habitCheckins.notFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            })
            : handleHttpError({
                res,
                message: translate(locale, 'errorMessages.habitCheckins.notAuthorizedToView'),
                statusCode: 403,
                errorCode: ErrorCodes.NOT_PERMITTED,
            });
    }

    // Already shared: return the existing link rather than minting a second post. This is what
    // makes a double-tap or a retry safe.
    if (checkin.sharedThoughtId) {
        return res.status(200).send({ sharedThoughtId: checkin.sharedThoughtId, alreadyShared: true });
    }

    // A public post needs an image. The proof is what keeps the feed on-topic (a check-in with a
    // photo), so a check-in with no image proof cannot be shared.
    let proofs: any[] = [];
    try {
        proofs = checkin.hasProof ? await Store.proofs.getByCheckinId(id) : [];
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' });
    }
    // The path check covers rows written before `createCheckin` made it: this copies to the public bucket.
    const imageProof = (proofs || []).find((p) => p && isOwnMediaPath(p.mediaPath, userId) && p.mediaType !== 'video');
    if (!imageProof) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habitCheckins.shareRequiresImage'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    const habitGoal = await Store.habitGoals.getById(checkin.habitGoalId).catch(() => null);
    const altText = habitGoal?.name ? String(habitGoal.name).substring(0, 255) : '';
    // Lead-in text: prefer what the client sent, then the check-in note, then the habit name.
    // The thought column truncates to 255 itself; this just avoids sending an empty post.
    const leadIn = (message || checkin.notes || habitGoal?.name || '').toString();

    let publicMedia: { path: string; type: string };
    try {
        publicMedia = await copyProofToPublicBucket(userId, checkin.id, imageProof.mediaPath);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' });
    }

    // Moderate the PUBLIC copy before it can be seen. `checkIsMediaSafeForWork` fails closed
    // (returns false on any signing / Sightengine error), which is the right asymmetry for a
    // share gate: refuse rather than risk exposing unmoderated content.
    const isSafeForWork = await checkIsMediaSafeForWork([publicMedia]).catch(() => false);
    if (!isSafeForWork) {
        await deleteSharedCheckinPublicObject(publicMedia.path);
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habitCheckins.shareModerationFailed'),
            statusCode: 422,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    // A store-review / QA account's share is created private, like everything else it posts
    // (handlers/thoughts.ts createThought): the reviewer still sees it on their own profile.
    const isTestAccountShare = isTestAccount(req.headers);

    const taggedUsers = await getTaggedUsers(userId, leadIn, brandVariation);

    let thought;
    try {
        [thought] = await Store.thoughts.create(brandVariation, {
            fromUserId: userId as any,
            locale,
            isPublic: !isTestAccountShare,
            message: leadIn,
            mentionsIds: taggedUsers.map((user) => user.id).join(','),
            // Marks this post as a shared check-in rather than a composed goal update.
            // The Therr feed reads it to decide whether to prefix the "Goals update:"
            // cross-brand label (composed goals get it; check-in posts do not — they
            // are a bare photo post). See HABIT_CHECKIN_THOUGHT_CATEGORY.
            category: HABIT_CHECKIN_THOUGHT_CATEGORY,
            medias: [{ path: publicMedia.path, type: publicMedia.type, altText }],
        });
    } catch (err: any) {
        // The public copy is already written; leave it for the bucket lifecycle rule rather than
        // deleting it, since a transient thought-write failure is retryable and the next attempt
        // overwrites the same deterministic path.
        return handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' });
    }

    // ThoughtsStore.create does not honour `isPublic: true` unconditionally — it runs the lead-in
    // text through `isTextUnsafe` and forces `isPublic: false` / `isMatureContent: true` when that
    // trips. A private thought is not a share: nothing renders it in any feed. Left unchecked the
    // handler would still stamp `sharedThoughtId` and answer 201, so the user is told the check-in
    // was shared, sees it nowhere, and can never retry — the repeat-share short-circuit below makes
    // the failure permanent. Treat it as the moderation rejection it is: roll the post back, drop
    // the public copy, and reuse the same 422 the image check returns.
    //
    // A test account's share is private by design, so for it only the mature-content flag that
    // the same moderation sets is read as a rejection.
    if (thought && (isTestAccountShare ? thought.isMatureContent : thought.isPublic === false)) {
        await Store.thoughts.deleteThoughts({ fromUserId: userId, ids: [thought.id] })
            .catch((rollbackErr: any) => logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Failed to roll back a non-public shared check-in post'],
                traceArgs: {
                    'error.message': rollbackErr?.message,
                    'checkin.id': checkin.id,
                    'thought.id': thought.id,
                    'user.id': userId,
                },
            }));
        await deleteSharedCheckinPublicObject(publicMedia.path);

        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habitCheckins.shareModerationFailed'),
            statusCode: 422,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    // Writing `sharedThoughtId` is the whole dedupe mechanism — it is what makes the repeat-share
    // short-circuit above work. If the post is created and this write fails, the post is live and
    // public but unreferenced, so the user's next share mints a SECOND post and nothing anywhere
    // records why. Roll the post back so a retry is clean; if even the rollback fails, log the id
    // so the orphan is findable instead of silent.
    try {
        await Store.habitCheckins.update(checkin.id, { sharedThoughtId: thought.id });
    } catch (err: any) {
        await Store.thoughts.deleteThoughts({ fromUserId: userId, ids: [thought.id] })
            .catch((rollbackErr: any) => logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Orphaned shared check-in post: link write failed and rollback failed'],
                traceArgs: {
                    'error.message': rollbackErr?.message,
                    'checkin.id': checkin.id,
                    'thought.id': thought.id,
                    'user.id': userId,
                },
            }));

        return handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' });
    }

    // Only now that the post is final: every failure above takes it back
    if (taggedUsers.length) {
        Store.users.getUserById(userId, ['userName'])
            .then(([author]) => notifyTaggedUsers({
                thought, taggedUsers, fromUserName: author?.userName, brandVariation, headers: req.headers,
            }))
            .catch((err) => logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Error while notifying the people tagged in a shared check-in'],
                traceArgs: { 'error.message': err?.message, 'thought.id': thought.id },
            }));
    }

    // The post exists, but the feed only renders thoughts the viewer has an activated
    // reaction row for, and those rows are written by the distributor — at login, or on a
    // 15-minute-gated ping — and only when the post wins a slot on hot score. So without this
    // the author's own share is invisible to them for anywhere from minutes to forever.
    //
    // Two things happen together, mirroring what createThought already does for a composed post:
    //  - activate the post for the author, with a relevance score that pins it above anything
    //    the distributor scores (hot scores are single digits: `(replies + 1) / age^gravity`,
    //    and the stream orders `relevanceScore DESC NULLS LAST`, so an unscored row would sink
    //    to the bottom and a later refresh would drop it off page one again);
    //  - re-read the post through the same `find` the feed uses, so the response carries the
    //    author fields (`fromUserName`, `fromUserMedia`, ...) the card renders from, and the
    //    client can insert it into its persisted stream as-is.
    //
    // Both are best-effort: the share has already committed and is idempotent, so a failure
    // here must not surface as a failed share. The fallback is the raw row, which the client
    // can still render (the author is the viewer, so their own name and avatar are local).
    const [feedThought, activation] = await Promise.all([
        Store.thoughts.find(brandVariation, [thought.id], { limit: 1 }, { withUser: true, withReplies: true })
            .then((result) => result?.thoughts?.[0] || thought)
            .catch(() => thought),
        createReactions([thought.id], req.headers, { [thought.id]: OWN_SHARE_RELEVANCE_SCORE })
            .catch((err: any) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Failed to activate a shared check-in post for its author'],
                    traceArgs: {
                        'error.message': err?.message,
                        'checkin.id': checkin.id,
                        'thought.id': thought.id,
                        'user.id': userId,
                    },
                });
                return undefined;
            }),
    ]);
    const activated: any = activation && !('error' in activation) ? activation : undefined;
    const reaction = activated?.created?.[0] || activated?.updated?.[0] || { userHasActivated: true };

    return res.status(201).send({
        thought: {
            ...feedThought,
            reaction,
            likeCount: 0,
            replies: feedThought.replies || [],
        },
        sharedThoughtId: thought.id,
    });
};

// READ
const getCheckin: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;

    return Store.habitCheckins.getById(id)
        .then((checkin) => {
            if (!checkin) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.habitCheckins.notFound'),
                    statusCode: 404,
                    errorCode: ErrorCodes.NOT_FOUND,
                });
            }

            // Verify ownership
            if (checkin.userId !== userId) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.habitCheckins.notAuthorizedToView'),
                    statusCode: 403,
                    errorCode: ErrorCodes.NOT_PERMITTED,
                });
            }

            return res.status(200).send(checkin);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' }));
};

/**
 * The proof images attached to one check-in.
 *
 * Split out of `getCheckin` rather than folded into it, and deliberately not
 * attached to `GET /range`: the month grid only needs `hasProof`, which the
 * check-in row already carries, so the calendar stays at one query per month
 * and the paths are fetched only for a day the user actually opens.
 */
const getCheckinProofs: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;

    // `id` is a uuid column, so a malformed path segment makes Postgres throw
    // rather than return no rows. Express 4 does not catch a rejected handler
    // promise and this service registers no async wrapper, so a bare `await`
    // here answers nothing at all -- the request hangs to timeout and surfaces
    // as an unhandled rejection. Every sibling handler routes its failure
    // through `handleHttpError`; this one has to do it explicitly.
    let checkin;
    try {
        checkin = await Store.habitCheckins.getById(id);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' });
    }

    // Only a non-owner on a pact check-in needs their membership looked up.
    let requesterMembership;
    if (checkin && checkin.pactId && String(checkin.userId) !== String(userId)) {
        try {
            requesterMembership = await Store.pactMembers.getByPactAndUser(checkin.pactId, userId);
        } catch (err: any) {
            return handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' });
        }
    }

    const { allowed, error, scope } = resolveProofAccess(checkin, userId, requesterMembership);

    if (!allowed) {
        return error === 'notFound'
            ? handleHttpError({
                res,
                message: translate(locale, 'errorMessages.habitCheckins.notFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            })
            : handleHttpError({
                res,
                message: translate(locale, 'errorMessages.habitCheckins.notAuthorizedToView'),
                statusCode: 403,
                errorCode: ErrorCodes.NOT_PERMITTED,
            });
    }

    // `hasProof` is maintained by the write path, so an absent flag means there
    // is nothing to fetch — skip the query rather than round-tripping for an
    // empty set on every dayless tap.
    if (!checkin.hasProof) {
        return res.status(200).send({ proofs: [] });
    }

    // Built here rather than left to maps-service `createMediaUrls`, which will not resolve
    // another user's private path for a partner (same reasoning as drops.ts).
    const privateMediaBaseUrl = process.env.IMAGE_KIT_URL_PRIVATE || undefined;

    return Store.proofs.getByCheckinId(id)
        .then((proofs) => res.status(200).send({
            proofs: serializeProofs(filterProofsForViewer(proofs, scope || 'owner'), privateMediaBaseUrl),
        }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' }));
};

/**
 * GET /habits/checkins/today?habitGoalId=&timeZone=<IANA>
 *
 * "Today" is the user's own calendar day — the same day `createCheckin` stamps on
 * `scheduledDate`. Reading it in UTC instead would make the dashboard drop the check-in the
 * user just logged the moment their evening crossed UTC midnight, which is the read half of
 * the bug the write path fixes. `timeZone` is the device zone and is only consulted when the
 * account has no `settingsTimezone`.
 */
const getTodayCheckins: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);
    const { habitGoalId, timeZone: deviceTimezone } = req.query;

    const [viewer] = await Store.users.getUserById(userId, ['id', 'settingsTimezone']).catch(() => [] as any[]);
    const today = getLocalDate(resolveCheckinTimeZone(viewer?.settingsTimezone, deviceTimezone));

    return Store.habitCheckins.getByUserAndDate(userId, today, habitGoalId)
        .then((checkins) => res.status(200).send(checkins))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' }));
};

const getCheckinsByDateRange: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { startDate, endDate, habitGoalId } = req.query;

    if (!startDate || !endDate) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habitCheckins.dateRangeRequired'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    return Store.habitCheckins.getByUserAndDateRange(
        userId,
        startDate,
        endDate,
        habitGoalId,
    )
        .then((checkins) => res.status(200).send(checkins))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' }));
};

const getPactCheckins: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { pactId } = req.params;
    const { limit, offset } = req.query;

    // Verify user is participant in pact. The reads are guarded for the same reason as in
    // getCheckinProofs: a malformed uuid makes Postgres throw, and an unguarded await here
    // leaves the request hanging to its timeout.
    let pact;
    let membership;
    try {
        pact = await Store.pacts.getById(pactId);
        membership = pact && pact.creatorUserId !== userId
            ? await Store.pactMembers.getByPactAndUser(pactId, userId)
            : undefined;
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' });
    }

    if (!pact) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    // Group members are authorized via pact_members, as createCheckin does: a group pact has
    // no partnerUserId, so the 1:1 columns alone refused every member but the creator.
    // Someone who finished the pact keeps it as history, as in pact chat.
    if (!isActivePactParticipant(pact, membership, userId) && membership?.status !== 'completed') {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notParticipant'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    return Store.habitCheckins.getByPactId(
        pactId,
        limit ? parseInt(limit, 10) : undefined,
        offset ? parseInt(offset, 10) : undefined,
    )
        .then((checkins) => res.status(200).send(checkins))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' }));
};

// UPDATE
const updateCheckin: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;

    const {
        status,
        notes,
        selfRating,
        difficultyRating,
    } = req.body;

    // Verify ownership. Guarded: a malformed uuid rejects, and an unguarded await hangs.
    let existingCheckin;
    try {
        existingCheckin = await Store.habitCheckins.getById(id);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' });
    }
    if (!existingCheckin) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habitCheckins.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    if (existingCheckin.userId !== userId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habitCheckins.notAuthorizedToUpdate'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    // Same three-state handling as createCheckin: absent leaves the amount alone, an
    // explicit empty clears it. This is the endpoint the "edit yesterday's check-in"
    // flow uses, so correcting a mistyped amount has to land here too.
    let savedAmount: number | null | undefined;
    if ('savedAmount' in req.body) {
        if (req.body.savedAmount === null || req.body.savedAmount === '') {
            savedAmount = null;
        } else {
            const parsedAmount = parseSavingsAmount(req.body.savedAmount);
            if (parsedAmount.error) {
                return handleHttpError({
                    res,
                    message: translate(locale, SAVINGS_AMOUNT_ERROR_KEYS[parsedAmount.error]),
                    statusCode: 400,
                    errorCode: ErrorCodes.BAD_REQUEST,
                });
            }
            savedAmount = parsedAmount.amount ?? null;
        }
    }

    return Store.habitCheckins.update(id, {
        status,
        notes,
        selfRating,
        difficultyRating,
        savedAmount,
        completedAt: status === 'completed' && !existingCheckin.completedAt ? new Date() : undefined,
    })
        .then((checkin) => res.status(200).send(checkin))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' }));
};

const skipCheckin: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;
    const { notes } = req.body;

    // Verify ownership. Guarded: a malformed uuid rejects, and an unguarded await hangs.
    let existingCheckin;
    try {
        existingCheckin = await Store.habitCheckins.getById(id);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' });
    }
    if (!existingCheckin) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habitCheckins.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    if (existingCheckin.userId !== userId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habitCheckins.notAuthorizedToUpdate'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    return Store.habitCheckins.skip(id, notes)
        .then((checkin) => res.status(200).send(checkin))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' }));
};

// DELETE

/**
 * How long after completing a check-in its owner may still undo it (#3458). The streak goes
 * back (`HabitCheckinsStore.undo`), but XP and leaderboard points stay paid, so an unlimited
 * undo would keep points for days that were never done. A short window keeps undo for what it
 * is for — a mis-tap. A check-in that
 * was never completed (pending, skipped, missed) earned nothing and stays deletable. One that was
 * completed and then marked skipped still has its `completedAt`, and the window still applies.
 */
export const CHECKIN_UNDO_WINDOW_MS = 5 * 60 * 1000;

export const isPastUndoWindow = (checkin: any, now: number = Date.now()): boolean => {
    if (checkin?.status !== 'completed' && !checkin?.completedAt) {
        return false;
    }
    const doneAt = new Date(checkin.completedAt || checkin.createdAt).getTime();
    // No usable timestamp on a completed check-in: refuse rather than allow an open-ended undo.
    return !Number.isFinite(doneAt) || now - doneAt > CHECKIN_UNDO_WINDOW_MS;
};

const deleteCheckin: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;

    // Guarded: a malformed uuid rejects, and an unguarded await hangs.
    let existingCheckin;
    try {
        existingCheckin = await Store.habitCheckins.getById(id);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' });
    }
    if (!existingCheckin || existingCheckin.userId !== userId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habitCheckins.notFoundOrNotAuthorizedToDelete'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }
    if (isPastUndoWindow(existingCheckin)) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habitCheckins.undoWindowClosed'),
            statusCode: 409,
            errorCode: ErrorCodes.BAD_REQUEST,
            resBody: { reason: 'undoWindowClosed' },
        });
    }

    return Store.habitCheckins.undo(id, userId)
        .then(async (deleted) => {
            if (!deleted) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.habitCheckins.notFoundOrNotAuthorizedToDelete'),
                    statusCode: 404,
                    errorCode: ErrorCodes.NOT_FOUND,
                });
            }

            // Deleting the only check-in for a day re-opens that day for the app-level daily
            // streak — the rule is symmetric with crediting it, or a deleted check-in would
            // leave a day upheld by nothing. Only today and yesterday are re-opened; older
            // days are already finalized history.
            if (deleted.localDate) {
                const [deletingUser] = await Store.users.getUserById(userId, ['id', 'settingsTimezone']).catch(() => [] as any[]);
                const timeZone = resolveCheckinTimeZone(deletingUser?.settingsTimezone);
                await onCheckinDeleted({
                    userId,
                    localDate: UserDailyStreaksStore.dateToString(deleted.localDate),
                    today: getLocalDate(timeZone),
                    headers: req.headers,
                }).catch((err) => logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Failed to re-open the daily streak after a check-in delete'],
                    traceArgs: { 'error.message': err?.message, 'user.id': userId, 'checkin.id': id },
                }));
            }

            return res.status(200).send({ deleted: true });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' }));
};

export {
    createCheckin,
    shareCheckin,
    getCheckin,
    getCheckinProofs,
    getTodayCheckins,
    getCheckinsByDateRange,
    getPactCheckins,
    updateCheckin,
    skipCheckin,
    deleteCheckin,
};
