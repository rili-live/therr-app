/**
 * Pact progress statistics — derived, not denormalized.
 *
 * `habits.pact_members` carries stat columns (totalCheckins, completedCheckins,
 * currentStreak, longestStreak, completionRate) but they are only ever written
 * from the check-in handler's `if (pactId)` branch, and no client sends a
 * `pactId` when checking in — a check-in is logged against a habit goal, and
 * the goal is what a pact is built on. So those columns sit at their table
 * defaults (0 / NULL) forever and the progress-comparison card renders empty.
 *
 * They are also structurally unable to hold a real completion rate: the
 * increment only runs for *completed* check-ins and bumps `totalCheckins` and
 * `completedCheckins` together, so the ratio is always 100%.
 *
 * These helpers derive the same numbers from the source-of-truth tables
 * (`habits.streaks` and `habits.habit_checkins`) keyed on (userId, habitGoalId)
 * over the pact's own date window. That reads correctly for pacts already in
 * flight without a backfill, and without a client release.
 */
import { normalizeDateString } from './streakHelpers';
import { getCadence, countScheduledForRange } from './habitCadence';
import { addDays, daysBetween, getLocalDate } from './dailyStreak';
import { FALLBACK_TIME_ZONE } from './localReminderSchedule';

export interface IPactStatsWindow {
    startDate: string; // YYYY-MM-DD
    endDate: string; // YYYY-MM-DD
}

export interface IPactStatsGoal {
    frequencyType?: string;
    frequencyCount?: number;
    targetDaysOfWeek?: number[] | null;
}

export interface IPactMemberStats {
    totalCheckins: number;
    completedCheckins: number;
    /** The streak as it stands today, 0 once it has ended: what the member's own habit card shows (#3843). */
    currentStreak: number;
    /** The count as last written, which only the member's next check-in corrects. */
    storedCurrentStreak: number;
    longestStreak: number;
    completionRate: number;
    /**
     * What decides the pact's winner and the completion achievements. The completion rate, except for
     * someone who paused and did less than half of the pact's full schedule: their pauses don't count
     * here, or pausing nearly everything and doing one day would win at 100% (#3830).
     */
    rankingRate: number;
    /**
     * Whether this member has a completed check-in for the pact's habit goal
     * **today**, on the service's UTC habit day.
     *
     * A statement about the member's habit, not about the pact: it stays
     * factual for a pact that has already ended, and the caller decides
     * whether showing it makes sense there. Pacts with no measurable window
     * (pending, or not yet started) report `false` along with every other
     * zeroed stat — there is nothing to be late for yet.
     */
    checkedInToday: boolean;
}

export const ZERO_PACT_MEMBER_STATS: IPactMemberStats = {
    totalCheckins: 0,
    completedCheckins: 0,
    currentStreak: 0,
    storedCurrentStreak: 0,
    longestStreak: 0,
    completionRate: 0,
    rankingRate: 0,
    checkedInToday: false,
};

/**
 * The date range a pact's progress is measured over, clamped to today so an
 * in-flight pact isn't scored against days that haven't happened yet.
 *
 * Returns null when there is nothing to measure: a pending pact has no
 * startDate, and a pact scheduled to start later has no elapsed days.
 */
export const getPactStatsWindow = (
    pact: { startDate?: string | Date | null; endDate?: string | Date | null } | null | undefined,
    // A pact is a group, so its window cannot be resolved in one member's zone the way
    // "did *you* check in today?" can. The service fallback zone is the closest available
    // stand-in and the one every other unattributable habits decision already uses; UTC would
    // extend the denominator into a day that has not started yet for the whole Americas, and
    // dip everyone's completion rate every evening.
    today: string = getLocalDate(FALLBACK_TIME_ZONE),
): IPactStatsWindow | null => {
    if (!pact?.startDate) {
        return null;
    }

    const startDate = normalizeDateString(pact.startDate);
    if (startDate > today) {
        return null;
    }

    // An abandoned/expired pact keeps its endDate; a pact whose endDate is
    // somehow missing is measured through today.
    const pactEndDate = pact.endDate ? normalizeDateString(pact.endDate) : today;
    const endDate = pactEndDate < today ? pactEndDate : today;

    return endDate < startDate ? null : { startDate, endDate };
};

/**
 * How many check-ins the habit's cadence called for across an inclusive date
 * range. This is the denominator of the completion rate — counting only the
 * check-in rows that exist would make every rate 100%.
 */
export const countScheduledCheckins = (
    startDate: string,
    endDate: string,
    goal?: IPactStatsGoal | null,
): number => countScheduledForRange(getCadence(goal), startDate, endDate);

/**
 * The same for a member who paused: a paused day asks nothing of them (#3830). `excusedDates` are the
 * paused days in the range on which they didn't check in anyway.
 *
 * A weekly target is counted per seven days of the pact, as in `countScheduledForRange`. A week with
 * paused days still asks for the target as far as the days left allow it. A week without any asks
 * what it asks of everyone else, or one paused day would lower the bar for the whole pact.
 */
export const countScheduledAroundPauses = (
    startDate: string,
    endDate: string,
    goal: IPactStatsGoal | null | undefined,
    excusedDates: Set<string>,
): number => {
    const scheduled = countScheduledCheckins(startDate, endDate, goal);
    const excused = [...excusedDates].filter((day) => day >= startDate && day <= endDate);
    if (!scheduled || !excused.length) {
        return scheduled;
    }

    const cadence = getCadence(goal);
    if (cadence.kind !== 'weeklyQuota') {
        return scheduled - excused.filter((day) => countScheduledForRange(cadence, day, day) > 0).length;
    }

    const totalDays = daysBetween(startDate, endDate) + 1;
    // The last week can be a partial one, and `countScheduledForRange` asks more of it than it has days.
    const fullWeeks = Math.floor(totalDays / 7);
    let asked = 0;
    for (let offset = 0; offset < totalDays; offset += 7) {
        const days = Math.min(7, totalDays - offset);
        const from = addDays(startDate, offset);
        const upTo = addDays(from, days - 1);
        const paused = excused.filter((day) => day >= from && day <= upTo).length;
        const askedOfEveryone = days === 7 ? cadence.count : scheduled - fullWeeks * cadence.count;
        asked += paused ? Math.min(cadence.count, days - paused) : askedOfEveryone;
    }
    return Math.min(asked, totalDays - excused.length);
};

/** The share of the full schedule from which someone's pauses count toward winning. */
const MIN_SHARE_TO_RANK_WITH_PAUSES = 0.5;

/** `completed` of `scheduled` in percent, two decimals. More check-ins than scheduled is still 100%. */
const toRate = (completed: number, scheduled: number): number => {
    const total = Math.max(scheduled, completed);
    return total > 0 ? Math.round((completed / total) * 10000) / 100 : 0;
};

/**
 * Assemble one member's stats. `completedCheckins` is a count of completed
 * check-in rows inside the pact window; `streak` is the member's streak row
 * for the pact's habit goal (streaks are per user+goal, so a member who was
 * already building the habit solo keeps that streak when they join a pact).
 * `liveStreak` is that streak judged on the member's own today; without a streak row it is 0.
 */
export const buildPactMemberStats = ({
    scheduledCount,
    fullScheduledCount = scheduledCount,
    completedCheckins,
    streak,
    liveStreak,
    checkedInToday = false,
}: {
    /** What the cadence asked of this member, their paused days left out. */
    scheduledCount: number;
    /** What it asked of someone who never paused. */
    fullScheduledCount?: number;
    completedCheckins: number;
    streak?: { currentStreak?: number | string; longestStreak?: number | string } | null;
    /** Not optional, so that a caller with a streak cannot forget to judge it. */
    liveStreak: number | undefined;
    checkedInToday?: boolean;
}): IPactMemberStats => {
    const completed = Math.max(0, Math.round(Number(completedCheckins) || 0));
    // A user can log more check-ins than the cadence schedules (a 3x/week
    // habit done daily), so widen the denominator rather than report >100%.
    const totalCheckins = Math.max(Math.max(0, scheduledCount), completed);
    const completionRate = toRate(completed, scheduledCount);
    const rankingRate = completed >= fullScheduledCount * MIN_SHARE_TO_RANK_WITH_PAUSES
        ? completionRate
        : toRate(completed, fullScheduledCount);

    return {
        totalCheckins,
        completedCheckins: completed,
        currentStreak: liveStreak || 0,
        storedCurrentStreak: Number(streak?.currentStreak) || 0,
        longestStreak: Number(streak?.longestStreak) || 0,
        completionRate,
        rankingRate,
        checkedInToday,
    };
};
