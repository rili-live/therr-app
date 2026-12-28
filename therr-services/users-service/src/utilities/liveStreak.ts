import { addDays } from './dailyStreak';
import {
    addFrozenDates,
    Cadence,
    countMissedPeriods,
    getWeekDates,
} from './habitCadence';
import { normalizeDateString } from './streakHelpers';

/**
 * A habit streak as it stands *today*, not as it was last written (#3285).
 *
 * The stored `currentStreak` is only corrected at the next check-in, when the gap handling in
 * `handlers/habitCheckins.ts` spends freezes or resets it. Until then a lapsed user's card said
 * "12-day streak" and the digest pushed "your 12-day streak is on the line" for a streak the next
 * check-in was about to drop to 1 — at exactly the moment the comeback messaging is trying to
 * avoid an abstinence-violation effect.
 *
 * Pure. It asks the same question the check-in will ask — how many of the habit's periods went
 * unmet since the last completion, and do the remaining freezes cover them — through
 * `countMissedPeriods`, given the same pauses and pact-covered days as the check-in.
 */

export type LiveStreakRisk = 'safe' | 'at_risk' | 'critical';

export interface ILiveStreakInput {
    cadence: Cadence;
    currentStreak: number | string | null | undefined;
    isActive?: boolean | null;
    lastCompletedDate: string | Date | null | undefined;
    gracePeriodDays?: number | string | null;
    graceDaysUsed?: number | string | null;
    /** The user's own calendar date, YYYY-MM-DD. */
    today: string;
    /** `cadenceEffectiveFrom` of the habit goal. */
    effectiveFrom?: string | null;
    /** Days the habit was paused in the gap: never a miss. */
    excusedDates?: Set<string>;
    /**
     * Completed dates in the week of the last completion, for a weekly quota. Absent, that week is
     * given the benefit of the doubt (treated as met): every later week is empty by definition,
     * because the last completion is the latest one, so it is the only week that needs the rows.
     */
    completedDates?: Set<string> | string[];
    /**
     * Days the user's pacts won since the last completion (for a weekly quota, since that week's
     * Monday). The check-in does not hold them against the streak, so neither does this (#3803).
     */
    coveredDates?: Set<string>;
    /** Days the daily streak covered with one of this habit's freezes: already paid for (#3842). */
    frozenDates?: Set<string>;
}

export interface ILiveStreak {
    /** The streak the next check-in would extend: the stored count, or 0 once it is broken. */
    liveStreak: number;
    /** True when a stored, non-zero streak can no longer be saved by the freezes left. */
    isBroken: boolean;
    /**
     * - `critical`: missing today breaks the streak.
     * - `at_risk`:  missing today costs a freeze, or a freeze is already being spent.
     * - `safe`:     nothing is at stake today (checked in, or the cadence leaves room).
     */
    risk: LiveStreakRisk;
    /** Periods already missed since the last completion. */
    missedPeriods: number;
    freezesRemaining: number;
}

const toNumber = (value: unknown): number => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
};

export const computeLiveStreak = (input: ILiveStreakInput): ILiveStreak => {
    const stored = Math.max(0, toNumber(input.currentStreak));
    const freezesRemaining = Math.max(0, toNumber(input.gracePeriodDays) - toNumber(input.graceDaysUsed));
    const lastCompleted = input.lastCompletedDate ? normalizeDateString(input.lastCompletedDate as any) : null;

    if (input.isActive === false || stored <= 0) {
        return {
            liveStreak: 0, isBroken: false, risk: 'safe', missedPeriods: 0, freezesRemaining,
        };
    }
    // A count with no completion date cannot be judged; keep it rather than call it broken.
    if (!lastCompleted) {
        return {
            liveStreak: stored, isBroken: false, risk: 'safe', missedPeriods: 0, freezesRemaining,
        };
    }

    let { completedDates } = input;
    if (input.cadence.kind === 'weeklyQuota' && !completedDates) {
        completedDates = new Set(getWeekDates(lastCompleted));
    }

    // Applied the way the check-in applies it (`handlers/habitCheckins.ts`): a covered day counts
    // towards a quota's week, and is subtracted from the misses of a habit judged by the day.
    const coveredDates = [...(input.coveredDates || [])];
    const isQuota = input.cadence.kind === 'weeklyQuota';
    if (isQuota && coveredDates.length) {
        completedDates = new Set([...(completedDates || []), ...coveredDates]);
    }

    const excusedDates = input.frozenDates?.size
        ? addFrozenDates(input.cadence, input.excusedDates, input.frozenDates, input.coveredDates)
        : input.excusedDates;

    const missedThrough = (throughDate: string) => {
        if (throughDate <= lastCompleted) {
            return 0;
        }
        const missed = countMissedPeriods(input.cadence, {
            lastCompletedDate: lastCompleted,
            throughDate,
            completedDates,
            effectiveFrom: input.effectiveFrom,
            excusedDates,
        });
        const covered = isQuota ? 0 : coveredDates.filter((day) => day > lastCompleted && day < throughDate).length;
        return Math.max(0, missed - covered);
    };

    const missedPeriods = missedThrough(input.today);
    if (missedPeriods > freezesRemaining) {
        return {
            liveStreak: 0, isBroken: true, risk: 'safe', missedPeriods, freezesRemaining,
        };
    }

    // What a check-in tomorrow would find if today goes by without one. Today itself is excused
    // when it is a paused day, the same as any other.
    const missedIfTodayPasses = lastCompleted >= input.today ? 0 : missedThrough(addDays(input.today, 1));
    let risk: LiveStreakRisk = 'safe';
    if (missedIfTodayPasses > freezesRemaining) {
        risk = 'critical';
    } else if (missedIfTodayPasses > 0) {
        risk = 'at_risk';
    }

    return {
        liveStreak: stored, isBroken: false, risk, missedPeriods, freezesRemaining,
    };
};
