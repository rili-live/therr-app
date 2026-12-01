import { IHabitCheckin, IStreak } from 'therr-react/types';

/**
 * The local half of an optimistic check-in (#3282): what the Dashboard writes into Redux the
 * moment the user taps, before the request, and how it is taken back if the server refuses it.
 * Pure, so the airplane-mode and rollback cases are testable without the screen.
 */

const OPTIMISTIC_ID_PREFIX = 'pending:';

export const isOptimisticCheckin = (checkin?: Partial<IHabitCheckin> | null): boolean => (
    typeof checkin?.id === 'string' && checkin.id.startsWith(OPTIMISTIC_ID_PREFIX)
);

/** Shaped like the server's row, so CREATE_CHECKIN's upsert-by-(habit, day) replaces it later. */
export const buildOptimisticCheckin = (habitGoalId: string, localDay: string, now: Date = new Date()): IHabitCheckin => ({
    id: `${OPTIMISTIC_ID_PREFIX}${habitGoalId}:${localDay}`,
    habitGoalId,
    scheduledDate: localDay,
    localDate: localDay,
    status: 'completed',
    completedAt: now.toISOString(),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
} as unknown as IHabitCheckin);

/** Today's check-ins with this habit's optimistic row taken out, for a rollback. */
export const withoutOptimisticCheckin = (
    todayCheckins: IHabitCheckin[] | undefined,
    habitGoalId: string,
    localDay: string,
): IHabitCheckin[] => (todayCheckins || []).filter((checkin) => !(
    isOptimisticCheckin(checkin) && checkin.habitGoalId === habitGoalId && checkin.scheduledDate === localDay
));

const dayOf = (value?: string | null) => (typeof value === 'string' ? value.slice(0, 10) : null);

/**
 * The streak the tap extends: +1 on this habit, unless today was already counted. Only an existing
 * streak row moves — a first-ever check-in waits for the server, which creates the row.
 */
export const applyOptimisticStreak = (
    streaks: IStreak[] | undefined,
    habitGoalId: string,
    localDay: string,
): IStreak[] => (streaks || []).map((streak) => {
    if (streak.habitGoalId !== habitGoalId || dayOf(streak.lastCompletedDate) === localDay) {
        return streak;
    }
    return {
        ...streak,
        currentStreak: (Number(streak.currentStreak) || 0) + 1,
        longestStreak: Math.max(Number(streak.longestStreak) || 0, (Number(streak.currentStreak) || 0) + 1),
        lastCompletedDate: localDay,
    };
});
