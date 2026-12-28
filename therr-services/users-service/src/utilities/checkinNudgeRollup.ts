import { PushNotifications } from 'therr-js-utilities/constants';

/**
 * Collapses a user's whole day of "go check in" nudges into one notification.
 *
 * ## Why
 *
 * The digest used to enqueue one row per habit and one per pact:
 *
 *   streak-at-risk:<pactId>:<today>          (pact loop, per pact)
 *   streak-at-risk:habit:<habitGoalId>:<today> (reminder pass, per habit)
 *   daily-habit-reminder:<habitGoalId>:<today>  (reminder pass, per habit)
 *
 * All three say the same thing, and the queue worker drains a claimed batch
 * inside one 30s tick — so someone tracking three habits across two pacts got
 * up to five near-identical pushes back to back, then hit the 5/day cap and had
 * anything timely for the rest of the day silently dropped.
 *
 * Rolling up at the *producer* is what fixes that, rather than spacing at the
 * worker: spacing three copies of the same sentence an hour apart is still
 * three copies of the same sentence.
 *
 * It also closes the double-send in docs/WORK_IN_PROGRESS.md — a habit held
 * through two pacts hit both the pact-keyed and the habit-keyed path and
 * deduped against neither, because the keys named different things. Here both
 * paths feed one accumulator keyed on the habit goal.
 *
 * ## What survives the collapse
 *
 * The framing, and the strongest number. If any habit has a live streak the
 * notification is `streakAtRisk` and cites the *longest* one at stake, because
 * that is the one whose loss the user will feel; otherwise it is
 * `dailyHabitReminder`. The rest becomes a count and a name list
 * (push-notifications-service renders at most three — see `checkinNudgeCopy`).
 */

export interface ICheckinNudgeCandidate {
    habitGoalId: string;
    /** Present when the habit is backed by a pact; selects the deep-link target. */
    pactId?: string;
    habitName: string;
    /** 0 or absent means "no live streak", which selects the reminder framing. */
    streakCount?: number;
    /** Streak freezes left after today's check-in (`loadNudgeStreak`). Only meaningful for a single-habit nudge. */
    freezesRemaining?: number;
    /**
     * Whether today is a day this habit's cadence actually *requires* — i.e. whether skipping it
     * would put the week's target out of reach.
     *
     * Only the evening "last chance" escalation reads it. The morning nudge deliberately does
     * not: under a weekly quota a well-run week has no required days at all, so gating the
     * ordinary reminder on this would silence it for exactly the user who is succeeding.
     * "Check in before midnight or lose your streak", though, is a claim about tonight, and on
     * an optional day it is simply false.
     */
    isRequiredToday?: boolean;
    /**
     * True when the habit's streak can't be lost today: in a week a weekly target is not judged on, on
     * the day a habit became daily or got fixed weekdays (`isStreakSafeOn`), and once the user's pact has
     * won the day (`loadNudgeStreak`).
     * The habit is still worth a reminder, but the reminder must not say its streak is at risk.
     */
    isStreakSafeToday?: boolean;
    /**
     * Where the user stands in this habit's week — completed so far, what a full week asks for,
     * and how many days remain including today. Only meaningful for a single-habit nudge, for
     * the same reason `freezesRemaining` is: these are per-habit numbers and naming one while
     * the copy covers three would misdescribe the other two.
     */
    weekDone?: number;
    weekTarget?: number;
    daysLeft?: number;
    /**
     * True when this habit is a `savings_goal` — the signal that the notification can
     * offer an amount field rather than a bare "Check In" button.
     */
    isSavingsGoal?: boolean;
    /** The goal's currency, for the input's prefix. Absent falls back client-side. */
    currencyCode?: string;
    /**
     * The habit's `notifyStreakAlerts` switch (see
     * `20260919000001_habits.user_habits.notificationPrefs.js`). Absent means on,
     * which is what every caller written before per-habit preferences existed means.
     *
     * A habit that opted out of streak alerts still belongs in the roll-up — the
     * user asked for the ordinary reminder — but it must not *contribute a streak*
     * to it. Otherwise the loss-aversion framing it declined comes back through the
     * side door: the copy would read "your 12-day streak is at risk", and
     * `hasLiveStreak` would earn the user the evening "last chance" push on top.
     */
    allowsStreakAlerts?: boolean;
}

export interface ICheckinNudgeRow {
    userId: string;
    type: PushNotifications.Types;
    payload: {
        habitName: string;
        habitCount: number;
        habitNames: string[];
        streakCount: number;
        freezesRemaining?: number;
        weekDone?: number;
        weekTarget?: number;
        daysLeft?: number;
        habitGoalId?: string;
        pactId?: string;
        /**
         * Set by the digest after the roll-up (`markPauseOffers`) on a single-habit nudge whose
         * streak has no freezes left and whose habit can be paused: the push then offers "Pause"
         * beside "Check In". Absent everywhere else.
         */
        offerPause?: boolean;
        /**
         * Set only on a single-habit nudge for a savings goal — the two conditions
         * behind an amount field on the notification.
         *
         * The single-habit requirement is the same one `habitGoalId` carries and for
         * the same reason: an amount typed into a nudge covering three habits has no
         * unambiguous habit to be recorded against. A rolled-up nudge that happens to
         * include a savings habit therefore offers the plain deep link, and the user
         * records the amount in the app.
         *
         * Both fields reach the device — unlike `habitGoalIds` below, they are scalars
         * and are added to the key set push-notifications-service destructures.
         */
        isSavingsGoal?: boolean;
        currencyCode?: string;
        /**
         * Every habit goal this nudge covers — not only the one the copy names.
         *
         * Carried for the send-time freshness gate
         * (`utilities/checkinNudgeFreshness.ts`), which re-reads check-ins for
         * exactly these pairs before sending and suppresses the row once they
         * are all done. That matters because the digest now schedules rows
         * hours ahead into the user's local day, so "hasn't checked in" is a
         * fact with a shelf life.
         *
         * Never reaches the device: `predictAndSendPushNotification` in
         * push-notifications-service destructures a fixed key set off the
         * request body, so an extra payload field is dropped before the FCM
         * data map is built. Keep it that way — FCM's data map is
         * string->string and an array would fail the whole send.
         */
        habitGoalIds: string[];
        /**
         * The habits behind `hasStreakAtStakeToday`. The evening "last chance" is about these alone, so
         * the same gate drops it once each is done or its pact has won the day (#3815). Never reaches
         * the device either.
         */
        atStakeHabitGoalIds: string[];
    };
    /** How many candidates this one row stands in for. */
    candidateCount: number;
    /**
     * True when at least one habit in this roll-up has a live streak.
     *
     * The digest reads it to decide whether the user gets an evening "last
     * chance" reminder as well as the morning one. Loss aversion is the entire
     * justification for a second push in a day, so a user with nothing to lose
     * gets one reminder, not two — see `runDailyHabitsDigest`.
     */
    hasLiveStreak: boolean;
    /**
     * True when at least one habit in this roll-up both has a live streak and is required today.
     *
     * The pairing is the point: the evening push says the streak ends at midnight, and that is
     * only true of a habit whose streak is live *and* whose cadence leaves no later day this
     * week to satisfy it.
     */
    hasStreakAtStakeToday: boolean;
}

/**
 * The dedupe key every rolled-up nudge uses.
 *
 * `userId` is deliberately absent: the queue's uniqueness constraint is
 * (brandVariation, userId, dedupeKey), so putting it in the key again would be
 * redundant — and a key that varied per habit is exactly what allowed the
 * duplicates this module exists to remove.
 */
export const checkinNudgeDedupeKey = (today: string): string => `checkin-nudge:${today}`;

/**
 * The dedupe key for the evening "last chance" nudge.
 *
 * Stamped with the *digest run's* date rather than the recipient's local one,
 * for the same reason `checkinNudgeDedupeKey` is: the digest fires once a day,
 * so one key per run is exactly one notification per user per day, and it stays
 * that way even for a user whose local date differs from the server's or who
 * changes timezone mid-day. The local date has a different job — it is what the
 * send-time freshness gate checks against — and conflating the two would let a
 * traveller dedupe themselves out of a reminder, or into two.
 */
export const lastChanceNudgeDedupeKey = (today: string): string => `last-chance:${today}`;

/**
 * The streak this candidate is allowed to contribute to the roll-up.
 *
 * Zero for a habit whose streak alerts are muted, or whose streak can't be lost today, so that one call site — rather
 * than each of framing, primary-habit selection, the payload's `streakCount` and
 * the evening escalation — decides what "muted" means.
 */
const effectiveStreak = (candidate: ICheckinNudgeCandidate): number => (
    candidate.allowsStreakAlerts === false || candidate.isStreakSafeToday ? 0 : Number(candidate.streakCount || 0)
);

const hasLiveStreak = (candidate: ICheckinNudgeCandidate): boolean => effectiveStreak(candidate) > 0;

export const createCheckinNudgeAccumulator = () => {
    // Insertion-ordered, so the notification lists habits in the order the
    // digest walked them and two runs of the same day produce the same copy.
    const byUser = new Map<string, Map<string, ICheckinNudgeCandidate>>();

    return {
        /**
         * Records one habit that wants a nudge today.
         *
         * Keyed on the habit goal, so the same habit reached through two pacts —
         * or through both the pact loop and the reminder pass — is counted once.
         * First write wins: the pact loop runs first and carries the pact id
         * that the deep link wants.
         */
        add: (userId: string, candidate: ICheckinNudgeCandidate): void => {
            if (!userId || !candidate?.habitGoalId) {
                return;
            }
            if (!byUser.has(userId)) {
                byUser.set(userId, new Map());
            }
            const habits = byUser.get(userId) as Map<string, ICheckinNudgeCandidate>;
            if (!habits.has(candidate.habitGoalId)) {
                habits.set(candidate.habitGoalId, candidate);
            }
        },

        /** Number of distinct habits recorded, across all users. */
        candidateCount: (): number => Array.from(byUser.values())
            .reduce((total, habits) => total + habits.size, 0),

        /** One row per user, ready to enqueue. */
        drain: (): ICheckinNudgeRow[] => Array.from(byUser.entries()).map(([userId, habitMap]) => {
            const candidates = Array.from(habitMap.values());
            // The habit with the longest live streak leads the copy. `reduce`
            // keeps the first on a tie, which preserves digest order.
            const primary = candidates.reduce(
                (best, current) => (effectiveStreak(current) > effectiveStreak(best) ? current : best),
                candidates[0],
            );
            const isAtRisk = candidates.some(hasLiveStreak);
            const isSingle = candidates.length === 1;
            // A habit or streak begun on Friday can't reach five by Sunday, and "1 of 5, 2 days left to finish
            // it" would ask for that. Without the week's numbers the push uses its plain copy.
            const isTargetOutOfReach = !isAtRisk
                && Number(primary.weekTarget || 0) - Number(primary.weekDone || 0) > Number(primary.daysLeft || 0);
            const showsWeek = isSingle && !isTargetOutOfReach;
            // Both conditions on the *same* habit. A user with a live streak on a 4x/week habit
            // that is not due today and a zero streak on one that is has nothing at stake
            // tonight, and testing the two separately would say otherwise.
            const atStake = candidates.filter(
                (candidate) => hasLiveStreak(candidate) && candidate.isRequiredToday === true,
            );

            return {
                userId,
                type: isAtRisk
                    ? PushNotifications.Types.streakAtRisk
                    : PushNotifications.Types.dailyHabitReminder,
                payload: {
                    habitName: primary.habitName,
                    habitCount: candidates.length,
                    // Primary first: it is the one the singular copy would have
                    // named, and the list is truncated downstream.
                    habitNames: [
                        primary.habitName,
                        ...candidates.filter((c) => c !== primary).map((c) => c.habitName),
                    ],
                    streakCount: effectiveStreak(primary),
                    // Freeze counts are per habit. Naming one while the copy
                    // covers three would promise a net over habits it does not
                    // cover, so the plural body drops the clause entirely.
                    freezesRemaining: isSingle ? primary.freezesRemaining : undefined,
                    // Same single-habit rule as the freeze count above — and `weekTarget` is
                    // what the push service keys the weekly body off, so withholding it here is
                    // also what keeps a roll-up on the plural copy.
                    weekDone: showsWeek ? primary.weekDone : undefined,
                    weekTarget: showsWeek ? primary.weekTarget : undefined,
                    daysLeft: showsWeek ? primary.daysLeft : undefined,
                    // Only a single-habit nudge can carry a check-in target or a
                    // deep link. With several, "Check In" has nothing
                    // unambiguous to complete and the tap belongs on the list.
                    habitGoalId: isSingle ? primary.habitGoalId : undefined,
                    pactId: isSingle ? primary.pactId : undefined,
                    // Undefined rather than false when it does not apply, so the key is
                    // dropped from the FCM data map entirely instead of shipping the
                    // string "false" — which is truthy on the device.
                    isSavingsGoal: isSingle && primary.isSavingsGoal ? true : undefined,
                    currencyCode: isSingle && primary.isSavingsGoal ? primary.currencyCode : undefined,
                    // Every goal, including the ones the copy does not name.
                    // The freshness gate needs the full set: suppressing on the
                    // primary habit alone would silence a nudge that still has
                    // two outstanding habits behind it.
                    habitGoalIds: candidates.map((c) => c.habitGoalId),
                    atStakeHabitGoalIds: atStake.map((c) => c.habitGoalId),
                },
                candidateCount: candidates.length,
                hasLiveStreak: isAtRisk,
                hasStreakAtStakeToday: atStake.length > 0,
            };
        }),
    };
};
