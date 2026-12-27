import { hasHabitsPremiumEntitlement } from 'therr-js-utilities/constants';
import Store from '../../store';
import {
    Cadence,
    getCadence,
    getCadenceEffectiveFrom,
    getRunStartedOn,
    getStreakJudgedFrom,
} from '../../utilities/habitCadence';
import { getLocalDate, getWeekStart, resolveCheckinTimeZone } from '../../utilities/dailyStreak';
import { computeLiveStreak, ILiveStreak } from '../../utilities/liveStreak';
import { normalizeDateString } from '../../utilities/streakHelpers';
import { planShieldRefill } from '../../utilities/streakShield';
import { loadExcusedDatesForHabit } from './habitPause';

/**
 * Applies `computeLiveStreak` to stored streak rows for the read endpoints and the digest (#3285).
 *
 * Reads only what a lapsed streak needs: the goals' cadence in one query, and — only for a streak
 * that has a gap to judge — that habit's pauses, the days its pacts covered and, for a weekly quota,
 * the last completion's week and the day the habit was started. A weekly quota has a gap to judge as
 * soon as the week of its last check-in has closed. An ordinary streak checked in yesterday or today
 * costs one goals read for the batch. A weekly quota whose week closes tonight unmet also reads its
 * pauses, and a streak with a missed period reads whether its owner has Plus when a refill is due.
 *
 * Fails open to the stored values: a read error never makes a streak look broken.
 */

interface IStreakLike {
    userId: string;
    habitGoalId: string;
    currentStreak: number;
    isActive?: boolean;
    lastCompletedDate?: string | Date | null;
    /** Decides whether the week the streak began in is judged. Not optional, so that a caller cannot forget it. */
    currentStreakStartDate: string | Date | null | undefined;
    gracePeriodDays?: number;
    graceDaysUsed?: number;
    /** Decides whether a Plus member's weekly freeze is due. Not optional, for the same reason. */
    shieldRefilledAt: string | Date | null | undefined;
}

const storedView = (streak: IStreakLike): ILiveStreak => ({
    liveStreak: streak.isActive === false ? 0 : Math.max(0, Number(streak.currentStreak) || 0),
    isBroken: false,
    risk: 'safe',
    missedPeriods: 0,
    freezesRemaining: Math.max(0, (Number(streak.gracePeriodDays) || 0) - (Number(streak.graceDaysUsed) || 0)),
});

/** The local day this user started the habit, or null when it is not tracked or cannot be read. */
const loadHabitStartedOn = async (userId: string, habitGoalId: string): Promise<string | null> => {
    const [trackedHabit, [user]] = await Promise.all([
        Store.userHabits.getByUserAndHabit(userId, habitGoalId),
        Store.users.getUserById(userId, ['id', 'settingsTimezone']),
    ]);
    return trackedHabit?.startedAt
        ? getLocalDate(resolveCheckinTimeZone(user?.settingsTimezone), new Date(trackedHabit.startedAt))
        : null;
};

/** The days the user's active pacts on this habit won. The check-in reads the same ones, even when it names one pact. */
const loadCoveredDates = async (userId: string, habitGoalId: string, from: string, today: string): Promise<Set<string>> => {
    const pacts: any[] = await Store.pacts.getActiveByUserAndHabitGoal(userId, habitGoalId);
    return Store.pactStreakDays.getCreditedDatesForPacts((pacts || []).map((pact) => pact.id), from, today);
};

/**
 * Whether the week of a weekly quota's last check-in has closed. The next check-in judges that week
 * on what was done in it, so it can't be given the benefit of the doubt any more (#3805). A target of
 * one is met by that check-in alone.
 */
const hasClosedQuotaWeek = (cadence: Cadence, lastCompletedDate: string | Date | null | undefined, today: string): boolean => (
    cadence.kind === 'weeklyQuota'
    && cadence.count > 1
    && !!lastCompletedDate
    && getWeekStart(normalizeDateString(lastCompletedDate as any)) < getWeekStart(today)
);

/** The user's own today, from their saved zone, else the zone the client sent. */
export const resolveUserToday = async (userId: string, deviceTimezone?: unknown): Promise<string> => {
    const [user] = await Store.users.getUserById(userId, ['id', 'settingsTimezone']).catch(() => [] as any[]);
    return getLocalDate(resolveCheckinTimeZone(user?.settingsTimezone, deviceTimezone));
};

export const loadLiveStreaks = async <T extends IStreakLike>(
    streaks: T[],
    todayForUser: (userId: string) => string,
): Promise<Map<T, ILiveStreak>> => {
    const result = new Map<T, ILiveStreak>();
    if (!streaks.length) {
        return result;
    }

    const goalIds = [...new Set(streaks.map((streak) => streak.habitGoalId).filter(Boolean))];
    const goals: any[] = await Store.habitGoals.getByIds(goalIds).catch(() => [] as any[]);
    const goalsById = new Map((goals || []).map((goal: any) => [goal.id, goal]));

    // From the DB, like the check-in, and once per person however many of their streaks are judged.
    const plusByUser = new Map<string, Promise<boolean>>();
    const isPlus = (userId: string): Promise<boolean> => {
        const cached = plusByUser.get(userId) || Store.users.findUser({ id: userId }, ['accessLevels'])
            .then(([user]) => hasHabitsPremiumEntitlement(user?.accessLevels as string[] | undefined));
        plusByUser.set(userId, cached);
        return cached;
    };

    await Promise.all(streaks.map(async (streak) => {
        const goal = goalsById.get(streak.habitGoalId);
        if (!goal) {
            result.set(streak, storedView(streak));
            return;
        }
        let live: ILiveStreak | undefined;
        try {
            const today = todayForUser(streak.userId);
            const base = {
                cadence: getCadence(goal),
                currentStreak: streak.currentStreak,
                isActive: streak.isActive,
                lastCompletedDate: streak.lastCompletedDate,
                gracePeriodDays: streak.gracePeriodDays,
                graceDaysUsed: streak.graceDaysUsed,
                effectiveFrom: getCadenceEffectiveFrom(goal),
                today,
            };
            live = computeLiveStreak(base);

            // Only a streak with something already missed, or a quota whose last week closed and may
            // have closed short, can be changed by pauses, by pact-covered days or by that week's
            // real tally.
            const isActiveStreak = live.liveStreak > 0 || live.isBroken;
            const hasGapToJudge = live.missedPeriods > 0
                || (isActiveStreak && hasClosedQuotaWeek(base.cadence, streak.lastCompletedDate, today));
            if (hasGapToJudge && streak.lastCompletedDate) {
                const lastCompleted = normalizeDateString(streak.lastCompletedDate as any);
                const isQuota = base.cadence.kind === 'weeklyQuota';
                const from = isQuota ? getWeekStart(lastCompleted) : lastCompleted;
                const [excusedDates, coveredDates, weekRows, startedOn] = await Promise.all([
                    loadExcusedDatesForHabit(streak.userId, streak.habitGoalId, from, today),
                    loadCoveredDates(streak.userId, streak.habitGoalId, from, today),
                    isQuota
                        ? Store.habitCheckins.getByUserAndDateRange(streak.userId, from, lastCompleted, streak.habitGoalId)
                        : Promise.resolve(undefined),
                    isQuota ? loadHabitStartedOn(streak.userId, streak.habitGoalId) : Promise.resolve(null),
                ]);
                const completedDates = weekRows
                    ? new Set<string>((weekRows || [])
                        .filter((row: any) => row.status === 'completed')
                        .map((row: any) => normalizeDateString(row.scheduledDate)))
                    : undefined;
                const streakStartedOn = streak.currentStreakStartDate
                    ? normalizeDateString(streak.currentStreakStartDate)
                    : null;
                const judged = {
                    ...base,
                    effectiveFrom: getStreakJudgedFrom(
                        base.cadence,
                        base.effectiveFrom,
                        getRunStartedOn(startedOn, streakStartedOn),
                    ),
                    excusedDates,
                    completedDates,
                    coveredDates,
                };
                live = computeLiveStreak(judged);

                // The check-in applies a Plus member's weekly freeze before it judges the gap.
                const refill = live.missedPeriods > 0 ? planShieldRefill(streak, Date.now()) : null;
                if (refill && await isPlus(streak.userId)) {
                    live = computeLiveStreak({
                        ...judged,
                        gracePeriodDays: refill.gracePeriodDays ?? judged.gracePeriodDays,
                        graceDaysUsed: refill.graceDaysUsed ?? judged.graceDaysUsed,
                    });
                }
            } else if (base.cadence.kind === 'weeklyQuota' && live.risk !== 'safe') {
                // Nothing missed yet, but the week closes tonight unmet. A paused day in it means it
                // won't be judged (#3799). Only the warning changes, never the count, and a failed
                // read keeps the warning.
                const pausedDays = await loadExcusedDatesForHabit(streak.userId, streak.habitGoalId, getWeekStart(today), today)
                    .catch(() => new Set<string>());
                if (pausedDays.size) {
                    live = { ...live, risk: 'safe' };
                }
            }
            result.set(streak, live);
        } catch {
            // What is known without the failed read, warning included, unless that says broken.
            result.set(streak, live && !live.isBroken ? live : storedView(streak));
        }
    }));

    return result;
};

/**
 * The fields a streak response carries about where the streak stands today. `currentStreak` is
 * the live count — what the next check-in would extend — so every client shows a broken streak
 * as 0 without changes; the stored value stays readable as `storedCurrentStreak`.
 */
export const liveStreakFields = (streak: IStreakLike, live: ILiveStreak) => ({
    currentStreak: live.liveStreak,
    storedCurrentStreak: streak.currentStreak,
    isBroken: live.isBroken,
    riskLevel: live.risk,
});

/**
 * The streak count a check-in nudge may cite: the live one, or 0 when the streak is already
 * broken, so no "your N-day streak is on the line" push ever names a streak that is gone.
 * Decided from the row alone in the common case. A streak that looks broken is confirmed against
 * pauses, pact-covered days and a Plus member's due freeze, and a quota whose last week closed is
 * judged on what was done in it. Fails open to the stored count.
 */
export const liveStreakCountForNudge = async (
    streak: IStreakLike,
    cadence: Cadence,
    effectiveFrom: string | null | undefined,
    today: string,
): Promise<number> => {
    try {
        const quick = computeLiveStreak({
            cadence,
            currentStreak: streak.currentStreak,
            isActive: streak.isActive,
            lastCompletedDate: streak.lastCompletedDate,
            gracePeriodDays: streak.gracePeriodDays,
            graceDaysUsed: streak.graceDaysUsed,
            effectiveFrom,
            today,
        });
        const isRunning = quick.liveStreak > 0;
        if (!quick.isBroken && !(isRunning && hasClosedQuotaWeek(cadence, streak.lastCompletedDate, today))) {
            return quick.liveStreak;
        }
        const confirmed = await loadLiveStreaks([streak], () => today);
        return confirmed.get(streak)?.liveStreak ?? quick.liveStreak;
    } catch {
        return streak.isActive === false ? 0 : Math.max(0, Number(streak.currentStreak) || 0);
    }
};
