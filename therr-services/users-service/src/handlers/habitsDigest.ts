import { RequestHandler } from 'express';
import { BrandVariations, HabitGoalTypes, PushNotifications } from 'therr-js-utilities/constants';
import { parseHeaders } from 'therr-js-utilities/http';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../store';
import { markPauseOffers } from './helpers/habitPause';
import { autoContinuePact, getLiveSuccessor, shouldAutoContinuePact } from './helpers/pactAutoContinue';
import enqueueNotification, { EnqueueOutcome } from '../utilities/enqueueNotification';
import handleHttpError from '../utilities/handleHttpError';
import {
    buildHabitLifecycleContext,
    isPhaseEngineEnabled,
    pairKey,
    persistPhaseDecision,
    EMPTY_LIFECYCLE_CONTEXT,
    IHabitPair,
} from '../utilities/habitLifecycleContext';
import { getTodayDateString, shouldNudgeToday, normalizeDateString } from '../utilities/streakHelpers';
import { addDays, getWeekStart } from '../utilities/dailyStreak';
import {
    getCadence,
    getRequiredFrom,
    getWarnableFrom,
    isCheckinPressing,
    isInShortFirstWeek,
    isStreakSafeOn,
    isRequiredOn,
} from '../utilities/habitCadence';
import {
    checkinNudgeDedupeKey,
    createCheckinNudgeAccumulator,
    lastChanceNudgeDedupeKey,
} from '../utilities/checkinNudgeRollup';
import { IReminderSchedule, resolveReminderSchedule } from '../utilities/localReminderSchedule';
import {
    countLearnedReminderTimeUse,
    emptyLearnedReminderTimeCounters,
    ILearnedReminderTimeCounters,
    loadLearnedReminderTimes,
    withLearnedReminderTimes,
} from './helpers/learnedReminderTimes';
import { findUsersLeftToHourlyPass, isHourlyMorningPassEnabled } from './helpers/hourlyMorningPass';
import { createPlusLookup, liveStreakCountForNudge, loadNudgeStreak } from './helpers/liveStreakRead';
import { createNameResolvers } from '../utilities/notificationNames';
import { PACT_EARLY_RENEWAL_DAYS } from '../utilities/pactHelpers';
import { createHabitNotificationPreferenceResolver } from '../utilities/habitNotificationPreferences';
import { IUserHabitReminderRow } from '../store/UserHabitsStore';
import { evaluateAllDailyStreaks } from './helpers/dailyStreak';
import { closeElapsedLeaderboardPeriods } from './helpers/leaderboardPeriods';
import {
    EMPTY_WEEKLY_RECAP_COUNTERS,
    IWeeklyRecapCounters,
    runWeeklyRecapPass,
} from './helpers/weeklyRecapDigest';
import {
    EMPTY_PODIUM_WITHIN_REACH_COUNTERS,
    IPodiumWithinReachCounters,
    runPodiumWithinReachPass,
} from './helpers/podiumWithinReachDigest';
import {
    EMPTY_DEMOTION_RISK_COUNTERS,
    IDemotionRiskCounters,
    runDemotionRiskPass,
} from './helpers/demotionRiskDigest';
import {
    EMPTY_PLEDGE_VERDICT_COUNTERS,
    IPledgeVerdictCounters,
    runPledgeVerdictPass,
} from './helpers/pledgeVerdictDigest';
import {
    EMPTY_OPEN_PACT_SUGGESTION_COUNTERS,
    IOpenPactSuggestionCounters,
    runOpenPactSuggestionPass,
} from './helpers/openPactSuggestionDigest';
import {
    EMPTY_JOIN_REQUEST_EMAIL_COUNTERS,
    IJoinRequestEmailCounters,
    runJoinRequestEmailPass,
} from './helpers/joinRequestEmailDigest';
import {
    EMPTY_OPEN_PACT_HANDOFF_COUNTERS,
    IOpenPactHandoffCounters,
    runOpenPactHandoffPass,
} from './helpers/openPactHandoff';
import {
    emptyOnboardingNurtureCounters,
    IOnboardingNurtureCounters,
    runOnboardingNurturePass,
} from './helpers/onboardingNurtureDigest';
import {
    EMPTY_SOLO_GRACE_REMINDER_COUNTERS,
    ISoloGraceReminderCounters,
    runSoloGraceReminderPass,
} from './helpers/soloGraceReminderDigest';
import { isSoloGraceCheckinRefused } from './helpers/soloHabitAccess';
import {
    EMPTY_PACT_INVITE_REMINDER_COUNTERS,
    IPactInviteReminderCounters,
    runPactInviteReminderPass,
} from './helpers/pactInviteReminderDigest';
import {
    decideNudgeRetention,
    emptyRetentionCounters,
    IRetentionCounters,
    isNewUserMessageCandidate,
    isTooLateForDayTwo,
    isUserBackedOff,
    loadRetentionContext,
    loadUsersWithDevice,
    recordVariantOutcome,
    runComebackLadderPass,
} from './helpers/retentionMessaging';
import { isGooglePlayConfigured } from '../api/googlePlay';
import { IBillingReconcileCounters, runDailyBillingReconcile } from './helpers/subscriptionReconcile';

// Upper bound per run so a runaway pact count can't turn the digest into a
// multi-minute request. Raise (or page the query) when active pacts approach
// this number.
export const DIGEST_MAX_PACTS = 500;
// The reminder pass is per *habit*, not per pact, and most users track more
// habits than they hold pacts — so this is deliberately several times
// DIGEST_MAX_PACTS. Same contract: raise it (or page the query) when the active
// habit count approaches the cap, rather than letting the run silently cover
// only the oldest habits.
export const DIGEST_MAX_HABITS = 2000;
// The warning window is the early-renewal window: the warning's Renew button only works inside it.
const PACT_EXPIRING_WARNING_DAYS = PACT_EARLY_RENEWAL_DAYS;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Kill switch for the daily reminder pass.
 *
 * Defaults **on**, unlike HABIT_PHASE_ENGINE_ENABLED, and for the opposite
 * reason: the phase engine deploys dark because turning it on *removes*
 * reminders from users who get them today, while this pass exists precisely
 * because the users it covers get nothing at all today — a solo habit, or a
 * habit whose streak is at zero, reached no notification path before it. A flag
 * defaulting off would ship the fix and leave the silence in place.
 *
 * It stays a flag because it is the one lever that raises send volume: set
 * HABIT_DAILY_REMINDERS_ENABLED=false to stop the pass without a deploy. Note
 * that the per-user 5/day cap in notificationQueueWorker still applies on top,
 * and nothing is delivered at all unless NOTIFICATION_QUEUE_WORKER_ENABLED is
 * true.
 */
const areDailyRemindersEnabled = (): boolean => process.env.HABIT_DAILY_REMINDERS_ENABLED !== 'false';

/**
 * Kill switch for the evening "last chance" reminder.
 *
 * Defaults **on**, like the daily reminder pass and unlike the phase engine,
 * because it is the half of this feature that makes the other half safe: the
 * morning slot moved earlier in the user's day (see `resolveReminderSchedule`),
 * and without an evening follow-up a user who is reminded at 08:00 and forgets
 * by 21:00 is worse off than before.
 *
 * It stays a flag because it is the only change here that *raises* send volume,
 * and it is the first lever to pull if the numbers say the second push is not
 * earning its place: `HABIT_LAST_CHANCE_REMINDERS_ENABLED=false` stops it
 * without a deploy, leaving per-user local scheduling of the morning nudge
 * intact.
 *
 * Three things already bound the volume it can add, and they are worth stating
 * because "one more push per day" is exactly the change that quietly costs DAU:
 *   - only users with a *live streak* qualify (see `hasLiveStreak` below), so a
 *     user with nothing to lose still gets one reminder a day;
 *   - the slot must fit inside the user's own local evening, before quiet
 *     hours, at least four hours after their morning nudge, or it is dropped;
 *   - the send-time freshness gate suppresses the row entirely if the user has
 *     checked in since — which, on a working day, is most of them.
 */
const areLastChanceRemindersEnabled = (): boolean => process.env.HABIT_LAST_CHANCE_REMINDERS_ENABLED !== 'false';

interface IDigestCounters {
    pactsEvaluated: number;
    // Pacts whose window had passed and that this run closed out. Additive to
    // the shape therr-messaging-automator logs, so an older automator simply
    // does not print it.
    pactsExpired: number;
    // Retained under their original names because therr-messaging-automator logs
    // this exact shape (see its IHabitsDigestCounters). They now count rows
    // *queued*, not pushes sent — the worker decides what actually goes out.
    streakAtRiskSent: number;
    partnerMissedSent: number;
    pactExpiringSent: number;
    // Rows queued by the expiry sweep's announcement — the "your cycle ended,
    // start a new one" push. Unlike its siblings this is not a daily figure:
    // its dedupe key holds no date, so a pact contributes exactly once, ever.
    // It should therefore track `pactsExpired` closely (times members per pact),
    // and a run with `pactsExpired > 0` and `pactEndedSent === 0` means the
    // announcement is failing while the sweep succeeds — the two are separately
    // caught for exactly that reason.
    pactEndedSent: number;
    pactsAutoContinued: number;
    pactAutoContinuedSent: number;
    // Expired pacts that a live renewal already continues; ended without a `pactEnded`.
    pactsSupersededExpired: number;
    // Notifications this run decided on that were already queued for the same
    // period. On a second run of the same day every one of the three types
    // lands here instead, which is what makes re-running the digest a no-op.
    // Only genuine constraint conflicts land here — a failed enqueue is an
    // `error`, so "zeros + deduped" stays a reliable signal for "already ran".
    deduped: number;
    errors: number;
    // Daily reminder pass. `habitsEvaluated` counts rows read from
    // habits.user_habits, so a zero here means the pass is disabled or nobody is
    // tracking a habit — which is the distinction worth drawing first when the
    // complaint is "no notifications". `dailyRemindersSent` counts rows queued.
    habitsEvaluated: number;
    dailyRemindersSent: number;
    // Habits skipped because today is not one of their scheduled days (a 3x/week
    // habit on an off day). Reported so a suspiciously quiet run can be told
    // apart from a mis-parsed cadence.
    remindersNotDue: number;
    // True when the run read exactly DIGEST_MAX_PACTS / DIGEST_MAX_HABITS rows,
    // i.e. the LIMIT was reached and there is very likely a tail this run never
    // looked at. Both queries order oldest-first, so the rows that fall off the
    // end belong to the *newest* users — precisely the cohort the reminder pass
    // exists to reach. Without these flags that tail goes dark silently: the
    // counters keep rising, nothing errors, and the run still looks healthy.
    pactsCapped: boolean;
    habitsCapped: boolean;
    // Lifecycle engine (docs/HABIT_LIFECYCLE_MESSAGING.md). All zero when
    // HABIT_PHASE_ENGINE_ENABLED is not 'true', which is also how a reader tells
    // a run with the engine off from one where nobody happened to cross a gate.
    phasesEvaluated: number;
    habitEstablishedSent: number;
    habitAutomaticitySent: number;
    maintenanceCheckInSent: number;
    comebackSent: number;
    // Nudges the taper suppressed. The single most important number here: it is
    // the only direct evidence the engine is reducing send volume rather than
    // merely adding new message types on top of the existing ones.
    nudgesTapered: number;
    // Check-in nudges removed by the per-user roll-up: candidates recorded minus
    // rows queued. Additive to the shape therr-messaging-automator logs, like
    // `pactsExpired`. This is the number that says whether the burst is actually
    // gone — `streakAtRiskSent + dailyRemindersSent` now counts *users*
    // notified, and this counts the extra pushes they are no longer getting.
    checkinNudgesRolledUp: number;
    // Users whose nudge would only arrive the day after the one this run judged, left to the hourly
    // morning pass (#3833, additive).
    nudgesLeftToHourlyPass: number;
    // Single-habit nudges for a streak with no freezes left that offered "Pause" (additive).
    pauseOffered: number;

    // ---- Evening "last chance" reminders + per-user local scheduling --------
    // Rows queued for the evening slot. The one number that says the feature is
    // on and reaching people. Read it against `streakAtRiskSent`: only a user
    // with a live streak qualifies, so it can never exceed it, and a large gap
    // is explained by the three counters below rather than by a fault.
    lastChanceSent: number;
    // Users with a live streak whose local day had no room left for a second
    // nudge — the digest reached them late in their evening, their quiet hours
    // had begun, or the two slots would have landed within four hours of each
    // other. Expected to be substantial and non-zero: it counts pushes
    // deliberately *not* sent, which is the point.
    lastChanceNotScheduled: number;
    // Users nudged this run with no live streak anywhere. They get the morning
    // reminder only — loss aversion is the whole justification for a second
    // push in a day, and there is nothing here to lose.
    lastChanceSkippedNoStreak: number;
    // Suppressed by the user's own settings. `remindersMutedByPreference`
    // (settingsPushHabitReminders = false) drops both slots;
    // `lastChanceMutedByPreference` (settingsPushStreakAlerts = false) drops
    // only the evening one. Both columns have existed since the habits schema
    // landed and nothing read either until now, so both read 0 until a client
    // starts writing them.
    remindersMutedByPreference: number;
    lastChanceMutedByPreference: number;
    // Suppressed by a *per-habit* switch rather than the account-wide one — see
    // `20260919000001_habits.user_habits.notificationPrefs.js`. Counted
    // separately from the two above because they answer different questions: the
    // account-wide counters say how many people turned habits pushes off, these
    // say how many kept them on and tuned them, which is the behaviour the
    // per-habit controls exist to produce. Each counts candidates dropped, not
    // users.
    remindersMutedByHabit: number;
    // Solo habits whose 7-day grace ended with no invite and no streak left: a check-in on
    // them is refused with `solo-grace-ended`, so "check in today" would be a promise the
    // server breaks (#3070). The solo-grace-ending push already asked for the invite.
    remindersSoloGraceLocked: number;
    partnerActivityMutedByHabit: number;
    pactUpdatesMutedByHabit: number;
    // Users whose `settingsTimezone` was unset or unusable, who therefore fell
    // back to the digest's own zone and kept exactly the delivery time they had
    // before this feature. Starts at ~100% of recipients and should fall as
    // installs report their timezone on push registration; a flat line means
    // the mobile half never shipped, and this is the only place that shows it.
    usersWithoutTimezone: number;
    // App-level daily streak: users whose local yesterday this run finalized (the same
    // idempotent pass POST /habits/daily-streak/evaluate-all runs), and leaderboard periods
    // closed per brand. Both best-effort — a failure here is logged, not fatal to the digest.
    dailyStreaksEvaluated: number;
    dailyStreakErrors: number;
}

// Weekly recap counters, kept as their own shape rather than flattened in
// alongside the rest: therr-messaging-automator logs the fields above by name
// (its IHabitsDigestCounters), and a nested object is additive there in a way a
// dozen new sibling keys are not.
interface IDigestCountersWithRecap extends IDigestCounters {
    weeklyRecap: IWeeklyRecapCounters;
    // Nested for the same reason as `weeklyRecap`. See helpers/pledgeVerdictDigest.ts.
    pledgeVerdicts: IPledgeVerdictCounters;
    // Nested for the same reason. See helpers/openPactSuggestionDigest.ts.
    openPactSuggestions: IOpenPactSuggestionCounters;
    // Nested for the same reason. See helpers/joinRequestEmailDigest.ts.
    joinRequestEmails: IJoinRequestEmailCounters;
    // Nested for the same reason. See helpers/openPactHandoff.ts.
    openPactHandoffs: IOpenPactHandoffCounters;
    pactInviteReminders: IPactInviteReminderCounters;
    // Nested for the same reason. See helpers/soloGraceReminderDigest.ts.
    soloGraceReminders: ISoloGraceReminderCounters;
    // Nested for the same reason. See helpers/onboardingNurtureDigest.ts.
    onboardingNurture: IOnboardingNurtureCounters;
    // Nested for the same reason. See helpers/podiumWithinReachDigest.ts.
    podiumWithinReach: IPodiumWithinReachCounters;
    // Nested for the same reason. See helpers/demotionRiskDigest.ts.
    demotionRisk: IDemotionRiskCounters;
    // Nested for the same reason. The lapsed-user back-off, the comeback ladder and the
    // first-checkin / day-two messages — see helpers/retentionMessaging.ts.
    retention: IRetentionCounters;
    // Nested for the same reason. Learned reminder times (#3155 Phase 1a): how many check-in
    // nudges used a time learned from the user's check-in history, and whether the history read
    // failed. See helpers/learnedReminderTimes.ts. All zero while the flag is off.
    learnedReminderTime: ILearnedReminderTimeCounters;
    // Nested for the same reason. Play subscription expiry/refund reconcile — see
    // helpers/subscriptionReconcile.ts (#3274). Null when Play billing is not configured.
    billingReconcile: IBillingReconcileCounters | null;
}

/**
 * Daily partner-activity digest — the scheduled half of the HABITS
 * accountability loop. Event-driven pushes (partnerCheckedIn, pactAccepted)
 * only fire when someone acts; this job covers the silence:
 *
 *  - streakAtRisk  → to each member with an active streak who hasn't
 *                    completed today's check-in, delivered at their local
 *                    morning.
 *  - eveningCheckIn → the "last chance" escalation, delivered mid-to-late in
 *                    the *user's own* evening to those same people, and only
 *                    if they still have not checked in by the time it drains.
 *  - partnerMissedDay → to the other members when a member failed to
 *                    complete yesterday's check-in.
 *  - pactExpiring  → to all active members when the pact ends within 3 days.
 *  - pactEnded     → to all active members the run their pact is swept into
 *                    `expired`, carrying the renew action. Once per pact ever,
 *                    not once per day.
 *  - weeklyRecap   → to every user whose *local* day is a Monday and who
 *                    logged at least one check-in in the week that just
 *                    closed. Once per user per week ever, not once per day —
 *                    see helpers/weeklyRecapDigest.ts.
 *  - pledgeMissed  → on a pledged member's local Monday, when the week that
 *                    just closed missed the pact habit they pledged against
 *                    and no streak freeze covered it. Once per pledged pact
 *                    per week — see helpers/pledgeVerdictDigest.ts.
 *
 * It also sweeps pacts whose window has passed into `expired` before reading
 * the active set — see the sweep below.
 *
 * Designed to be triggered once per day by an internal cron (today, a Cloud
 * Scheduler job poking therr-messaging-automator). The route is deliberately
 * NOT registered in the API gateway, so it is unreachable from the public
 * internet.
 *
 * ONE FIRING, PER-USER DELIVERY TIMES. That single daily firing used to be the
 * delivery time as well — every row was queued with `scheduledFor = now()`, so
 * "run it in the evening" meant evening in America/Chicago and 02:00 in
 * Auckland. It now decides *what* to send at 14:00 UTC and *when* per user,
 * via `utilities/localReminderSchedule.ts` and the `scheduledFor` column the
 * queue was built with. Cloud Scheduler's free tier is 3 jobs and all 3 are
 * spoken for (docs/CROSS_REPO_INTEGRATION.md §4), so more firings were never
 * the answer; the queue is.
 *
 * The cost of deciding hours before sending is that the decision can go stale —
 * the user checks in at lunchtime and the evening row still says their streak
 * is on the line. `utilities/checkinNudgeFreshness.ts` re-checks at send time
 * and drops the row, which is what makes the deferral safe.
 *
 * SAFE TO RE-RUN. This handler decides *what* to notify; it queues rather than
 * sends, and every dedupe key it writes is stamped with the period it belongs
 * to, so a second run in the same day collides on
 * `main.notificationQueue`'s UNIQUE (brandVariation, userId, dedupeKey) and
 * inserts nothing. That constraint replaces the standing "never add a second
 * trigger path" convention — a retry, an overlapping scheduler firing or a
 * manual curl now costs a wasted read pass rather than a duplicate push.
 * The keys are the whole mechanism: see docs/NOTIFICATION_QUEUE_DESIGN.md.
 */
const runDailyHabitsDigest: RequestHandler = async (req: any, res: any) => {
    // No `locale` here on purpose. The request is the scheduler's, not any
    // recipient's — therr-messaging-automator hardcodes `x-localecode: en-us` —
    // so a header locale stamped on every row sent Spanish and French-Canadian
    // users their pushes in English. Each row takes its recipient's own
    // `settingsLocale` instead; see `getRecipientLocale` below.
    const {
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);

    // main.notificationQueue deliberately has no default for brandVariation, and
    // the worker only ever claims rows under a known BrandVariations value — a
    // row filed under '' would sit pending forever.
    //
    // Pinned to HABITS rather than taken from the header. Everything this handler
    // reads lives in the `habits.*` schema, which carries no brandVariation column
    // precisely because the whole schema belongs to Friends with Habits (see the
    // archetype note in 20260815000001_habits.user_habits.js). Every row it acts on
    // is a HABITS row regardless of what the caller claims to be.
    //
    // `enqueueNotification`, though, files rows under whatever brand it is given,
    // and brandVariation leads the UNIQUE (brandVariation, userId, dedupeKey)
    // constraint. A wrong header would therefore write habit reminders into another
    // brand's partition, where they dedupe against the wrong keys and are claimed by
    // the wrong app's worker — with nothing failing anywhere.
    //
    // Coerced rather than rejected. The one production caller
    // (therr-messaging-automator's habitsDigest.ts) hardcodes
    // `x-brand-variation: habits`, so a mismatch is a misconfiguration — but this
    // pass exists because a cohort of users was getting no notification at all, and
    // answering 400 would put them back there. Filing under the correct brand and
    // logging the discrepancy keeps the reminders flowing and still makes it visible.
    const brand = BrandVariations.HABITS;
    if (brandVariation && brandVariation !== BrandVariations.HABITS) {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: [
                `Habits digest called with x-brand-variation '${brandVariation}'; `
                + 'the habits schema is single-brand, so notifications were filed under '
                + `'${BrandVariations.HABITS}' regardless. Check the caller's headers.`,
            ],
            traceArgs: { 'pushNotification.brandVariation': String(brandVariation) },
        });
    }

    const counters: IDigestCountersWithRecap = {
        weeklyRecap: { ...EMPTY_WEEKLY_RECAP_COUNTERS },
        pledgeVerdicts: { ...EMPTY_PLEDGE_VERDICT_COUNTERS },
        openPactSuggestions: { ...EMPTY_OPEN_PACT_SUGGESTION_COUNTERS },
        joinRequestEmails: { ...EMPTY_JOIN_REQUEST_EMAIL_COUNTERS },
        openPactHandoffs: { ...EMPTY_OPEN_PACT_HANDOFF_COUNTERS },
        pactInviteReminders: { ...EMPTY_PACT_INVITE_REMINDER_COUNTERS },
        soloGraceReminders: { ...EMPTY_SOLO_GRACE_REMINDER_COUNTERS },
        onboardingNurture: emptyOnboardingNurtureCounters(),
        podiumWithinReach: { ...EMPTY_PODIUM_WITHIN_REACH_COUNTERS },
        demotionRisk: { ...EMPTY_DEMOTION_RISK_COUNTERS },
        retention: emptyRetentionCounters(),
        learnedReminderTime: emptyLearnedReminderTimeCounters(),
        billingReconcile: null,
        pactsEvaluated: 0,
        pactsExpired: 0,
        streakAtRiskSent: 0,
        partnerMissedSent: 0,
        pactExpiringSent: 0,
        pactEndedSent: 0,
        pactsAutoContinued: 0,
        pactAutoContinuedSent: 0,
        pactsSupersededExpired: 0,
        deduped: 0,
        errors: 0,
        habitsEvaluated: 0,
        dailyRemindersSent: 0,
        remindersNotDue: 0,
        pactsCapped: false,
        habitsCapped: false,
        phasesEvaluated: 0,
        habitEstablishedSent: 0,
        habitAutomaticitySent: 0,
        maintenanceCheckInSent: 0,
        comebackSent: 0,
        nudgesTapered: 0,
        checkinNudgesRolledUp: 0,
        nudgesLeftToHourlyPass: 0,
        pauseOffered: 0,
        lastChanceSent: 0,
        lastChanceNotScheduled: 0,
        lastChanceSkippedNoStreak: 0,
        remindersMutedByPreference: 0,
        lastChanceMutedByPreference: 0,
        remindersMutedByHabit: 0,
        remindersSoloGraceLocked: 0,
        partnerActivityMutedByHabit: 0,
        pactUpdatesMutedByHabit: 0,
        usersWithoutTimezone: 0,
        dailyStreaksEvaluated: 0,
        dailyStreakErrors: 0,
    };

    // The run's own day, in UTC, used for dedupe keys and for the batch reads below that ask
    // one date of every user at once.
    //
    // A habit day is now the user's own calendar day (`resolveCheckinHabitDate`), so this only
    // lines up for users whose local date matches UTC's at the moment the digest fires —
    // 09:00 America/Chicago, i.e. 14:00–15:00 UTC, which covers everyone except UTC+9 or 10
    // and east. For those zones the digest reasons about their yesterday, and their check-in nudge is
    // left to the hourly morning pass (`findUsersLeftToHourlyPass`, #3833). The gap predates this
    // module and is not made worse by the local habit day: what the local day *fixes* here is
    // the opposite error, where a check-in logged at 20:00 in Chicago was stamped with
    // tomorrow's UTC date and made the next morning's reminder think the user had already
    // shown up. Per-user local dates for these reads need `getActiveForReminders` to take a
    // date per user — tracked separately.
    const today = getTodayDateString();
    const yesterday = normalizeDateString(new Date(Date.now() - MS_PER_DAY));

    // Daily-streak finalization and leaderboard period close ride the digest's once-a-day
    // firing so they run in production without a second scheduler job. Both are idempotent,
    // so the dedicated internal endpoint can additionally run hourly without double effect.
    // Runs first: the streak state the reminders below describe should be as of yesterday.
    await Promise.all([
        evaluateAllDailyStreaks()
            .then((result) => {
                counters.dailyStreaksEvaluated = result.usersEvaluated;
                counters.dailyStreakErrors = result.errors;
            })
            .catch((err: any) => {
                counters.dailyStreakErrors += 1;
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Daily streak evaluate-all failed inside the habits digest'],
                    traceArgs: { 'error.message': err?.message },
                });
            }),
        closeElapsedLeaderboardPeriods(),
        // Revoke premium for lapsed or refunded purchases. Rides this firing for the same
        // reason the streak pass does: no spare scheduler job. Never throws; idempotent.
        isGooglePlayConfigured()
            ? runDailyBillingReconcile().then((result) => {
                counters.billingReconcile = result;
            })
            : Promise.resolve(),
    ]);

    /**
     * The recipient's own locale, memoized for the run.
     *
     * One read per distinct recipient rather than per row: the digest notifies
     * the same pact members several times over. The promise is cached, not the
     * value, so two passes racing on one user share a single read. A failed read
     * falls back to `en-us` rather than dropping the notification — a push in the
     * wrong language is better than none, and it is what every run before this
     * one sent anyway.
     */
    const recipientLocaleCache = new Map<string, Promise<string>>();
    const getRecipientLocale = (userId: string): Promise<string> => {
        if (!recipientLocaleCache.has(userId)) {
            recipientLocaleCache.set(
                userId,
                Store.users.findUser({ id: userId }, ['settingsLocale'])
                    .then((rows: any[]) => rows?.[0]?.settingsLocale || 'en-us')
                    .catch(() => 'en-us'),
            );
        }
        return recipientLocaleCache.get(userId) as Promise<string>;
    };

    /**
     * Resolves true when a row was queued. `enqueueNotification` never throws, so
     * a queue failure is reported rather than aborting the pact loop — but it is
     * counted under `errors`, NOT under `deduped`. The two are the same "nothing
     * was inserted" from here, and conflating them would make a dead queue (no
     * table, exhausted write pool) report as a clean second run of the day, which
     * is precisely the distinction the caller uses these counters to draw.
     */
    const queuePushOutcome = async (
        toUserId: string,
        type: PushNotifications.Types,
        dedupeKey: string,
        extras: Record<string, any> = {},
        // Omitted means "as soon as the worker next ticks", which is what every
        // notification here did before per-user local scheduling existed. Only
        // the two check-in slots pass a value. Defaulted rather than declared
        // optional so it can follow `extras`, which is itself defaulted.
        scheduledFor: Date | undefined = undefined,
    ): Promise<EnqueueOutcome> => {
        const outcome = await enqueueNotification({
            brandVariation: brand,
            toUserId,
            type,
            dedupeKey,
            // The worker reads `locale` and `whiteLabelOrigin` off the payload
            // when it builds the send, so they have to travel with the row —
            // by the time it drains, this request's headers are long gone.
            // The locale is the recipient's, never the request's.
            payload: { ...extras, locale: await getRecipientLocale(toUserId), whiteLabelOrigin },
            scheduledFor,
        });
        if (outcome === 'duplicate') {
            counters.deduped += 1;
        } else if (outcome === 'failed') {
            counters.errors += 1;
        }
        return outcome;
    };

    /**
     * Boolean form, for the notifications whose only job is to be counted.
     *
     * The lifecycle notifications use `queuePushOutcome` directly because they
     * must distinguish 'duplicate' from 'failed': a duplicate means the row is
     * already queued and the user's maintenance stage should advance, while a
     * failure must leave that stage open so the next run retries it. Collapsing
     * the two to a boolean here would silently consume a check-in nobody sent.
     */
    const queuePush = async (
        toUserId: string,
        type: PushNotifications.Types,
        dedupeKey: string,
        extras: Record<string, any> = {},
        scheduledFor: Date | undefined = undefined,
    ): Promise<boolean> => (await queuePushOutcome(toUserId, type, dedupeKey, extras, scheduledFor)) === 'queued';

    try {
        // Memoized for the run. Shared with the inline check-in path
        // (handlers/habitCheckins.ts) so the same partner is named the same way
        // whichever notification reaches the user — they disagreed before.
        //
        // Built before the expiry sweep because the sweep now notifies, and its
        // copy names the habit.
        const {
            getHabitName, getHabitCadence, getHabitCadenceEffectiveFrom, getUserDisplayName,
        } = createNameResolvers();

        /**
         * The per-habit notification switches, for every gate in this run.
         *
         * Created here rather than next to the accumulator below because the
         * expired-pact sweep is the first thing that notifies, and it runs before
         * the reminder query exists. It is seeded from `remindableHabits` as soon
         * as that read lands — those rows already carry the four columns, so the
         * whole reminder pass then costs no extra reads, and the pact loop only
         * pays for members whose habit is archived or fell outside
         * `DIGEST_MAX_HABITS`.
         *
         * Every lookup fails open (everything on); see the resolver for why
         * silence is the wrong way to fail.
         */
        const habitNotificationPrefs = createHabitNotificationPreferenceResolver();

        const isPlus = createPlusLookup();

        /**
         * The user's own date when this run's nudge reaches them. East of Europe the run is at night,
         * and the nudge waits for the next morning.
         */
        const getNudgeArrivalDate = async (userId: string): Promise<string> => {
            const preferences = await Store.users.getHabitReminderPreferences([userId]);
            return resolveReminderSchedule(preferences[userId] || {}, new Date(), { jitterSeed: userId }).morningLocalDate;
        };

        /**
         * A member's live streak on a habit, for the pact renewal copy. 0 for none, a broken one,
         * or a failed read — the copy then simply omits the streak rather than citing a wrong one.
         */
        const getLiveStreakCount = async (userId: string, habitGoalId: string): Promise<number> => {
            try {
                const streak = await Store.streaks.getByUserAndHabit(userId, habitGoalId);
                if (!streak || !streak.isActive) {
                    return 0;
                }
                // Judged as it stands today (#3285): the stored count is only corrected at the
                // next check-in, so a lapsed member's renewal copy cited a streak already gone.
                return liveStreakCountForNudge(
                    streak,
                    await getHabitCadence(habitGoalId),
                    await getHabitCadenceEffectiveFrom(habitGoalId),
                    today,
                );
            } catch {
                return 0;
            }
        };

        // Close out pacts whose window has passed, before anything reads the
        // active set.
        //
        // `PactsStore.expire()`, `PactsStore.getExpiredPacts()` and
        // `pactHelpers.shouldExpirePact` have all existed since the pact schema
        // landed and nothing has ever called any of them, so a pact reached its
        // endDate and simply stayed `active` forever: still drawing digest
        // reads, still rendering as in-flight, still counting against the
        // one-live-pact-per-habit rule that gates renewal.
        //
        // Sweeping first is what stops a pact being warned that it expires in
        // zero days on the same run that ends it. A failure here is logged and
        // the digest continues — an unswept pact is the behaviour every run
        // before this one had.
        const expiredPacts = await Store.pacts.getExpiredPacts().catch((err: any) => {
            counters.errors += 1;
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: [err?.message, 'Habits digest: failed to read expired pacts'],
            });
            return [] as any[];
        });
        // eslint-disable-next-line no-restricted-syntax
        for (const expiring of expiredPacts) {
            // Already continued: a member renewed by hand, or an earlier run auto-continued it and
            // then failed to expire it. Its members are in the next cycle, so the pact just ends —
            // no `pactEnded`, whose renew offer `renewPact` would refuse with a successor live.
            // A failed read falls through to the paths below, as every run before this one did.
            // eslint-disable-next-line no-await-in-loop
            const liveSuccessor = await getLiveSuccessor(expiring.id).catch(() => undefined);
            if (liveSuccessor) {
                try {
                    // eslint-disable-next-line no-await-in-loop
                    await Store.pacts.expire(expiring.id);
                    counters.pactsExpired += 1;
                    counters.pactsSupersededExpired += 1;
                } catch (err: any) {
                    counters.errors += 1;
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: [err?.message, 'Habits digest: failed to expire a superseded pact'],
                        traceArgs: { pactId: expiring.id, 'successor.id': liveSuccessor.id },
                    });
                }
                // eslint-disable-next-line no-continue
                continue;
            }

            // Auto-continue (#3271, helpers/pactAutoContinue.ts): a pact whose members all checked
            // in during its final week, and still track the habit, starts its next cycle with
            // everyone still active, instead of ending and asking the partner to accept again.
            // Anything that fails here falls through to the ordinary end below, which is what every run before this one did.
            let continuedPact: any = null;
            let continuingMembers: any[] = [];
            try {
                // eslint-disable-next-line no-await-in-loop
                continuingMembers = (await Store.pactMembers.getByPactId(expiring.id))
                    .filter((m: any) => m.status === 'active');
                // eslint-disable-next-line no-await-in-loop
                if (await shouldAutoContinuePact(expiring, continuingMembers)) {
                    // eslint-disable-next-line no-await-in-loop
                    continuedPact = await autoContinuePact(expiring, continuingMembers);
                }
            } catch (err: any) {
                counters.errors += 1;
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: failed to auto-continue pact; ending it instead'],
                    traceArgs: { pactId: expiring.id },
                });
            }

            if (continuedPact) {
                counters.pactsAutoContinued += 1;
                try {
                    // eslint-disable-next-line no-await-in-loop
                    const continuedHabitName = await getHabitName(expiring.habitGoalId);
                    // eslint-disable-next-line no-await-in-loop
                    await habitNotificationPrefs.prime(continuingMembers.map((member: any) => ({
                        userId: member.userId,
                        habitGoalId: expiring.habitGoalId,
                    })));
                    // eslint-disable-next-line no-await-in-loop
                    const continuedQueued = await Promise.all(continuingMembers.map(async (member: any) => {
                        const prefs = habitNotificationPrefs.peek(member.userId, expiring.habitGoalId);
                        if (!prefs.notifyPactUpdates) {
                            counters.pactUpdatesMutedByHabit += 1;
                            return false;
                        }
                        // Dateless key, like pact-ended: a cycle continues exactly once.
                        return queuePush(
                            member.userId,
                            PushNotifications.Types.pactAutoContinued,
                            `pact-auto-continued:${expiring.id}`,
                            {
                                pactId: continuedPact.id,
                                habitName: continuedHabitName,
                                durationDays: Number(continuedPact.durationDays || expiring.durationDays || 30),
                                cycleNumber: Number(continuedPact.renewalCycleNumber || 2),
                            },
                        );
                    }));
                    counters.pactAutoContinuedSent += continuedQueued.filter(Boolean).length;
                } catch (err: any) {
                    counters.errors += 1;
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: [err?.message, 'Habits digest: failed to announce auto-continued pact'],
                        traceArgs: { pactId: expiring.id, 'successor.id': continuedPact.id },
                    });
                }
                // eslint-disable-next-line no-continue
                continue;
            }

            try {
                // eslint-disable-next-line no-await-in-loop
                await Store.pacts.expire(expiring.id);
                counters.pactsExpired += 1;
            } catch (err: any) {
                counters.errors += 1;
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: failed to expire pact'],
                    traceArgs: { pactId: expiring.id },
                });
                // Not notified: the pact is still `active`, so it will be swept
                // — and announced — on the next run. Announcing an end that did
                // not persist would offer a renewal the handler then refuses.
                // eslint-disable-next-line no-continue
                continue;
            }

            try {
                // Tell the members their cycle closed, and offer the renewal in
                // the same breath.
                //
                // This moment is the only one where the offer is real:
                // `isPactRenewable` is false while a pact is active and inside
                // its window, so the renew CTA cannot ride `pactExpiring` three
                // days earlier — it would produce a rejected request. It is also
                // the moment the behaviour-change literature says to make the
                // offer at all: the end of a cycle is a temporal landmark, and
                // landmarks are when people restart (Dai, Milkman & Riis 2014;
                // docs/HABIT_LIFECYCLE_MESSAGING.md § Why the app renews on a
                // cycle).
                //
                // Sent to everyone whose membership was still active, whether or
                // not they saw the pact through. `pactCompleted` deliberately
                // does not serve here: its copy congratulates both partners, and
                // the sweep cannot tell a finisher from someone who dropped out
                // in week one.
                //
                // Keyed on the pact alone, with no date: a pact expires exactly
                // once, so a re-run — or a manual digest firing — must not
                // produce a second one. That is a departure from the
                // period-stamped keys elsewhere in this file, and it is
                // deliberate; the event is not periodic.
                // eslint-disable-next-line no-await-in-loop
                const endedMembers = (await Store.pactMembers.getByPactId(expiring.id))
                    .filter((m: any) => m.status === 'active');
                // eslint-disable-next-line no-await-in-loop
                const endedHabitName = await getHabitName(expiring.habitGoalId);
                // One read for this pact's membership. The sweep runs before the
                // reminder query has seeded the resolver, so unlike the pact loop
                // below these are genuine lookups — bounded by the number of
                // pacts that expired today, which is small.
                // eslint-disable-next-line no-await-in-loop
                await habitNotificationPrefs.prime(
                    endedMembers.map((member: any) => ({
                        userId: member.userId,
                        habitGoalId: expiring.habitGoalId,
                    })),
                );
                // eslint-disable-next-line no-await-in-loop
                const endedQueued = await Promise.all(endedMembers.map(async (member: any) => {
                    const prefs = habitNotificationPrefs.peek(member.userId, expiring.habitGoalId);
                    if (!prefs.notifyPactUpdates) {
                        counters.pactUpdatesMutedByHabit += 1;
                        return false;
                    }
                    return queuePush(
                        member.userId,
                        PushNotifications.Types.pactEnded,
                        `pact-ended:${expiring.id}`,
                        {
                            pactId: expiring.id,
                            habitName: endedHabitName,
                            durationDays: Number(expiring.durationDays || 0),
                            // The renewal offer leads with what they keep: the streak lives on
                            // the habit, not the pact, so it carries into the next cycle.
                            streakCount: await getLiveStreakCount(member.userId, expiring.habitGoalId),
                        },
                    );
                }));
                counters.pactEndedSent += endedQueued.filter(Boolean).length;
            } catch (err: any) {
                // The pact is expired either way — this only costs the
                // announcement. The dedupe key holds no date, so a retry on the
                // next run would queue nothing; a pact that fails here is one
                // whose members are never told, which is why it is logged as its
                // own failure rather than folded into the sweep's.
                counters.errors += 1;
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: failed to announce ended pact'],
                    traceArgs: { pactId: expiring.id },
                });
            }
        }

        const activePacts = await Store.pacts.get({ status: 'active' }, undefined, DIGEST_MAX_PACTS);
        counters.pactsCapped = activePacts.length >= DIGEST_MAX_PACTS;
        if (counters.pactsCapped) {
            logSpan({
                level: 'warn',
                messageOrigin: 'API_SERVER',
                messages: [
                    'Habits digest: active pact count reached DIGEST_MAX_PACTS — '
                    + 'pacts beyond the limit were not evaluated in this run',
                ],
                traceArgs: { 'habitsDigest.limit': DIGEST_MAX_PACTS },
            });
        }

        // Membership is resolved up front rather than inside the notification
        // loop so the lifecycle engine can batch-load its four reads across
        // every (user, habit) pair in the run. Doing it lazily would make the
        // engine O(members · pacts) queries and undo the flat read-pool profile
        // this job's sequential structure exists to protect.
        const loadedPactRecords: { pact: any; members: any[] }[] = [];
        // eslint-disable-next-line no-restricted-syntax
        for (const pact of activePacts) {
            counters.pactsEvaluated += 1;
            try {
                // eslint-disable-next-line no-await-in-loop
                const members = (await Store.pactMembers.getByPactId(pact.id))
                    .filter((m: any) => m.status === 'active');
                if (members.length) {
                    loadedPactRecords.push({ pact, members });
                }
            } catch (err: any) {
                counters.errors += 1;
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: failed to load pact members'],
                    traceArgs: { pactId: pact.id },
                });
            }
        }

        // A member who deactivated their account is out of everything below (#3845): no nudge, no
        // "Day 2" or comeback e-mail, and no telling the others that they missed a day. The queue
        // worker also stops their pushes, but the e-mails go out from here and never reach it.
        // A failed read evaluates everyone, as every run before this one did.
        const deactivatedMemberIds = await Store.users.getDeactivatedIds(
            [...new Set(loadedPactRecords.flatMap(({ members }) => members.map((member: any) => member.userId)))],
        ).catch((err: any) => {
            counters.errors += 1;
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: [err?.message, 'Habits digest: failed to read deactivated pact members'],
            });
            return new Set<string>();
        });
        const pactRecords = loadedPactRecords
            .map(({ pact, members }) => ({
                pact,
                members: members.filter((member: any) => !deactivatedMemberIds.has(member.userId)),
            }))
            .filter(({ members }) => members.length);

        // Every habit anyone is actively tracking — the spine of the reminder
        // pass below, and the reason a solo habit is now reachable at all.
        //
        // Read before the lifecycle context is built so these pairs can be part
        // of it: a solo habit has the same phases as a pact-backed one, and
        // evaluating it here is what stops the new reminder from ignoring the
        // taper that docs/HABIT_LIFECYCLE_MESSAGING.md exists to enforce.
        //
        // A failure is logged and the run continues with no reminder pass. The
        // partner-accountability notifications are the older, load-bearing half
        // of this job and must not be taken down by the newer one.
        const remindableHabits = areDailyRemindersEnabled()
            ? await Store.userHabits.getActiveForReminders(today, getWeekStart(today), DIGEST_MAX_HABITS).catch((err: any) => {
                counters.errors += 1;
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: failed to read trackable habits'],
                });
                return [] as IUserHabitReminderRow[];
            })
            : [];
        // Free: these rows already carry the four notification columns, so every
        // gate below that asks about a habit in this set answers from memory.
        habitNotificationPrefs.seed(remindableHabits);
        counters.habitsEvaluated = remindableHabits.length;
        counters.habitsCapped = remindableHabits.length >= DIGEST_MAX_HABITS;
        if (counters.habitsCapped) {
            // The reminder pass orders by `startedAt ASC`, so the habits that fall
            // off the end are the most recently started ones — new users, who are
            // exactly who a daily reminder is meant to retain. Raise the limit or
            // page the query; do not let this warning become routine.
            logSpan({
                level: 'warn',
                messageOrigin: 'API_SERVER',
                messages: [
                    'Habits digest: trackable habit count reached DIGEST_MAX_HABITS — '
                    + 'the newest habits were not evaluated in this run',
                ],
                traceArgs: { 'habitsDigest.limit': DIGEST_MAX_HABITS },
            });
        }

        // One lifecycle decision per (user, habit), deduplicated across pacts:
        // a user pursuing one goal through two pacts has one habit, and must
        // taper, celebrate and be checked in on exactly once.
        const engineEnabled = isPhaseEngineEnabled();
        const uniquePairs = new Map<string, IHabitPair>();
        if (engineEnabled) {
            pactRecords.forEach(({ pact, members }) => {
                members.forEach((member: any) => {
                    uniquePairs.set(pairKey(member.userId, pact.habitGoalId), {
                        userId: member.userId,
                        habitGoalId: pact.habitGoalId,
                    });
                });
            });
            remindableHabits.forEach((habit) => {
                uniquePairs.set(pairKey(habit.userId, habit.habitGoalId), {
                    userId: habit.userId,
                    habitGoalId: habit.habitGoalId,
                });
            });
        }
        // A paused habit has no lifecycle while it is paused: no milestone, no maintenance
        // check-in, and above all no "want to restart?" comeback — the user already told us
        // they stepped away, and the pause's own 7/14/30-day reminders cover coming back.
        // Fails open (a read failure evaluates everyone), like every other gate in this run.
        if (uniquePairs.size) {
            const pausedPairs = await Store.habitPauses
                .getOpenPairKeys([...uniquePairs.values()].map((pair) => pair.userId))
                .catch(() => new Set<string>());
            pausedPairs.forEach((key) => uniquePairs.delete(key));
        }
        const lifecycle = engineEnabled
            ? await buildHabitLifecycleContext([...uniquePairs.values()], today)
            : EMPTY_LIFECYCLE_CONTEXT;
        counters.phasesEvaluated = Object.keys(lifecycle.decisions).length;

        // Check-in history for everyone this run might notify, in one read: who has gone quiet
        // (and so gets the comeback ladder instead of daily nudges), whose first check-in was
        // yesterday, and who picked a habit but never checked in. A failed read backs nobody
        // off — see helpers/retentionMessaging.ts for why that is the right way to fail.
        const retention = await loadRetentionContext(
            [
                ...pactRecords.flatMap(({ members }) => members.map((member: any) => member.userId)),
                ...remindableHabits.map((habit) => habit.userId),
            ],
            today,
            counters.retention,
        );
        // Users the lifecycle engine sends its own `habitComeback` this run. The ladder stays out
        // of their way: one "come back" a day is the most anyone should get.
        const lifecycleComebackUsers = new Set<string>();
        const pactMembersById = new Map(pactRecords.map(({ pact, members }) => [pact.id, members]));
        /** The other active member's display name, for copy that says who is counting on them. */
        const getPartnerName = async (pactId: string | null | undefined, userId: string): Promise<string | undefined> => {
            const members = pactId ? pactMembersById.get(pactId) : undefined;
            const partner = (members || []).find((member: any) => member.userId !== userId);
            return partner ? getUserDisplayName(partner.userId) : undefined;
        };

        // Tracks which (user, habit) pairs have already had their lifecycle
        // notifications queued and their phase persisted this run. Without it a
        // user in two pacts on the same goal would be processed twice; the
        // queue's dedupe key would still stop the duplicate *push*, but the
        // second pass would also write `lastComebackAt` and advance the
        // maintenance stage a second time.
        const lifecycleHandled = new Set<string>();

        /**
         * (user, habit) pairs the pact loop has already spoken to about today's
         * check-in. The daily-reminder pass reads it to stay out of the way:
         * `streakAtRisk` is the stronger, streak-aware message and wins wherever
         * both apply.
         */
        const nudgedPairs = new Set<string>();

        /**
         * Every "go check in" nudge this run decides on, collected per user and
         * queued as ONE notification each at the end of the run.
         *
         * Both the pact loop and the reminder pass feed it. Nothing here is
         * enqueued until `drain()` below, which is what turns a user's five
         * near-identical pushes into one — see checkinNudgeRollup for why the
         * collapse happens at the producer rather than at the worker.
         */
        const checkinNudges = createCheckinNudgeAccumulator();

        /**
         * Milestones, maintenance check-ins and the comeback offer for one
         * (user, habit) pair — plus the phase write that records what was
         * delivered.
         *
         * Lifted out of the pact loop because the lifecycle belongs to the *habit*,
         * not to the pact: a solo habit has exactly the same phases, and until the
         * daily-reminder pass below existed there was simply no code path that
         * reached one. `lifecycleHandled` keeps it to once per pair per run, which
         * matters in both directions now — a user pursuing one goal through two
         * pacts, and a habit visited by both the pact loop and the reminder pass.
         */
        const queueLifecycleNotifications = async (
            userId: string,
            habitGoalId: string,
            habitName: string,
        ): Promise<void> => {
            const key = pairKey(userId, habitGoalId);
            const decision = lifecycle.decisions[key];
            if (!decision || lifecycleHandled.has(key)) {
                return;
            }
            lifecycleHandled.add(key);
            const dayCount = lifecycle.ages[key] || 0;
            const { consistencyPercent } = decision;
            const delivered: { maintenanceStage?: number; comeback?: boolean } = {};

            if (decision.milestone === 'established') {
                // Keyed on the date the taper happened: a habit that
                // lapses and is rebuilt earns this again, and should.
                const queued = await queuePush(
                    userId,
                    PushNotifications.Types.habitEstablished,
                    `habit-established:${habitGoalId}:${today}`,
                    {
                        habitId: habitGoalId, habitName, dayCount, consistencyPercent,
                    },
                );
                if (queued) counters.habitEstablishedSent += 1;
            }

            if (decision.milestone === 'automaticity') {
                const queued = await queuePush(
                    userId,
                    PushNotifications.Types.habitAutomaticity,
                    `habit-automaticity:${habitGoalId}:${today}`,
                    {
                        habitId: habitGoalId, habitName, dayCount, consistencyPercent,
                    },
                );
                if (queued) counters.habitAutomaticitySent += 1;
            }

            if (decision.maintenanceDue !== undefined) {
                const anchor = lifecycle.rows[key]?.establishedAt
                    ? normalizeDateString(lifecycle.rows[key].establishedAt as string)
                    : today;
                // The anchor is in the key so that a habit which
                // lapsed and re-established can receive the 30/60/90
                // sequence again against its new establishment,
                // rather than colliding with the old cycle's keys.
                const outcome = await queuePushOutcome(
                    userId,
                    PushNotifications.Types.habitMaintenanceCheckIn,
                    `habit-maintenance:${habitGoalId}:${anchor}:${decision.maintenanceDue}`,
                    {
                        habitId: habitGoalId,
                        habitName,
                        dayCount: decision.maintenanceDue,
                        consistencyPercent,
                    },
                );
                if (outcome === 'queued') counters.maintenanceCheckInSent += 1;
                // 'duplicate' counts as delivered: the row is already
                // in the queue for this stage, so advancing is right.
                // Only a hard failure leaves the stage open to retry.
                if (outcome !== 'failed') delivered.maintenanceStage = decision.maintenanceDue;
            }

            if (decision.comebackDue) {
                const outcome = await queuePushOutcome(
                    userId,
                    PushNotifications.Types.habitComeback,
                    `habit-comeback:${habitGoalId}:${today}`,
                    {
                        habitId: habitGoalId,
                        habitName,
                        bestStreakCount: lifecycle.bestStreaks[key] || 0,
                    },
                );
                if (outcome === 'queued') counters.comebackSent += 1;
                if (outcome !== 'failed') {
                    delivered.comeback = true;
                    lifecycleComebackUsers.add(userId);
                }
            }

            await persistPhaseDecision(userId, habitGoalId, decision, today, delivered)
                .catch((err: any) => {
                    counters.errors += 1;
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: [err?.message, 'Habits digest: failed to persist habit phase'],
                        traceArgs: { 'user.id': userId, habitGoalId },
                    });
                });
        };

        // Sequential per pact keeps DB pressure flat; the run is a background
        // job where total wall time matters far less than read-pool spikes.
        // eslint-disable-next-line no-restricted-syntax
        for (const { pact, members } of pactRecords) {
            try {
                // eslint-disable-next-line no-await-in-loop
                const habitName = await getHabitName(pact.habitGoalId);
                // A pact's cadence is its goal's, shared by every member — that is the right
                // semantic for an agreement, and it is why one lookup covers the whole loop.
                // eslint-disable-next-line no-await-in-loop
                const pactCadence = await getHabitCadence(pact.habitGoalId);

                // One read for this pact's whole membership, before anything
                // below asks about a single member. Most of these are already
                // cached from the reminder pass's seed; this covers the rest
                // (archived habits, habits past DIGEST_MAX_HABITS) without a
                // round trip per member per notification.
                // eslint-disable-next-line no-await-in-loop
                await habitNotificationPrefs.prime(
                    members.map((member: any) => ({ userId: member.userId, habitGoalId: pact.habitGoalId })),
                );

                // Pact expiring soon → warn every active member (once per run)
                if (pact.endDate) {
                    const daysRemaining = Math.ceil((new Date(pact.endDate).getTime() - Date.now()) / MS_PER_DAY);
                    if (daysRemaining > 0 && daysRemaining <= PACT_EXPIRING_WARNING_DAYS) {
                        // Keyed on the date rather than on daysRemaining: the pact
                        // is meant to warn once a day for its last three days, and
                        // a run either side of midnight would otherwise compute a
                        // different daysRemaining for the same calendar day and
                        // queue a second warning.
                        // eslint-disable-next-line no-await-in-loop
                        const queued = await Promise.all(members.map(async (member: any) => {
                            const prefs = habitNotificationPrefs.peek(member.userId, pact.habitGoalId);
                            if (!prefs.notifyPactUpdates) {
                                counters.pactUpdatesMutedByHabit += 1;
                                return false;
                            }
                            // One-tap renewal from the warning itself: `durationDays` names the
                            // next cycle and selects the Renew button, and the renew handler
                            // accepts an active pact this close to its end (isPactRenewable's
                            // early-renewal window). The streak is what they keep by renewing.
                            return queuePush(
                                member.userId,
                                PushNotifications.Types.pactExpiring,
                                `pact-expiring:${pact.id}:${today}`,
                                {
                                    pactId: pact.id,
                                    habitName,
                                    daysRemaining,
                                    durationDays: Number(pact.durationDays || 0),
                                    streakCount: await getLiveStreakCount(member.userId, pact.habitGoalId),
                                },
                            );
                        }));
                        counters.pactExpiringSent += queued.filter(Boolean).length;
                    }
                }

                // eslint-disable-next-line no-restricted-syntax
                for (const member of members) {
                    // eslint-disable-next-line no-await-in-loop
                    const [todayCheckins, yesterdayCheckins] = await Promise.all([
                        Store.habitCheckins.getByUserAndDate(member.userId, today, pact.habitGoalId),
                        Store.habitCheckins.getByUserAndDate(member.userId, yesterday, pact.habitGoalId),
                    ]);
                    const completedToday = (todayCheckins || []).some((c: any) => c.status === 'completed');
                    const completedYesterday = (yesterdayCheckins || []).some((c: any) => c.status === 'completed');

                    // Only a weekly quota needs the week's running tally to know whether a day
                    // was required; daily and fixed-weekday cadences answer from the date alone.
                    // Fetched per member and only for that cadence, so the common pact pays for
                    // nothing — this loop already runs once per member of up to 500 pacts.
                    let completionsBeforeYesterday = 0;
                    if (pactCadence.kind === 'weeklyQuota') {
                        // eslint-disable-next-line no-await-in-loop
                        const weekRows = await Store.habitCheckins.getByUserAndDateRange(
                            member.userId,
                            getWeekStart(yesterday),
                            yesterday,
                            pact.habitGoalId,
                        ).catch(() => [] as any[]);
                        completionsBeforeYesterday = new Set(
                            (weekRows || [])
                                .filter((c: any) => c.status === 'completed')
                                .map((c: any) => normalizeDateString(c.scheduledDate))
                                .filter((date: string) => date < yesterday),
                        ).size;
                    }

                    // Read here rather than inside the nudge below because both
                    // the taper check and `nudgedPairs` need them.
                    const key = pairKey(member.userId, pact.habitGoalId);
                    const decision = lifecycle.decisions[key];
                    // Cached by the prime above, so this is a map lookup, not a read.
                    const memberPrefs = habitNotificationPrefs.peek(member.userId, pact.habitGoalId);

                    // Lifecycle: milestones, maintenance check-ins and comeback
                    // offers. Runs once per (user, habit) per digest, before the
                    // nudge below, because its decision is what decides whether
                    // that nudge is allowed to go out at all.
                    // eslint-disable-next-line no-await-in-loop
                    await queueLifecycleNotifications(member.userId, pact.habitGoalId, habitName);

                    // Evening nudge: streak on the line and no check-in yet today.
                    //
                    // Gated on the lifecycle decision. With the engine off there
                    // is no decision and this behaves exactly as before — daily,
                    // for anyone with a live streak. With it on, someone who has
                    // demonstrably built the habit gets this every third day, and
                    // someone past the automaticity gate stops getting it.
                    //
                    // Now also gated on the pact's cadence still wanting something this week.
                    // This branch had no cadence gate either, so a 4x/week pact warned its
                    // members their streak was "on the line" on days the habit had already been
                    // satisfied — which is false, and teaches people to ignore the warning that
                    // matters. `completionsBeforeYesterday` is the wrong tally for today, so
                    // the today-relative count is derived from it plus yesterday.
                    // On a Monday yesterday belongs to the previous week, so none of that tally
                    // carries over — carrying it would read last week's met quota as this week's
                    // and silence the Monday nudge.
                    const yesterdayIsThisWeek = yesterday >= getWeekStart(today);
                    const completionsBeforeToday = pactCadence.kind === 'weeklyQuota' && yesterdayIsThisWeek
                        ? completionsBeforeYesterday + (completedYesterday ? 1 : 0)
                        : 0;
                    // And only once the week is close to slipping (`isCheckinPressing`): a
                    // 3x/week pact with six days of room on Monday has no streak "at risk", and
                    // saying so every morning is what teaches people to ignore the warning.
                    const pactWantsCheckinToday = isCheckinPressing(pactCadence, today, completionsBeforeToday);
                    if (!completedToday && pactWantsCheckinToday) {
                        // eslint-disable-next-line no-await-in-loop
                        const storedStreak = await Store.streaks.getByUserAndHabit(member.userId, pact.habitGoalId);
                        // Cached per run, so asking for every member costs one read per habit.
                        // eslint-disable-next-line no-await-in-loop
                        const cadenceEffectiveFrom = await getHabitCadenceEffectiveFrom(pact.habitGoalId);
                        const hasStoredStreak = !!storedStreak && storedStreak.isActive && storedStreak.currentStreak > 0;
                        // A pause only changes the answer for a weekly quota, so only that cadence
                        // pays for the read. A failed one leaves the warning as it would be without a pause.
                        const lastPause = hasStoredStreak && pactCadence.kind === 'weeklyQuota'
                            // eslint-disable-next-line no-await-in-loop
                            ? await Store.habitPauses.getLastClosed(member.userId, pact.habitGoalId).catch(() => undefined)
                            : undefined;
                        const warnableFrom = getWarnableFrom(
                            pactCadence,
                            cadenceEffectiveFrom,
                            storedStreak?.currentStreakStartDate
                                ? normalizeDateString(storedStreak.currentStreakStartDate)
                                : null,
                            lastPause?.resumedOn,
                        );
                        // The live count, not the stored one (#3285): a streak the freezes can
                        // no longer save is not "on the line", it is gone, and this push must
                        // never name it. Such a member falls through to the reminder pass,
                        // which sends the plain, streak-free reminder.
                        const nudgeStreak = hasStoredStreak
                            // eslint-disable-next-line no-await-in-loop
                            ? await loadNudgeStreak({
                                streak: storedStreak,
                                cadence: pactCadence,
                                effectiveFrom: cadenceEffectiveFrom,
                                warnableFrom,
                                today,
                                completionsEarlierThisWeek: completionsBeforeToday,
                                isPlus,
                                getArrivalDate: () => getNudgeArrivalDate(member.userId),
                            })
                            : null;
                        if (nudgeStreak && nudgeStreak.streakCount > 0) {
                            // Claimed either way — queued, tapered, muted or
                            // failed. The reminder pass below covers every tracked
                            // habit, including this one, and must not follow a
                            // streak warning with a generic "get your streak
                            // going" — nor re-add a habit this member has muted.
                            nudgedPairs.add(key);
                            if (!memberPrefs.notifyReminders) {
                                counters.remindersMutedByHabit += 1;
                            } else if (decision && !decision.allowsDailyNudge) {
                                counters.nudgesTapered += 1;
                            } else {
                                // Recorded, not queued. Every check-in nudge this
                                // run decides on — pact-backed or solo — is
                                // collapsed into one notification per user at the
                                // end (see checkinNudgeRollup). Keyed on the habit
                                // goal there, so a habit held through two pacts is
                                // counted once instead of producing the duplicate
                                // this loop and the reminder pass used to send
                                // under two different dedupe keys.
                                checkinNudges.add(member.userId, {
                                    habitGoalId: pact.habitGoalId,
                                    pactId: pact.id,
                                    habitName,
                                    // Its freeze count selects the body that names the safety
                                    // net. Telling someone their streak is on the line while
                                    // silently holding a freeze that would cover tonight is the
                                    // loss aversion without the rule it belongs to.
                                    ...nudgeStreak,
                                    // Muting streak alerts must not be reachable
                                    // through the reminder the user kept: see
                                    // `effectiveStreak` in checkinNudgeRollup.
                                    allowsStreakAlerts: memberPrefs.notifyStreakAlerts,
                                });
                            }
                        }
                    }

                    // Accountability: tell the other members their partner
                    // slipped yesterday. Skip brand-new members whose pact
                    // started today/yesterday (joinedAt after yesterday).
                    //
                    // Also skip a day the habit never asked for. This branch had no cadence
                    // gate at all, so a 4x/week pact accused its members of missing a day on
                    // each of their three off days — the most corrosive possible notification,
                    // because it is both wrong and sent to somebody else.
                    const memberJoinedAt = member.joinedAt || member.createdAt;
                    const joinedBeforeYesterday = !memberJoinedAt
                        || normalizeDateString(memberJoinedAt) < yesterday;
                    // Nor a day of the week they joined in, when too few days were left to meet the
                    // weekly target. A renewed pact dates its members anew although they kept the
                    // habit all along, so its first week is an ordinary one.
                    const requiredFrom = getRequiredFrom(
                        pactCadence,
                        null,
                        memberJoinedAt && !pact.renewedFromPactId ? normalizeDateString(memberJoinedAt) : null,
                    );
                    const yesterdayWasRequired = (!requiredFrom || yesterday >= requiredFrom) && isRequiredOn(
                        pactCadence,
                        yesterday,
                        completionsBeforeYesterday,
                    );
                    // A member who has gone quiet for the back-off window has been reported as
                    // missing on every one of those days already; another one tells the partner
                    // nothing new. The ladder speaks to the member who slipped instead.
                    const missIsNews = !isUserBackedOff(retention, member.userId);
                    if (!completedYesterday && joinedBeforeYesterday && yesterdayWasRequired && !missIsNews) {
                        counters.retention.partnerMissedBackedOff += Math.max(0, members.length - 1);
                    }
                    // Nor a day up to and including the one the habit's target changed (for a weekly
                    // target, that whole week): the member's own streak doesn't count it (#3802).
                    // Nor a day of the week their current streak began in, when that was too short to
                    // meet the target: someone who broke a streak and started again on Friday.
                    // Nor a day they had the habit paused (#3802): they said in advance they would skip it.
                    // For a weekly target that is any week with a paused day, which `countMissedPeriods`
                    // doesn't judge either.
                    // Read last, so only a miss that is about to be reported costs the queries.
                    let missCostNothing = false;
                    if (!completedYesterday && joinedBeforeYesterday && yesterdayWasRequired && missIsNews) {
                        // eslint-disable-next-line no-await-in-loop
                        const cadenceEffectiveFrom = await getHabitCadenceEffectiveFrom(pact.habitGoalId);
                        missCostNothing = isStreakSafeOn(pactCadence, yesterday, cadenceEffectiveFrom);
                    }
                    if (!completedYesterday && joinedBeforeYesterday && yesterdayWasRequired && missIsNews && !missCostNothing
                        && pactCadence.kind === 'weeklyQuota') {
                        // eslint-disable-next-line no-await-in-loop
                        const missedStreak = await Store.streaks.getByUserAndHabit(member.userId, pact.habitGoalId);
                        missCostNothing = !!missedStreak?.currentStreakStartDate && isInShortFirstWeek(
                            pactCadence,
                            yesterday,
                            normalizeDateString(missedStreak.currentStreakStartDate),
                        );
                    }
                    if (!completedYesterday && joinedBeforeYesterday && yesterdayWasRequired && missIsNews && !missCostNothing) {
                        const isWeekly = pactCadence.kind === 'weeklyQuota';
                        const judgedFrom = isWeekly ? getWeekStart(yesterday) : yesterday;
                        // When it can't be read, nobody is told: a missing push is better than a wrong one about someone else.
                        // eslint-disable-next-line no-await-in-loop
                        missCostNothing = await Store.habitPauses
                            .getOverlapping(member.userId, judgedFrom, isWeekly ? addDays(judgedFrom, 6) : yesterday, pact.habitGoalId)
                            .then((pauses) => pauses.length > 0)
                            .catch((err: any) => {
                                logSpan({
                                    level: 'warn',
                                    messageOrigin: 'API_SERVER',
                                    messages: ['Habits digest: could not read pauses; not telling partners about a miss'],
                                    traceArgs: { 'error.message': err?.message, 'pact.id': pact.id },
                                });
                                return true;
                            });
                    }
                    if (!completedYesterday && joinedBeforeYesterday && yesterdayWasRequired && missIsNews && !missCostNothing) {
                        // eslint-disable-next-line no-await-in-loop
                        const partnerName = await getUserDisplayName(member.userId);
                        const otherMembers = members.filter((m: any) => m.userId !== member.userId);
                        // The key names the member who slipped, not the recipient:
                        // the recipient is already part of the unique constraint,
                        // and without the slipping member in the key a pact where
                        // two partners both missed yesterday would queue only the
                        // first notification.
                        // Gated on the *recipient's* switch for this habit, not
                        // the slipping member's. "Dana missed a day — send a
                        // nudge?" is the notification someone means when they say
                        // they want their own reminders but not prompts to chase
                        // a friend, and it is the recipient who asked.
                        // eslint-disable-next-line no-await-in-loop
                        const queued = await Promise.all(otherMembers.map((other: any) => {
                            const otherPrefs = habitNotificationPrefs.peek(other.userId, pact.habitGoalId);
                            if (!otherPrefs.notifyPartnerActivity) {
                                counters.partnerActivityMutedByHabit += 1;
                                return false;
                            }
                            // The recipient is lapsed themselves: "your partner missed a day" is
                            // the nudge they have stopped opening (0 opens on 677 such pushes to real users, 2026-10).
                            if (isUserBackedOff(retention, other.userId)) {
                                counters.retention.partnerMissedBackedOff += 1;
                                return false;
                            }
                            return queuePush(
                                other.userId,
                                PushNotifications.Types.partnerMissedDay,
                                `partner-missed-day:${pact.id}:${member.userId}:${yesterday}`,
                                {
                                    pactId: pact.id,
                                    habitName,
                                    partnerName,
                                },
                            );
                        }));
                        counters.partnerMissedSent += queued.filter(Boolean).length;
                    }
                }
            } catch (err: any) {
                counters.errors += 1;
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: failed to evaluate pact'],
                    traceArgs: { pactId: pact.id },
                });
            }
        }

        // ------------------------------------------------------------------
        // Daily habit reminder.
        //
        // The pact loop above can only reach someone through an active pact,
        // and only warns them when a live streak is on the line. That leaves
        // the two cohorts most in need of a nudge with no notification path at
        // all: someone tracking a habit on their own, and someone whose streak
        // sits at zero because they are new or just broke one. This pass covers
        // both, off habits.user_habits.
        //
        // Nothing here sends. Both this pass and the pact loop above record into
        // `checkinNudges`, which is drained into one notification per user after
        // this loop — so a user tracking four habits is nudged once, not four
        // times.
        //
        // Everything it skips, it skips for a reason worth stating:
        //   - already checked in today   → nothing to remind about
        //   - not due today              → a 3x/week habit on an off day
        //   - tapered by the phase engine → the habit is established; backing
        //                                   off is the whole point of the engine
        //   - already nudged above       → the pact loop recorded this habit
        //                                  with its pact id and streak; adding
        //                                  it again would be the same entry
        // eslint-disable-next-line no-restricted-syntax
        for (const habit of remindableHabits) {
            const key = pairKey(habit.userId, habit.habitGoalId);

            try {
                // Lifecycle first, and unconditionally — before every gate
                // below, including the check-in one.
                //
                // A solo habit had no code path into the engine at all until
                // now, and the day someone crosses the establish gate is
                // usually a day they *did* check in: gating this on
                // `completedToday` would withhold the milestone from exactly
                // the run that earned it, and leave `habits.habit_phases`
                // un-advanced with it. Idempotent per pair per run via
                // `lifecycleHandled`, so this is a no-op for anything the pact
                // loop already handled.
                // eslint-disable-next-line no-await-in-loop
                await queueLifecycleNotifications(habit.userId, habit.habitGoalId, habit.goalName);

                if (habit.completedToday || nudgedPairs.has(key)) {
                    // eslint-disable-next-line no-continue
                    continue;
                }

                // The per-habit switch, which is where "remind me about this one
                // but not that one" is decided. Checked after the lifecycle call
                // above and before every other gate: the lifecycle notifications
                // are celebrations and phase transitions rather than reminders,
                // and `habits.habit_phases` must keep advancing for a habit whose
                // reminders are off or the taper stalls at whatever stage it was
                // in when the user muted it.
                //
                // `habit.notifyReminders` comes straight off the reminder query —
                // no lookup, no await. Tested for an explicit `false` rather than
                // falsiness: the column is NOT NULL DEFAULT true, so an absent
                // value means the row came from somewhere that does not select it
                // yet, and everywhere else in this feature absent means on.
                if (habit.notifyReminders === false) {
                    counters.remindersMutedByHabit += 1;
                    // eslint-disable-next-line no-continue
                    continue;
                }

                // A locked solo-grace habit (#3070). Judged after the cheap gates and before
                // the due-today one, and only reads anything for a row whose grace has ended
                // with no streak — see `isSoloGraceCheckinRefused`.
                // eslint-disable-next-line no-await-in-loop
                if (await isSoloGraceCheckinRefused({
                    userId: habit.userId,
                    row: habit,
                    currentStreak: Number(habit.currentStreak) || 0,
                    hasActivePact: !!habit.activePactId,
                })) {
                    counters.remindersSoloGraceLocked += 1;
                    // eslint-disable-next-line no-continue
                    continue;
                }

                if (!shouldNudgeToday(habit, today)) {
                    counters.remindersNotDue += 1;
                    // eslint-disable-next-line no-continue
                    continue;
                }

                const decision = lifecycle.decisions[key];
                if (decision && !decision.allowsDailyNudge) {
                    counters.nudgesTapered += 1;
                    // eslint-disable-next-line no-continue
                    continue;
                }

                nudgedPairs.add(key);

                const cadence = getCadence(habit);
                const warnableFrom = getWarnableFrom(
                    cadence,
                    habit.cadenceEffectiveFrom,
                    habit.currentStreakStartDate,
                    habit.lastResumedOn,
                );
                // Recorded into the same accumulator the pact loop feeds. A solo
                // habit with a live streak still gets the loss-aversion framing
                // and one without still gets the reminder framing — that choice
                // now happens once per user, over every habit at stake, rather
                // than once per habit.
                checkinNudges.add(habit.userId, {
                    habitGoalId: habit.habitGoalId,
                    pactId: habit.activePactId || undefined,
                    habitName: habit.goalName,
                    // Lets the notification offer "how much did you put away?" inline.
                    // The roll-up drops both again unless this ends up being the user's
                    // only habit today — see the note on the payload fields.
                    isSavingsGoal: habit.goalType === HabitGoalTypes.SAVINGS_GOAL,
                    currencyCode: habit.currencyCode || undefined,
                    allowsStreakAlerts: habit.notifyStreakAlerts,
                    // A broken streak reads 0 here, which picks the plain reminder framing instead of
                    // "your N-day streak is on the line". `completionsEarlierThisWeek` comes back on the
                    // same reminder query.
                    // eslint-disable-next-line no-await-in-loop
                    ...await loadNudgeStreak({
                        streak: {
                            userId: habit.userId,
                            habitGoalId: habit.habitGoalId,
                            currentStreak: Number(habit.currentStreak),
                            isActive: !!habit.streakIsActive,
                            lastCompletedDate: habit.lastCompletedDate,
                            currentStreakStartDate: habit.currentStreakStartDate,
                            gracePeriodDays: Number(habit.gracePeriodDays),
                            graceDaysUsed: Number(habit.graceDaysUsed),
                            shieldRefilledAt: habit.shieldRefilledAt,
                        },
                        cadence,
                        effectiveFrom: habit.cadenceEffectiveFrom,
                        warnableFrom,
                        today,
                        completionsEarlierThisWeek: Number(habit.completionsEarlierThisWeek) || 0,
                        isPlus,
                        getArrivalDate: () => getNudgeArrivalDate(habit.userId),
                    }),
                });
            } catch (err: any) {
                counters.errors += 1;
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: failed to evaluate habit reminder'],
                    traceArgs: { 'user.id': habit.userId, habitGoalId: habit.habitGoalId },
                });
            }
        }

        // ------------------------------------------------------------------
        // Drain the check-in nudges: one notification per user, however many
        // habits and pacts fed it.
        //
        // Deliberately last. Both loops above contribute, and the framing
        // (`streakAtRisk` vs `dailyHabitReminder`) and the streak it cites can
        // only be chosen once every habit at stake for that user is known.
        //
        // One dedupe key per user per day — `checkin-nudge:<today>` — replaces
        // the three period-stamped keys these used to write. A second run of the
        // day still collides and inserts nothing; what changed is that a *first*
        // run now inserts one row where it used to insert several.
        const nudgeRows = checkinNudges.drain();
        counters.checkinNudgesRolledUp = checkinNudges.candidateCount() - nudgeRows.length;

        // A streak that ends tonight with no freezes left gets one more way out: "Pause". The
        // evening "last chance" row is built from the same payload, so it carries the offer too.
        counters.pauseOffered = await markPauseOffers(nudgeRows, today);

        // Reminder settings for everyone this run is about to notify, in one
        // read — the same reason `buildHabitLifecycleContext` batches: a
        // `findUser` per recipient turns a background job into one round trip
        // per user against the read pool.
        //
        // A failure here degrades rather than aborts. An empty map means every
        // user falls back to the digest's own zone and the default quiet hours,
        // which is exactly the behaviour every run before this one had.
        const reminderPreferences = await Store.users
            .getHabitReminderPreferences(nudgeRows.map((row) => row.userId))
            .catch((err: any) => {
                counters.errors += 1;
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: failed to read reminder preferences'],
                });
                return {};
            });

        // Device reach for the users who might get a first-checkin or day-two message, which go by
        // email when there is no device. Only those users: everyone else's row is queued as before
        // and the worker resolves the token at send time.
        const variantCandidates = nudgeRows
            .map((row) => row.userId)
            .filter((userId) => isNewUserMessageCandidate(retention, userId));
        const variantCandidateSet = new Set(variantCandidates);
        const usersWithDevice = retention.messagesEnabled
            ? await loadUsersWithDevice(brand, variantCandidates)
            : null;

        // One instant for the whole drain, so two users in the same zone cannot
        // land on different sides of a minute boundary and get slots that
        // disagree by a minute for no reason.
        const decidedAt = new Date();

        // Learned reminder times (#3155 Phase 1a), for the treatment bucket only. Off by flag, this
        // reads nothing and returns {}; on, a failed read also returns {} and everyone keeps the
        // default times.
        const learnedTimes = await loadLearnedReminderTimes(
            nudgeRows.map((row) => row.userId),
            reminderPreferences,
            decidedAt,
            counters.learnedReminderTime,
        );

        // With the hourly morning pass on (#3155), the check-in nudge keys carry the user's *local*
        // date, the same keys that pass writes. A user it already reached in their own 04:00 hour
        // then collides on the queue's UNIQUE constraint and gets no second row; a user it missed
        // still gets this run's. Off, the keys are the run's UTC date, exactly as before.
        const keyNudgesByLocalDate = isHourlyMorningPassEnabled();

        // Where, in real time, each user's morning and evening slots fall.
        //
        // Seeded with the user id so each slot drifts around its target by a
        // different, reproducible amount each day — a reminder at the same
        // minute every morning is the one people learn to swipe away unread.
        // The dedupe keys below carry the date, not the time, so the drift
        // can never turn into a second row.
        const schedules = new Map(nudgeRows.map((row) => [row.userId, resolveReminderSchedule(
            withLearnedReminderTimes(reminderPreferences[row.userId] || {}, learnedTimes[row.userId]),
            decidedAt,
            { jitterSeed: row.userId },
        )]));

        // Nudges that would arrive on a later day than this run judged go to the hourly pass (#3833).
        // Kept here: a user this run already backed off; one with no device, whose first-checkin or
        // day-two message is an email sent now, unless their day two is over (#3837); and a pact habit
        // the user doesn't track, which that pass never reads.
        const isEmailedNow = (userId: string): boolean => variantCandidateSet.has(userId)
            && !!usersWithDevice && !usersWithDevice.has(userId)
            && !isTooLateForDayTwo(retention, userId, (schedules.get(userId) as IReminderSchedule).localDate);
        const trackedHabits = new Set(remindableHabits.map((habit) => pairKey(habit.userId, habit.habitGoalId)));
        const leftToHourlyPass = await findUsersLeftToHourlyPass(
            nudgeRows
                .filter((row) => !isUserBackedOff(retention, row.userId)
                    && !isEmailedNow(row.userId)
                    && row.payload.habitGoalIds.every((habitGoalId) => trackedHabits.has(pairKey(row.userId, habitGoalId))))
                .map((row) => ({
                    userId: row.userId,
                    timeZone: reminderPreferences[row.userId]?.settingsTimezone,
                    arrivalDate: (schedules.get(row.userId) as IReminderSchedule).morningLocalDate,
                })),
            today,
            decidedAt,
        );

        // eslint-disable-next-line no-restricted-syntax
        for (const row of nudgeRows) {
            const preferences = reminderPreferences[row.userId] || {};

            // The user's own kill switch. `settingsPushHabitReminders` has been
            // a real, defaulted-true column since the habits schema landed and
            // nothing has ever read it, so a user's only control over these
            // pushes was the OS switch — all or nothing. Honoured here rather
            // than at the worker so the row is never written at all.
            if (preferences.settingsPushHabitReminders === false) {
                counters.remindersMutedByPreference += 1;
                // eslint-disable-next-line no-continue
                continue;
            }

            if (leftToHourlyPass.has(row.userId)) {
                counters.nudgesLeftToHourlyPass += 1;
                // eslint-disable-next-line no-continue
                continue;
            }

            // Lapsed users stop here — both slots — and get the comeback ladder below instead.
            // A first check-in or a day-two user gets the day's nudge rewritten as that message
            // (or sent as an email, when there is no device to push to).
            //
            // `partnerName` only when the nudge names one habit backed by one pact: it is the
            // single-habit case that has a partner to name at all. Looked up only for a user who
            // could get a variant — nobody else's copy names the partner.
            const partnerName = variantCandidateSet.has(row.userId)
                // eslint-disable-next-line no-await-in-loop
                ? await getPartnerName(row.payload.pactId, row.userId)
                : undefined;
            const { morningLocalDate, localDate } = schedules.get(row.userId) as IReminderSchedule;
            // eslint-disable-next-line no-await-in-loop
            const retentionDecision = await decideNudgeRetention(
                row,
                retention,
                usersWithDevice,
                partnerName,
                { brandVariation: brand, whiteLabelOrigin },
                counters.retention,
                { push: morningLocalDate, email: localDate },
            );
            if (retentionDecision.action === 'backed-off' || retentionDecision.action === 'emailed') {
                // eslint-disable-next-line no-continue
                continue;
            }
            const variant = retentionDecision.action === 'push' ? retentionDecision.variant : undefined;

            const schedule = schedules.get(row.userId) as IReminderSchedule;
            // Kept, but it still arrives a day after the one it was judged on: the day in between may
            // claim a freeze, so the copy names none (#3833).
            if (schedule.morningLocalDate > today) {
                delete row.payload.freezesRemaining;
            }
            countLearnedReminderTimeUse(schedule, learnedTimes[row.userId], counters.learnedReminderTime);
            if (schedule.usedFallbackTimeZone) {
                counters.usersWithoutTimezone += 1;
            }

            // ---- Morning slot: the streak-status nudge ----------------------
            // Same roll-up, same dedupe key and same counters as before; what
            // changed is `scheduledFor`. A user in Berlin used to receive this
            // at 16:00 local and a user in Auckland at 02:00, because the queue
            // row said "now" and "now" was 14:00 UTC for everybody.
            //
            // `checkinDate` is the user's local date *at delivery*, not the
            // digest's — the notification is about the day it lands on, and
            // that is the day the freshness gate has to check.
            //
            // A variant always goes as `dailyHabitReminder`, whatever framing the roll-up chose:
            // the copy is selected from `messageVariant` on that one type (push-notifications-
            // service), and it keeps the one-press Check In button and the freshness gate.
            // eslint-disable-next-line no-await-in-loop
            const morningOutcome = await queuePushOutcome(
                row.userId,
                variant ? PushNotifications.Types.dailyHabitReminder : row.type,
                checkinNudgeDedupeKey(keyNudgesByLocalDate ? schedule.morningLocalDate : today),
                {
                    ...row.payload,
                    checkinDate: schedule.morningLocalDate,
                    ...(variant ? { messageVariant: variant, partnerName } : {}),
                },
                schedule.morningAt,
            );
            if (variant) {
                recordVariantOutcome(variant, morningOutcome, counters.retention);
            }
            const queued = morningOutcome === 'queued';
            if (queued) {
                // Counted under the type actually queued, so the fields
                // therr-messaging-automator already logs keep meaning "rows of
                // this type queued" — they just no longer double-count a user.
                if (row.type === PushNotifications.Types.streakAtRisk && !variant) {
                    counters.streakAtRiskSent += 1;
                } else {
                    counters.dailyRemindersSent += 1;
                }
            }

            // ---- Evening slot: the "last chance" reminder -------------------
            // Four gates, and each one exists to keep this from becoming the
            // second daily push that teaches people to mute the app.
            if (!areLastChanceRemindersEnabled()) {
                // eslint-disable-next-line no-continue
                continue;
            }

            // 1. Something to lose *tonight*. A "last chance" for a user whose streak is
            //    at zero is just a second generic reminder, and generic
            //    reminders are what the frequency research says cost DAU. Loss
            //    aversion is the entire justification for the extra push, so no
            //    live streak means no second push.
            //
            //    And under a weekly cadence a live streak is not enough: this copy says the
            //    streak ends at midnight, which is only true if the habit's cadence leaves no
            //    later day this week to satisfy it. Someone 2 of 4 into their week on a
            //    Wednesday loses nothing tonight, and telling them otherwise is how a warning
            //    stops being believed. `hasStreakAtStakeToday` requires both on one habit.
            if (!row.hasStreakAtStakeToday) {
                counters.lastChanceSkippedNoStreak += 1;
                // eslint-disable-next-line no-continue
                continue;
            }

            // 2. The narrower of the user's two preference columns.
            //    `settingsPushStreakAlerts` turns off the evening escalation
            //    while leaving the ordinary morning reminder in place, which is
            //    the setting someone reaching for "fewer of these" actually
            //    wants.
            if (preferences.settingsPushStreakAlerts === false) {
                counters.lastChanceMutedByPreference += 1;
                // eslint-disable-next-line no-continue
                continue;
            }

            // 3. There has to be room in the user's own evening: after their
            //    morning nudge by at least four hours, before their quiet
            //    hours, and on the same local day the streak is at stake. When
            //    there is not, `lastChanceAt` is null and silence is the
            //    correct output — a "check in before midnight" that arrives
            //    tomorrow morning is worse than nothing.
            if (!schedule.lastChanceAt) {
                counters.lastChanceNotScheduled += 1;
                // eslint-disable-next-line no-continue
                continue;
            }

            // The fourth gate is not here: the send-time freshness check in
            // `utilities/checkinNudgeFreshness.ts` drops this row entirely if
            // the user checks in between now and this evening, which on a
            // working day is most of them. That is what makes queuing it now,
            // hours ahead, honest.
            //
            // `eveningCheckIn` rather than a new type: it has had copy in all
            // three locales, an intent action, manifest entries, channel
            // routing and tap handling since the habits work landed, and no
            // sender at all (docs/WORK_IN_PROGRESS.md has carried it as a dead
            // type for a month). A new type would be inert until a fresh
            // Android build shipped from niche/HABITS-general; this one works
            // on installs that already exist.
            // eslint-disable-next-line no-await-in-loop
            const lastChanceQueued = await queuePush(
                row.userId,
                PushNotifications.Types.eveningCheckIn,
                lastChanceNudgeDedupeKey(keyNudgesByLocalDate && schedule.lastChanceLocalDate ? schedule.lastChanceLocalDate : today),
                { ...row.payload, checkinDate: schedule.lastChanceLocalDate },
                schedule.lastChanceAt,
            );
            if (lastChanceQueued) {
                counters.lastChanceSent += 1;
            }
        }

        // ------------------------------------------------------------------
        // Comeback ladder: what lapsed users get instead of the nudges the drain just dropped.
        // One message at day 3, 7 and 14 without a check-in (HABIT_COMEBACK_LADDER_DAYS), then
        // silence. Best-effort: a failure is logged and the digest still answers.
        await runComebackLadderPass({
            queuePush: queuePushOutcome,
            context: retention,
            habits: remindableHabits,
            lifecycleComebackUsers,
            getPartnerName,
            emailContext: { brandVariation: brand, whiteLabelOrigin },
            counters: counters.retention,
            now: new Date(),
        }).catch((err: any) => {
            counters.retention.comeback.errors += 1;
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: [err?.message, 'Habits digest: the comeback ladder pass failed'],
            });
        });

        // ------------------------------------------------------------------
        // Weekly recap.
        //
        // Last, and over its own user sweep rather than the pact/habit sets
        // above: the recap is about the whole of a user's week across every
        // habit, so its population is "everyone with a habit streak", which is
        // the population `evaluateAllDailyStreaks` walks — not the subset that
        // happens to have something due today.
        //
        // Best-effort, like the daily-streak finalization: a failure here is
        // logged and the digest still answers with its counters. The recap is
        // the one notification in this handler nobody is waiting on.
        counters.weeklyRecap = await runWeeklyRecapPass(queuePushOutcome, new Date())
            .catch((err: any) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: the weekly recap pass failed'],
                });
                return { ...EMPTY_WEEKLY_RECAP_COUNTERS, recapErrors: 1 };
            });

        // Best-effort, like the recap. A failed verdict pass sends nothing for that week, which is
        // the safe direction: a pledge reminder that does not go out costs less than one that goes
        // out wrong. A re-run on the same day is safe — the dedupe key is stamped with the week.
        counters.pledgeVerdicts = await runPledgeVerdictPass(queuePushOutcome, new Date())
            .catch((err: any) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: the pledge verdict pass failed'],
                });
                return { ...EMPTY_PLEDGE_VERDICT_COUNTERS, pledgeErrors: 1 };
            });

        // Best-effort, like the two passes above. A failure sends nothing, and the pacts it did not
        // reach stay unclaimed for the next run — the claim on `openSuggestionSentAt` is what keeps
        // a re-run, or a retry after a partial failure, from prompting anyone twice.
        counters.openPactSuggestions = await runOpenPactSuggestionPass(queuePushOutcome, {
            brandVariation: brand,
            whiteLabelOrigin,
        }, new Date())
            .catch((err: any) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: the open-pact suggestion pass failed'],
                });
                return { ...EMPTY_OPEN_PACT_SUGGESTION_COUNTERS, suggestionErrors: 1 };
            });

        // Best-effort, like the passes above. Before the join-request email, so requests this
        // answers are not then emailed about. Every step is conditional (the request claim, the
        // creator transfer), so a re-run, or a retry after a partial failure, hands nothing off
        // twice; each push is deduped on its request. See helpers/openPactHandoff.ts.
        counters.openPactHandoffs = await runOpenPactHandoffPass(queuePushOutcome, { brandVariation: brand }, new Date())
            .catch((err: any) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: the open pact handoff pass failed'],
                });
                return { ...EMPTY_OPEN_PACT_HANDOFF_COUNTERS, handoffErrors: 1 };
            });

        // Best-effort, like the passes above. A failure sends nothing, and the requests it did not
        // reach stay unclaimed for the next run — the claim on `emailReminderSentAt` is what keeps a
        // re-run, or a retry after a partial failure, from emailing anyone twice about one request.
        counters.joinRequestEmails = await runJoinRequestEmailPass({
            brandVariation: brand,
            whiteLabelOrigin,
        }, new Date())
            .catch((err: any) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: the join request email pass failed'],
                });
                return { ...EMPTY_JOIN_REQUEST_EMAIL_COUNTERS, emailErrors: 1 };
            });

        // Best-effort, like the passes above. The dedupe key is the invite itself, so a re-run, or a
        // retry after a partial failure, reminds nobody twice.
        counters.pactInviteReminders = await runPactInviteReminderPass(queuePushOutcome, brand, new Date())
            .catch((err: any) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: the pact invite reminder pass failed'],
                });
                return { ...EMPTY_PACT_INVITE_REMINDER_COUNTERS, reminderErrors: 1 };
            });

        // Best-effort, like the passes above. Every message is claimed in habits.onboarding_messages
        // before it is sent, so a re-run, or a retry after a partial failure, sends nobody a second.
        counters.onboardingNurture = await runOnboardingNurturePass(queuePushOutcome, {
            brandVariation: brand,
            whiteLabelOrigin,
        }, new Date())
            .catch((err: any) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: the onboarding nurture pass failed'],
                });
                return emptyOnboardingNurtureCounters();
            });

        // Best-effort, like the passes above. Each reminder is claimed in habits.onboarding_messages
        // before it is sent, so a re-run, or a retry after a partial failure, sends nobody a second.
        counters.soloGraceReminders = await runSoloGraceReminderPass(queuePushOutcome, {
            brandVariation: brand,
            whiteLabelOrigin,
        }, new Date())
            .catch((err: any) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: the solo grace reminder pass failed'],
                });
                return { ...EMPTY_SOLO_GRACE_REMINDER_COUNTERS, errors: 1 };
            });

        // Leaderboard podium-within-reach. A no-op except on the Sunday run, the last before the
        // Monday (UTC) reset. Best-effort like the passes above; the dedupe key is the period.
        counters.podiumWithinReach = await runPodiumWithinReachPass({
            brandVariation: brand,
            whiteLabelOrigin,
        }, new Date())
            .catch((err: any) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: the podium-within-reach pass failed'],
                });
                return { ...EMPTY_PODIUM_WITHIN_REACH_COUNTERS, podiumErrors: 1 };
            });

        // Leaderboard demotion risk: users under their league's demotion line who have not checked
        // in yet today. A no-op except on the last three digests of the week, and while leagues
        // are not running. Best-effort; the dedupe key is the period plus the day.
        counters.demotionRisk = await runDemotionRiskPass({
            brandVariation: brand,
            whiteLabelOrigin,
        }, new Date())
            .catch((err: any) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Habits digest: the demotion-risk pass failed'],
                });
                return { ...EMPTY_DEMOTION_RISK_COUNTERS, demotionErrors: 1 };
            });

        logSpan({
            level: 'info',
            messageOrigin: 'API_SERVER',
            messages: ['Habits daily digest completed'],
            // The brand is worth logging now that it decides which partition of
            // the queue these rows land in — and therefore whether the worker
            // ever picks them up.
            //
            // The recap counters are serialized rather than spread: traceArgs is
            // a flat string/number map, and an object value there renders as
            // '[object Object]' in the span — which is how a pass that queued
            // nothing would look identical to one that queued a thousand.
            traceArgs: {
                ...counters,
                weeklyRecap: JSON.stringify(counters.weeklyRecap),
                pledgeVerdicts: JSON.stringify(counters.pledgeVerdicts),
                openPactSuggestions: JSON.stringify(counters.openPactSuggestions),
                joinRequestEmails: JSON.stringify(counters.joinRequestEmails),
                openPactHandoffs: JSON.stringify(counters.openPactHandoffs),
                pactInviteReminders: JSON.stringify(counters.pactInviteReminders),
                onboardingNurture: JSON.stringify(counters.onboardingNurture),
                podiumWithinReach: JSON.stringify(counters.podiumWithinReach),
                demotionRisk: JSON.stringify(counters.demotionRisk),
                retention: JSON.stringify(counters.retention),
                learnedReminderTime: JSON.stringify(counters.learnedReminderTime),
                'pushNotification.brandVariation': String(brand),
            },
        });

        return res.status(200).send(counters);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:HABITS_DIGEST:ERROR' });
    }
};

export default runDailyHabitsDigest;
