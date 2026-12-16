/**
 * Pure helpers for the leaderboard XP system. XP is an append-only activity measure,
 * deliberately separate from the spendable coin balance (settingsTherrCoinTotal) —
 * see the main.userLeaderboardScores migration for the design rationale.
 */

// Weekly-rank thresholds that trigger a celebration (push notification + weeklyChampion
// achievement progress) when crossed from outside. Ordered best-first.
export const LEADERBOARD_RANK_MILESTONES = [1, 3, 10];

// A user pushed from exactly this weekly rank to the one below it is told who passed them
// (leaderboardRankLost). Only the podium: losing #10 is not worth a push, and losing #1
// while staying on the podium is still a podium finish.
export const LEADERBOARD_DISPLACEMENT_THRESHOLD = 3;

/**
 * Dedup key for the rank-lost push. One per user per UTC day: a tight race at #3 can swap
 * places many times in an afternoon, and every swap after the first is noise. The date is
 * what makes it re-arm tomorrow — never put the climber or a timestamp in it.
 */
export const getRankLostDedupeKey = (threshold: number, date: Date = new Date()): string => (
    `leaderboard-rank-lost:top${threshold}:${date.toISOString().split('T')[0]}`
);

// The podium-within-reach nudge goes to users at most this much XP short of tying #3 — about
// what two or three check-ins with proof earn, so the gap is closable in the hours left.
export const PODIUM_WITHIN_REACH_MAX_GAP = 50;

// Below this many hours to the reset the nudge is skipped: "resets in 1 hours" is both bad
// copy and too late to act on.
export const PODIUM_WITHIN_REACH_MIN_HOURS_LEFT = 2;

// weeklyChampion tier awarded per crossed rank threshold.
export const WEEKLY_CHAMPION_TIER_BY_MILESTONE: { [milestone: number]: string } = {
    10: '1_1',
    3: '1_2',
    1: '1_3',
};

/**
 * Rank thresholds newly crossed by moving from prevRank to newRank (rank 1 = best).
 * A threshold counts only when the user was strictly outside it before, so repeated
 * awards inside the top N never re-trigger a celebration.
 */
export const getCrossedRankMilestones = (prevRank: number, newRank: number): number[] => LEADERBOARD_RANK_MILESTONES
    .filter((threshold) => newRank <= threshold && prevRank > threshold);

// XP valuations for activity that isn't already valued by an achievement's own `xp` field.
export const LeaderboardXpValues = {
    // Per unit of achievement progress applied (a created post, a new connection, a streak day…)
    activityUnit: 5,
    // Per first completed habit check-in for a given habit + day
    habitCheckin: 10,
    // Multiplied by the streak-day milestone reached (7-day milestone → 35 XP bonus)
    streakMilestoneMultiplier: 5,
    // Per unscheduled day, when a habit's weekly quota is met. See `weeklyQuotaBonus`.
    quotaBonusPerUnscheduledDay: 10,
    // On top of `habitCheckin`, for a completed check-in that carries proof. See `checkinProofXp`.
    proofNote: 5,
    proofPhoto: 10,
    // Once, when the account is created — puts every new user on that week's board instead of
    // leaving them invisible until their first habit check-in. The size of one check-in.
    registration: 10,
    // Per app open, up to `APP_OPEN_XP_DAILY_LIMIT` a day. Deliberately tiny: it is there to
    // keep returning users on the board, never to outrank a single day of actual effort.
    appOpen: 1,
    // Open pacts (habits.pacts.isOpen). A pact strangers can join is how a user with no friends on
    // the app finds a partner, so taking part in one pays more than doing the same thing alone.
    // Once per pact, on its first opening — the `firstOpenedAt` claim stops a close/re-open loop.
    openPactOpened: 10,
    // On top of `habitCheckin`, per first completed check-in of a day that counts toward an open
    // pact someone else has joined. See `isOpenPactBonusEligible`.
    openPactCheckinBonus: 5,
    // Once per approved join request: to the person who joined, and to the creator who let them in.
    openPactJoined: 25,
    openPactMemberWelcomed: 15,
    // The first message a member posts in an open pact's chat each UTC day. Once a day, not per
    // message, so it rewards turning up and never a flood of "hi".
    openPactDailyMessage: 3,
};

/**
 * Whether a check-in counts toward an open pact for the bonus: the pact is open, running, and has
 * someone in it besides one person — `active` with `isSolo` unset means a partner accepted. A pact
 * its creator opened and nobody joined earns nothing extra, or opening a pact would be a free bonus
 * with no partner to show for it.
 */
export const isOpenPactBonusEligible = (pact: {
    isOpen?: boolean | null;
    status?: string | null;
    isSolo?: boolean | null;
} | null | undefined): boolean => !!pact
    && pact.isOpen === true
    && pact.status === 'active'
    && !pact.isSolo;

/** XP a first completion for a day earns on top of the base, for the pacts it counts toward. */
export const openPactCheckinBonusXp = (pacts: Parameters<typeof isOpenPactBonusEligible>[0][]): number => (
    (pacts || []).some(isOpenPactBonusEligible) ? LeaderboardXpValues.openPactCheckinBonus : 0
);

// App opens that earn `LeaderboardXpValues.appOpen` per UTC day. The rest earn nothing.
export const APP_OPEN_XP_DAILY_LIMIT = 3;

// A note shorter than this ("done", "✅") is a tap with extra steps, not a record of the day.
export const PROOF_NOTE_MIN_LENGTH = 10;

/**
 * Bonus XP a completed check-in has earned for its proof: a written note, a photo (or video),
 * or both. The two stack, and a photo pays more than a note because it is the harder thing to
 * fake and the more valuable thing for a partner to see.
 *
 *     note only  →  5      photo only →  10      photo + note →  15
 *
 * This is the check-in's *total* proof value, not what to award now: proof is usually added
 * after the one-tap check-in, over one or more edits, so the caller pays only the difference
 * over what that habit day has already been paid (`CheckinXpAwardsStore.claimUpTo`, #3514). That
 * makes removing and re-adding a note or photo worth nothing, and so is undoing the check-in and
 * doing it again.
 */
export const checkinProofXp = ({
    status,
    notes,
    hasProof,
}: {
    status?: string | null;
    notes?: string | null;
    hasProof?: boolean | null;
}): number => {
    if (status !== 'completed') {
        return 0;
    }
    const hasNote = typeof notes === 'string' && notes.trim().length >= PROOF_NOTE_MIN_LENGTH;
    return (hasNote ? LeaderboardXpValues.proofNote : 0) + (hasProof ? LeaderboardXpValues.proofPhoto : 0);
};

/**
 * XP for discharging a habit's weekly quota, awarded once by the check-in that completes it.
 *
 * The board pays per check-in (10) plus per daily-streak day (5), so a daily habit earns ~105 a
 * week and a fully-honoured 4x/week habit earns 60. That gap is structural, not a measure of
 * effort: both users did exactly what they committed to, and only one of them can place. Once
 * habits can declare a cadence, leaving it alone would make the leaderboard a reason not to.
 *
 *     bonus = min((7 - target) * 10, target * 15)
 *
 * The first term pays for the days the cadence did not ask for; the second is what makes it
 * ungameable. Without the cap, declaring a 1x/week habit would pay 60 XP for a single check-in —
 * a far better rate than doing the work. With it:
 *
 *     1x/week →  15 + 15 =  30      4x/week →  60 + 30 =  90
 *     2x/week →  30 + 30 =  60      5x/week →  75 + 20 =  95
 *     3x/week →  45 + 40 =  85      6x/week →  90 + 10 = 100
 *                                   daily   → 105 +  0 = 105
 *
 * Monotonic in effort, no cliff, and daily still leads. A daily habit scores `(7 - 7) * 10 = 0`,
 * so every existing user's XP is untouched.
 */
export const weeklyQuotaBonus = (weeklyTarget: number): number => {
    const target = Math.round(Number(weeklyTarget) || 0);
    if (!Number.isFinite(target) || target < 1 || target >= 7) {
        return 0;
    }
    return Math.min(
        (7 - target) * LeaderboardXpValues.quotaBonusPerUnscheduledDay,
        target * (LeaderboardXpValues.habitCheckin + 5),
    );
};

/**
 * Assigns standard competition ranks (1, 1, 3, 4…) to a points-descending list: tied
 * scores share the better rank and the next distinct score skips ahead.
 *
 * This must match `UserLeaderboardScoresStore.getRankForScore`, which computes
 * "1 + the number of users strictly ahead". Naively using the array index would give
 * two tied leaders ranks 1 and 2 in the list while both are told they are #1 in the
 * sticky current-user row.
 *
 * Only correct for a page that starts at rank 1 (the leaderboard endpoint takes a
 * limit but no offset). Add the page offset here if paging is ever introduced.
 */
export const withCompetitionRanks = <T extends { points: number }>(entries: T[]): (T & { rank: number })[] => {
    let previousPoints: number | null = null;
    let previousRank = 0;

    return entries.map((entry, index) => {
        const rank = previousPoints !== null && entry.points === previousPoints
            ? previousRank
            : index + 1;
        previousPoints = entry.points;
        previousRank = rank;

        return { ...entry, rank };
    });
};

/**
 * Monday (UTC) of the ISO week containing `date`, as YYYY-MM-DD. All XP earned in a
 * week accrues to this periodStart; boards "reset" simply because a new week writes
 * to a new row.
 */
export const getLeaderboardPeriodStart = (date: Date = new Date()): string => {
    const daysSinceMonday = (date.getUTCDay() + 6) % 7;
    const monday = new Date(Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate() - daysSinceMonday,
    ));
    return monday.toISOString().split('T')[0];
};

/**
 * Exclusive end of the weekly period (the following Monday, UTC) — returned to clients
 * so they can render a "resets in…" countdown without duplicating week math.
 */
export const getLeaderboardPeriodEnd = (periodStart: string): string => {
    const start = new Date(`${periodStart}T00:00:00Z`);
    start.setUTCDate(start.getUTCDate() + 7);
    return start.toISOString().split('T')[0];
};

/**
 * Whether the habits digest firing at `now` is the last one before the weekly reset. The board
 * resets Monday 00:00 UTC and the digest fires once a day (9am America/Chicago, ~14:00–15:00
 * UTC), so that is the run on a UTC Sunday.
 */
export const isLastDigestBeforeReset = (now: Date = new Date()): boolean => now.getUTCDay() === 0;

/** Whole hours from `now` until the current weekly period resets, rounded down. */
export const getHoursUntilReset = (now: Date = new Date()): number => {
    const periodEnd = new Date(`${getLeaderboardPeriodEnd(getLeaderboardPeriodStart(now))}T00:00:00Z`);
    return Math.max(0, Math.floor((periodEnd.getTime() - now.getTime()) / (60 * 60 * 1000)));
};

/** One podium nudge per user per weekly period: the period is the key, nothing else. */
export const getPodiumWithinReachDedupeKey = (periodStart: string): string => (
    `leaderboard-podium-within-reach:${periodStart}`
);

// The demotion-risk nudge only runs on the digests in the last this-many hours of the week —
// Friday, Saturday and Sunday. Earlier, the bottom of a league is mostly people who have not
// opened the app yet this week, and the zone says little about where they will finish.
export const DEMOTION_RISK_MAX_HOURS_LEFT = 72;

/**
 * One demotion-risk nudge per user per day of a weekly period. The date is what re-arms it on
 * the next late-week digest; the period keeps two weeks apart. Never put a clock value in it.
 */
export const getDemotionRiskDedupeKey = (periodStart: string, now: Date = new Date()): string => (
    `leaderboard-demotion-risk:${periodStart}:${now.toISOString().split('T')[0]}`
);
