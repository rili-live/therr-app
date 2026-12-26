import { IWeekProgress } from '../Pacts/cadenceOptions';

/**
 * How much attention a habit needs right now, for ordering the dashboard list and colouring its
 * card. Most pressing first:
 *
 *   - `streakAtRisk` a live streak on a day the habit requires. Skipping tonight costs it.
 *   - `dueToday`     a required day with no streak yet, on a habit with a weekly target
 *                    (a quota or fixed weekdays). Skipping it misses the week.
 *   - `dueSoon`      a quota that can skip today, but not today *and* tomorrow.
 *   - `onTrack`      room to spare, or a daily habit with no streak to lose.
 *   - `restDay`      a fixed-weekday habit on one of its off days.
 *   - `done`         checked in today, or the week's quota is already met.
 *   - `paused`       the user paused it. Nothing is owed and nothing is at risk, so it sorts last
 *                    and is never outlined — a warning on a habit someone deliberately put down
 *                    would be the app arguing with their decision.
 *
 * Whether a day is required is the server's call (`weekProgress.isRequiredToday` / `urgency`,
 * from users-service `habitCadence.ts`), never re-derived here. With no `weekProgress` at all the
 * habit is `onTrack`: unknown is not the same as at risk, and a warning colour we cannot back up
 * is the same noise the push reminders were changed to stop making.
 *
 * Kept free of react-native imports so it is unit-testable without the native module graph.
 */
export type HabitRisk = 'streakAtRisk' | 'dueToday' | 'dueSoon' | 'onTrack' | 'restDay' | 'done' | 'paused';

const RISK_RANK: Record<HabitRisk, number> = {
    streakAtRisk: 0,
    dueToday: 1,
    dueSoon: 2,
    onTrack: 3,
    restDay: 4,
    done: 5,
    paused: 6,
};

export interface IHabitRiskInput {
    isCompletedToday: boolean;
    weekProgress?: IWeekProgress;
    /** The habit's live streak, 0 when it has none or the streak is inactive. */
    streakCount: number;
    /** The user paused this habit (`userHabit.pause`). */
    isPaused?: boolean;
}

export const getHabitRisk = ({
    isCompletedToday, weekProgress, streakCount, isPaused,
}: IHabitRiskInput): HabitRisk => {
    if (isPaused && !isCompletedToday) {
        return 'paused';
    }
    if (isCompletedToday) {
        return 'done';
    }
    if (!weekProgress) {
        return 'onTrack';
    }

    const urgency = weekProgress.urgency
        // A server that predates `urgency` still sends the two booleans it is built from.
        || (weekProgress.isMet ? 'met' : (weekProgress.isRequiredToday ? 'required' : 'flexible'));

    if (urgency === 'met') {
        return 'done';
    }
    if (urgency === 'rest') {
        return 'restDay';
    }
    if (urgency === 'soon') {
        return 'dueSoon';
    }
    if (urgency === 'required') {
        if (streakCount > 0) {
            return 'streakAtRisk';
        }
        // A daily habit is required every day, so without a streak "due today" would put a
        // warning outline on every daily habit a new user has. Only a weekly target is lost by
        // skipping today with nothing built yet.
        return weekProgress.target < 7 ? 'dueToday' : 'onTrack';
    }
    return 'onTrack';
};

/**
 * Local hour from which a streak at risk is outlined in red rather than amber. Before it the day
 * still has room, and a screen of red cards at breakfast for someone with five daily streaks
 * would make red mean nothing by the evening, when it matters.
 */
export const STREAK_DANGER_FROM_HOUR = 18;

/** Whether the card gets a warning outline, and which. */
export const getHabitRiskTone = (risk: HabitRisk, localHour: number): 'danger' | 'warning' | null => {
    if (risk === 'streakAtRisk') {
        return localHour >= STREAK_DANGER_FROM_HOUR ? 'danger' : 'warning';
    }
    if (risk === 'dueToday' || risk === 'dueSoon') {
        return 'warning';
    }
    return null;
};

/**
 * Most pressing first; within a tier, the longer streak first (more to lose), then the order the
 * list came in, so two renders of the same data never reshuffle.
 */
export const sortByHabitRisk = <T>(
    items: T[],
    describe: (item: T) => { risk: HabitRisk; streakCount: number },
): T[] => items
        .map((item, index) => ({ item, index, ...describe(item) }))
        .sort((a, b) => (RISK_RANK[a.risk] - RISK_RANK[b.risk])
        || (b.streakCount - a.streakCount)
        || (a.index - b.index))
        .map(({ item }) => item);

/** A translation key and its params, so the caller renders it with its own `translate`. */
export interface IHabitRiskReason {
    key: string;
    params: Record<string, string | number>;
}

export interface ISlippingReasonInput {
    habitName: string;
    risk?: HabitRisk;
    streakCount: number;
    weekProgress?: IWeekProgress;
    /** The streak counts check-ins rather than days (a weekly or fixed-weekday cadence). */
    isCheckinStreak?: boolean;
}

/**
 * The Done filter's "closest to slipping" line (#3459): why the most pressing open habit needs
 * today. Only the three risks that are about today get a line. An `onTrack` habit is not slipping,
 * and naming it as if it were would be the warning-we-cannot-back-up noise `getHabitRisk` avoids.
 * Nor does a week whose target is out of reach: "4 sessions left with 2 days in the week" can't be done.
 */
export const getSlippingReason = ({
    habitName, risk, streakCount, weekProgress, isCheckinStreak,
}: ISlippingReasonInput): IHabitRiskReason | null => {
    const base = 'pages.habits.whatsLeft.reason';
    if (risk === 'streakAtRisk' && streakCount > 0) {
        return {
            key: `${base}.${isCheckinStreak ? 'streakCheckins' : 'streakDays'}`,
            params: { habitName, count: streakCount },
        };
    }
    if ((risk === 'dueToday' || risk === 'dueSoon')
        && weekProgress && !weekProgress.isMet && weekProgress.target < 7) {
        const left = Math.max(1, weekProgress.target - weekProgress.done);
        // A week that began late or changed its target can owe more sessions than it has days left.
        if (left > weekProgress.daysLeft) {
            return null;
        }
        const sessions = left === 1 ? 'oneSession' : 'sessions';
        const days = weekProgress.daysLeft > 1 ? 'DaysLeft' : 'LastDay';
        return {
            key: `${base}.${sessions}${days}`,
            params: { habitName, count: left, days: weekProgress.daysLeft },
        };
    }
    return null;
};
