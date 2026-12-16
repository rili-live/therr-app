/**
 * Learned reminder times (#3155 Phase 1a): when a user usually starts, and usually finishes,
 * their habits, read from their own check-in history.
 *
 * Design: docs/niche-sub-apps/habits/HABITS_LEARNED_REMINDER_TIME_DESIGN.md (§4–§5). The short
 * version:
 *
 *  - One sample per (user, local day): the day's FIRST completed check-in feeds the morning
 *    slot ("when do they start?"), the day's LAST feeds the evening slot ("by when are they
 *    usually done?"). Aggregating per day keeps a user with six habits from outweighing one
 *    with a single habit.
 *  - Recent days count more (10-day half-life). A check-in within an hour of a check-in nudge
 *    we sent counts at 0.35, so the reminder cannot teach itself to fire ever earlier.
 *  - Morning target = P25(first) − 30 min; evening target = P85(last) + 60 min. Each is shrunk
 *    toward the default by a confidence that is 0 under 3 effective days and 1 at 10, rounded
 *    to 5 minutes, and clamped into the same windows the settings screen offers.
 *
 * Pure — no database, no clock — for the same reason as `localReminderSchedule.ts`: the DST,
 * midnight-wrap and backdating cases must be reachable from a test.
 *
 * The output is a *default replacement*, never an explicit choice: `resolveReminderSchedule`
 * gives it no quiet-hours exemption (design §3, decision D2).
 */

import { createHash } from 'crypto';
import {
    DEFAULT_LAST_CHANCE_LOCAL_TIME,
    DEFAULT_MORNING_LOCAL_TIME,
    EVENING_REMINDER_WINDOW,
    getLocalParts,
    IReminderWindow,
    MinutesOfDay,
    MORNING_REMINDER_WINDOW,
    parseTimeOfDay,
} from './localReminderSchedule';

// Tuning constants. Exported rather than env-driven on purpose: they change through a reviewed
// diff with its test cases, not a config edit (design §6.4).
export const LEARNING_WINDOW_DAYS = 28;
export const HALF_LIFE_DAYS = 10;
export const PROMPTED_WEIGHT = 0.35;
export const PROMPTED_WINDOW_MINUTES = 60;
export const MORNING_QUANTILE = 0.25;
export const EVENING_QUANTILE = 0.85;
export const LEAD_MINUTES = 30;
export const GRACE_MINUTES = 60;
export const MIN_DAYS = 3;
export const FULL_DAYS = 10;
/** A first check-in spread (IQR) wider than this halves the morning confidence. */
export const IRREGULAR_SPREAD_MINUTES = 5 * 60;
/** Check-ins before this local time belong to the previous habit-day (design §4.3). */
export const DAY_ANCHOR_MINUTES = 4 * 60;
const ROUND_TO_MINUTES = 5;

const MINUTES_PER_DAY = 24 * 60;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_MINUTE = 60 * 1000;

/** One row of `UserHabitsStore.getCheckinDaySamples`. */
export interface ICheckinDaySample {
    /** The habit-day the check-in was recorded for, YYYY-MM-DD. */
    localDate: string;
    firstCompletedAt: Date;
    lastCompletedAt: Date;
}

export interface ICheckinTimeProfile {
    /** Learned morning target in minutes past midnight, or null when there is nothing to learn yet. */
    morningMinutes: MinutesOfDay | null;
    /** Learned evening target, or null alongside zero confidence. */
    eveningMinutes: MinutesOfDay | null;
    morningConfidence: number;
    eveningConfidence: number;
    /** Day-samples that survived the backdating and window filters. */
    sampleDays: number;
}

interface IWeightedMinute {
    minute: number;
    weight: number;
}

const addDays = (date: string, days: number): string => {
    const shifted = new Date(Date.parse(`${date}T00:00:00Z`) + days * MS_PER_DAY);
    return shifted.toISOString().slice(0, 10);
};

const daysBetween = (from: string, to: string): number => Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / MS_PER_DAY,
);

const toDateString = (value: Date | string): string => (
    value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10)
);

/**
 * The minute this instant contributes for `localDate`, unwrapped past midnight, or null when
 * the instant cannot be about that day (a backdated check-in, §4.2.1).
 *
 * Kept: the same local date (a pre-04:00 minute is unwrapped to +1440, so 00:10 sits next to
 * 23:50 rather than at the start of the day), and the next local date before 04:00 — the
 * late-night spill.
 */
export const unwrapCheckinMinute = (timeZone: string, localDate: string, at: Date): number | null => {
    const parts = getLocalParts(timeZone, at);
    if (!parts) {
        return null;
    }
    if (parts.date === localDate) {
        return parts.minutesOfDay < DAY_ANCHOR_MINUTES ? parts.minutesOfDay + MINUTES_PER_DAY : parts.minutesOfDay;
    }
    if (parts.date === addDays(localDate, 1) && parts.minutesOfDay < DAY_ANCHOR_MINUTES) {
        return parts.minutesOfDay + MINUTES_PER_DAY;
    }
    return null;
};

/** Weighted quantile: the smallest value whose cumulative weight reaches `q` of the total. */
export const weightedQuantile = (samples: IWeightedMinute[], q: number): number | null => {
    const total = samples.reduce((sum, sample) => sum + sample.weight, 0);
    if (!samples.length || total <= 0) {
        return null;
    }
    const sorted = [...samples].sort((a, b) => a.minute - b.minute);
    const threshold = q * total;
    let cumulative = 0;
    // eslint-disable-next-line no-restricted-syntax
    for (const sample of sorted) {
        cumulative += sample.weight;
        if (cumulative >= threshold) {
            return sample.minute;
        }
    }
    return sorted[sorted.length - 1].minute;
};

export const confidenceFromEffectiveDays = (effectiveDays: number): number => Math.min(
    Math.max((effectiveDays - MIN_DAYS) / (FULL_DAYS - MIN_DAYS), 0),
    1,
);

const isPrompted = (at: Date, promptedAt: Date[]): boolean => promptedAt.some((sentAt) => {
    const delta = at.getTime() - sentAt.getTime();
    return delta >= 0 && delta <= PROMPTED_WINDOW_MINUTES * MS_PER_MINUTE;
});

/** Shrink toward the default by confidence, round to 5 minutes, clamp into the slot window. */
export const shrinkRoundClamp = (
    learned: number,
    fallback: MinutesOfDay,
    confidence: number,
    window: IReminderWindow,
): MinutesOfDay => {
    const shrunk = fallback + confidence * (learned - fallback);
    const rounded = Math.round(shrunk / ROUND_TO_MINUTES) * ROUND_TO_MINUTES;
    return Math.min(Math.max(rounded, window.earliest), window.latest);
};

const EMPTY_PROFILE: ICheckinTimeProfile = {
    morningMinutes: null,
    eveningMinutes: null,
    morningConfidence: 0,
    eveningConfidence: 0,
    sampleDays: 0,
};

/**
 * Learn one user's morning and evening reminder targets.
 *
 * @param days       per-day first/last completed check-in, any order
 * @param timeZone   the user's current zone (v1 reads every sample in it, §4.4)
 * @param now        the decision instant; defines "today" and each sample's age
 * @param promptedAt instants a check-in nudge was sent to this user, for the down-weighting
 */
export const learnCheckinTimeProfile = (
    days: ICheckinDaySample[],
    timeZone: string,
    now: Date,
    promptedAt: Date[] = [],
): ICheckinTimeProfile => {
    const today = getLocalParts(timeZone, now)?.date;
    if (!today || !days.length) {
        return { ...EMPTY_PROFILE };
    }

    const firsts: IWeightedMinute[] = [];
    const lasts: IWeightedMinute[] = [];
    const sampleDates = new Set<string>();

    days.forEach((day) => {
        const localDate = toDateString(day.localDate as Date | string);
        const age = daysBetween(localDate, today);
        if (age < 0 || age >= LEARNING_WINDOW_DAYS) {
            return;
        }
        const recency = 0.5 ** (age / HALF_LIFE_DAYS);

        const first = new Date(day.firstCompletedAt);
        const last = new Date(day.lastCompletedAt);
        const firstMinute = unwrapCheckinMinute(timeZone, localDate, first);
        const lastMinute = unwrapCheckinMinute(timeZone, localDate, last);

        if (firstMinute !== null) {
            firsts.push({ minute: firstMinute, weight: recency * (isPrompted(first, promptedAt) ? PROMPTED_WEIGHT : 1) });
            sampleDates.add(localDate);
        }
        if (lastMinute !== null) {
            lasts.push({ minute: lastMinute, weight: recency * (isPrompted(last, promptedAt) ? PROMPTED_WEIGHT : 1) });
            sampleDates.add(localDate);
        }
    });

    const defaultMorning = parseTimeOfDay(DEFAULT_MORNING_LOCAL_TIME) as MinutesOfDay;
    const defaultEvening = parseTimeOfDay(DEFAULT_LAST_CHANCE_LOCAL_TIME) as MinutesOfDay;

    let morningConfidence = confidenceFromEffectiveDays(firsts.reduce((sum, sample) => sum + sample.weight, 0));
    const typicalStart = weightedQuantile(firsts, MORNING_QUANTILE);
    const startUpper = weightedQuantile(firsts, 0.75);
    if (typicalStart !== null && startUpper !== null && startUpper - typicalStart > IRREGULAR_SPREAD_MINUTES) {
        morningConfidence *= 0.5;
    }
    const eveningConfidence = confidenceFromEffectiveDays(lasts.reduce((sum, sample) => sum + sample.weight, 0));
    const typicalFinish = weightedQuantile(lasts, EVENING_QUANTILE);

    return {
        morningMinutes: typicalStart !== null && morningConfidence > 0
            ? shrinkRoundClamp(typicalStart - LEAD_MINUTES, defaultMorning, morningConfidence, MORNING_REMINDER_WINDOW)
            : null,
        eveningMinutes: typicalFinish !== null && eveningConfidence > 0
            ? shrinkRoundClamp(typicalFinish + GRACE_MINUTES, defaultEvening, eveningConfidence, EVENING_REMINDER_WINDOW)
            : null,
        morningConfidence,
        eveningConfidence,
        sampleDays: sampleDates.size,
    };
};

// ---- Flags (design §6.4) ---------------------------------------------------

/** Master switch. Off means byte-for-byte the scheduling every user had before. */
export const isLearnedReminderTimeEnabled = (): boolean => process.env.HABIT_LEARNED_REMINDER_TIME_ENABLED === 'true';

const parseRolloutPercent = (value: string | undefined): number => {
    const parsed = Number(value);
    if (value === undefined || value === '' || !Number.isFinite(parsed)) {
        return 50;
    }
    return Math.min(Math.max(Math.round(parsed), 0), 100);
};

/**
 * Deterministic treatment bucket on sha256(userId): the same user is always in the same group,
 * so the control group stays a control group across runs and pods.
 */
export const isLearnedReminderTimeEnabledFor = (userId: string): boolean => {
    if (!isLearnedReminderTimeEnabled() || !userId) {
        return false;
    }
    const bucket = createHash('sha256').update(`learned-reminder-time:${userId}`).digest().readUInt32BE(0) % 100;
    return bucket < parseRolloutPercent(process.env.HABIT_LEARNED_REMINDER_TIME_ROLLOUT_PERCENT);
};
