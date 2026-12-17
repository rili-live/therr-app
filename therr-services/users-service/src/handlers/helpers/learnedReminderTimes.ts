import { BrandVariations } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../../store';
import { CHECKIN_NUDGE_TYPES } from '../../utilities/checkinNudgeFreshness';
import {
    ICheckinDaySample,
    isLearnedReminderTimeEnabled,
    isLearnedReminderTimeEnabledFor,
    learnCheckinTimeProfile,
    LEARNING_WINDOW_DAYS,
} from '../../utilities/checkinTimeProfile';
import {
    FALLBACK_TIME_ZONE,
    getLocalParts,
    IReminderPreferences,
    isValidTimeZone,
    MinutesOfDay,
    readPreferredReminderTime,
} from '../../utilities/localReminderSchedule';

export interface ILearnedReminderTimes {
    learnedMorningMinutes: MinutesOfDay | null;
    learnedEveningMinutes: MinutesOfDay | null;
    /** True when either slot was learned with partial (0 < c < 1) confidence. */
    isLowConfidence: boolean;
}

export interface ILearnedReminderTimeCounters {
    remindersMorningLearned: number;
    remindersEveningLearned: number;
    remindersLearnedLowConfidence: number;
    learnedProfileReadFailed: number;
}

export const emptyLearnedReminderTimeCounters = (): ILearnedReminderTimeCounters => ({
    remindersMorningLearned: 0,
    remindersEveningLearned: 0,
    remindersLearnedLowConfidence: 0,
    learnedProfileReadFailed: 0,
});

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);

/**
 * Learned morning/evening targets for the treatment-bucket users among `userIds` (#3155 Phase 1a),
 * keyed by user id, to spread into each user's reminder preferences.
 *
 * Two reads for the whole batch: the check-in day samples, and the check-in nudges actually sent
 * (for the prompted down-weighting). Both fail the way the reminder-preferences read does: logged,
 * counted, and an empty map, so every user gets today's defaults. A failed read must degrade to the
 * old behaviour and never skip a nudge (design §6.1).
 *
 * Returns `{}` without touching the database when the master flag is off.
 */
export const loadLearnedReminderTimes = async (
    userIds: string[],
    preferences: Record<string, IReminderPreferences>,
    now: Date,
    counters: ILearnedReminderTimeCounters,
    brand: BrandVariations = BrandVariations.HABITS,
): Promise<Record<string, ILearnedReminderTimes>> => {
    if (!isLearnedReminderTimeEnabled()) {
        return {};
    }

    // Users with both times chosen gain nothing from inference, and the control bucket must not
    // be read at all, so neither costs a row.
    const candidates = [...new Set(userIds)].filter((userId) => {
        if (!isLearnedReminderTimeEnabledFor(userId)) {
            return false;
        }
        const userPreferences = preferences[userId] || {};
        return readPreferredReminderTime(userPreferences.settingsPreferredReminderTime, 'morning') === null
            || readPreferredReminderTime(userPreferences.settingsPreferredEveningReminderTime, 'evening') === null;
    });
    if (!candidates.length) {
        return {};
    }

    // One extra day back for the late-night spill (§4.3), and a UTC date a day earlier still so no
    // zone ahead of UTC loses its oldest day.
    const utcToday = now.toISOString().slice(0, 10);
    const sinceLocalDate = addDays(utcToday, -(LEARNING_WINDOW_DAYS + 1));
    const sentSince = new Date(Date.parse(`${sinceLocalDate}T00:00:00Z`) - MS_PER_DAY);

    let samples: { userId: string; localDate: string; firstCompletedAt: Date; lastCompletedAt: Date }[];
    let sentRows: { userId: string; sentAt: Date }[];
    try {
        [samples, sentRows] = await Promise.all([
            Store.userHabits.getCheckinDaySamples(candidates, sinceLocalDate),
            Store.notificationQueue.getSentTimesByType(brand, candidates, [...CHECKIN_NUDGE_TYPES], sentSince),
        ]);
    } catch (err: any) {
        // eslint-disable-next-line no-param-reassign
        counters.learnedProfileReadFailed += 1;
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: [err?.message, 'Learned reminder time: failed to read check-in history; using defaults'],
        });
        return {};
    }

    const daysByUser: Record<string, ICheckinDaySample[]> = {};
    samples.forEach((row) => {
        (daysByUser[row.userId] ||= []).push(row);
    });
    const promptedByUser: Record<string, Date[]> = {};
    sentRows.forEach((row) => {
        if (row.sentAt) {
            (promptedByUser[row.userId] ||= []).push(new Date(row.sentAt));
        }
    });

    const result: Record<string, ILearnedReminderTimes> = {};
    candidates.forEach((userId) => {
        const days = daysByUser[userId];
        if (!days?.length) {
            return;
        }
        const zone = preferences[userId]?.settingsTimezone;
        const timeZone = isValidTimeZone(zone) ? zone.trim() : FALLBACK_TIME_ZONE;
        if (!getLocalParts(timeZone, now)) {
            return;
        }
        const profile = learnCheckinTimeProfile(days, timeZone, now, promptedByUser[userId] || []);
        if (profile.morningMinutes === null && profile.eveningMinutes === null) {
            return;
        }
        result[userId] = {
            learnedMorningMinutes: profile.morningMinutes,
            learnedEveningMinutes: profile.eveningMinutes,
            isLowConfidence: (profile.morningMinutes !== null && profile.morningConfidence < 1)
                || (profile.eveningMinutes !== null && profile.eveningConfidence < 1),
        };
    });
    return result;
};

/** Spread a user's learned times (if any) into their reminder preferences. */
export const withLearnedReminderTimes = <T extends IReminderPreferences>(
    preferences: T,
    learned: ILearnedReminderTimes | undefined,
): T => (learned
        ? { ...preferences, learnedMorningMinutes: learned.learnedMorningMinutes, learnedEveningMinutes: learned.learnedEveningMinutes }
        : preferences);

/** Count what the schedule actually used, so treatment vs control is visible in the digest logs. */
export const countLearnedReminderTimeUse = (
    schedule: { morningSource: string; eveningSource: string },
    learned: ILearnedReminderTimes | undefined,
    counters: ILearnedReminderTimeCounters,
): void => {
    if (schedule.morningSource === 'learned') {
        // eslint-disable-next-line no-param-reassign
        counters.remindersMorningLearned += 1;
    }
    if (schedule.eveningSource === 'learned') {
        // eslint-disable-next-line no-param-reassign
        counters.remindersEveningLearned += 1;
    }
    if (learned?.isLowConfidence && (schedule.morningSource === 'learned' || schedule.eveningSource === 'learned')) {
        // eslint-disable-next-line no-param-reassign
        counters.remindersLearnedLowConfidence += 1;
    }
};
