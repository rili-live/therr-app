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
import { loadExcusedDatesForHabit } from './habitPause';

/**
 * Applies `computeLiveStreak` to stored streak rows for the read endpoints and the digest (#3285).
 *
 * Reads only what a lapsed streak needs: the goals' cadence in one query, and — only for a streak
 * that has a gap to judge — that habit's pauses, the days its pacts covered and, for a weekly quota,
 * the last completion's week and the day the habit was started. An ordinary streak checked in yesterday or today costs one goals read for the batch. A
 * weekly quota whose week closes tonight unmet also reads its pauses.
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

/** The days the user's active pacts on this habit won. A check-in that names one pact reads only that pact's. */
const loadCoveredDates = async (userId: string, habitGoalId: string, from: string, today: string): Promise<Set<string>> => {
    const pacts: any[] = await Store.pacts.getActiveByUserAndHabitGoal(userId, habitGoalId);
    return Store.pactStreakDays.getCreditedDatesForPacts((pacts || []).map((pact) => pact.id), from, today);
};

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

    await Promise.all(streaks.map(async (streak) => {
        const goal = goalsById.get(streak.habitGoalId);
        if (!goal) {
            result.set(streak, storedView(streak));
            return;
        }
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
            let live = computeLiveStreak(base);

            // Only a streak with something already missed can be changed by pauses, by pact-covered
            // days or by the quota week's real tally. A quota's last week is given the benefit of the
            // doubt until a later one is missed, even if it closed short.
            if (live.missedPeriods > 0 && streak.lastCompletedDate) {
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
                live = computeLiveStreak({
                    ...base,
                    effectiveFrom: getStreakJudgedFrom(
                        base.cadence,
                        base.effectiveFrom,
                        getRunStartedOn(startedOn, streakStartedOn),
                    ),
                    excusedDates,
                    completedDates,
                    coveredDates,
                });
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
            result.set(streak, storedView(streak));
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
 * Decided from the row alone in the common case; a streak with missed periods is confirmed
 * against pauses and pact-covered days (and a quota's week) before it is called broken. Fails open to the stored count.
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
        if (!quick.isBroken) {
            return quick.liveStreak;
        }
        const confirmed = await loadLiveStreaks([streak], () => today);
        return confirmed.get(streak)?.liveStreak ?? quick.liveStreak;
    } catch {
        return streak.isActive === false ? 0 : Math.max(0, Number(streak.currentStreak) || 0);
    }
};
