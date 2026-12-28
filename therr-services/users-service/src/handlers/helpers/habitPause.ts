import { BrandVariations, PushNotifications } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../../store';
import enqueueNotification, { EnqueueOutcome } from '../../utilities/enqueueNotification';
import { expandExcusedDates } from '../../utilities/habitCadence';
import { addDays, getLocalDate, resolveCheckinTimeZone } from '../../utilities/dailyStreak';
import { ICheckinNudgeRow } from '../../utilities/checkinNudgeRollup';
import {
    getPauseEligibility,
    PAUSE_COOLDOWN_DAYS,
    shouldOfferPauseOnNudge,
    getPauseReminderDedupeKey,
    getPauseReminderSchedule,
    groupExcusedRangesByHabit,
    IHabitPauseRow,
    IPauseReminder,
    toDateString,
} from '../../utilities/habitPause';

/**
 * Orchestration for pausing a habit. The rules are in utilities/habitPause.ts; the endpoints are
 * in handlers/userHabits.ts.
 */

export interface IQueuePauseRemindersArgs {
    pause: IHabitPauseRow;
    timeZone: string;
    locale: string;
    habitName: string;
}

/**
 * Queue the 7/14/30-day "ready to come back?" pushes for a pause. Each row carries the pause id
 * so the worker can drop it once the pause has ended (utilities/checkinNudgeFreshness.ts) — that,
 * not a delete here, is what cancels them: a resume never has to find and remove queue rows, and a
 * resume that lands while a reminder is mid-send cannot race it into a stale push.
 *
 * Pinned to HABITS: pausing only exists in Friends with Habits, and the brand selects the device
 * token, not just the copy.
 */
export const queuePauseReminders = async ({
    pause,
    timeZone,
    locale,
    habitName,
}: IQueuePauseRemindersArgs): Promise<IPauseReminder[]> => {
    const schedule = getPauseReminderSchedule({
        pausedOn: pause.pausedOn,
        timeZone,
        pausedAt: pause.pausedAt ? new Date(pause.pausedAt) : new Date(),
    });

    const outcomes: EnqueueOutcome[] = await Promise.all(schedule.map((reminder) => enqueueNotification({
        brandVariation: BrandVariations.HABITS,
        toUserId: pause.userId,
        type: PushNotifications.Types.habitPauseReminder,
        dedupeKey: getPauseReminderDedupeKey(pause.id, reminder.dayCount),
        scheduledFor: reminder.scheduledFor,
        payload: {
            locale,
            habitName,
            habitGoalId: pause.habitGoalId,
            habitId: pause.habitGoalId,
            dayCount: reminder.dayCount,
            streakCount: pause.streakAtPause,
            // Read by the send-time freshness check, never by the device.
            pauseId: pause.id,
        },
    })));

    const failed = outcomes.filter((outcome) => outcome === 'failed').length;
    if (failed) {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Habit pause: some resume reminders could not be queued'],
            traceArgs: {
                'habitPause.id': pause.id,
                'habitPause.remindersFailed': failed,
                'user.id': pause.userId,
            },
        });
    }

    return schedule;
};

/**
 * End an open pause because the user checked in on the habit today — they are doing it again, so
 * it would be strange to keep calling it paused, and stranger to keep sending "ready to come
 * back?" pushes. Only today's check-in does this: a backdated one fills in a past day and says
 * nothing about whether the user is back.
 *
 * Never throws. A failure leaves the pause open, which costs nothing the user can lose: the
 * check-in still upholds its day, and they can resume by hand.
 */
export const endPauseOnCheckin = async (userId: string, habitGoalId: string, today: string): Promise<IHabitPauseRow | null> => {
    try {
        const result = await Store.habitPauses.close(userId, habitGoalId, today);
        return result ? result.pause : null;
    } catch (err: any) {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Habit pause: could not end pause on check-in'],
            traceArgs: { 'error.message': err?.message, 'user.id': userId, habitGoalId },
        });
        return null;
    }
};

/**
 * The days a habit spent archived count like a pause once it is back (#3736): it had left the list,
 * so it asked nothing of anyone, and a week with such a day in it is not judged. Called after the
 * habit is active again, with the row as it was before, because coming back clears `archivedAt`.
 *
 * Under the pause's own cooldown, or archiving every missed evening would make a streak unbreakable.
 * A pause that archiving itself ended is the same break going on, so that one is carried on.
 *
 * Never throws: the habit is back either way, and without this its streak is judged as before.
 */
export const excuseArchivedDays = async (
    archived: { userId: string; habitGoalId: string; archivedAt?: Date | string | null },
    deviceTimezone?: unknown,
): Promise<void> => {
    const { userId, habitGoalId, archivedAt } = archived;
    if (!archivedAt) {
        return;
    }
    try {
        const [[user], lastClosedPause, streak] = await Promise.all([
            Store.users.getUserById(userId, ['id', 'settingsTimezone']),
            Store.habitPauses.getLastClosed(userId, habitGoalId),
            Store.streaks.getByUserAndHabit(userId, habitGoalId),
        ]);
        // Nothing to protect, so nothing that should start the cooldown either.
        const streakAtPause = Number(streak?.currentStreak) || 0;
        if (streakAtPause <= 0) {
            return;
        }
        const timeZone = resolveCheckinTimeZone(user?.settingsTimezone, deviceTimezone);
        const today = getLocalDate(timeZone);
        const wasEndedByArchiving = !!lastClosedPause?.resumedAt
            && new Date(lastClosedPause.resumedAt).getTime() >= new Date(archivedAt).getTime();
        const pausedOn = (wasEndedByArchiving && toDateString(lastClosedPause?.resumedOn)) || getLocalDate(timeZone, new Date(archivedAt));
        if (pausedOn >= today
            || (!wasEndedByArchiving && !getPauseEligibility({ lastClosedPause, today: pausedOn }).canPause)) {
            return;
        }
        await Store.habitPauses.createClosed({
            userId, habitGoalId, pausedOn, resumedOn: today, streakAtPause,
        });
    } catch (err: any) {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Habit pause: could not excuse the days a habit was archived'],
            traceArgs: { 'error.message': err?.message, 'user.id': userId, habitGoalId },
        });
    }
};

/**
 * Flag the nudges that should offer "Pause": single-habit, live streak, no freezes left
 * (`shouldOfferPauseOnNudge`), on a habit that is pausable right now. Mutates the rows' payloads.
 *
 * One read for the whole run. Fails closed — a read failure offers no Pause button anywhere —
 * because the button is an extra, and a button the server then refuses (already paused, or in
 * the re-pause cooldown) is worse than none. `today` is the digest's day; the cooldown check can
 * be a day off for a user far from it, and the pause endpoint, which judges in the user's own
 * zone, is the authority either way.
 */
export const markPauseOffers = async (rows: ICheckinNudgeRow[], today: string): Promise<number> => {
    const candidates = rows.filter((row) => shouldOfferPauseOnNudge(row.payload));
    if (!candidates.length) {
        return 0;
    }

    try {
        const unpausable = await Store.habitPauses.getUnpausablePairKeys(
            candidates.map((row) => ({ userId: row.userId, habitGoalId: row.payload.habitGoalId as string })),
            addDays(today, -PAUSE_COOLDOWN_DAYS),
        );
        let offered = 0;
        candidates.forEach((row) => {
            if (!unpausable.has(`${row.userId}:${row.payload.habitGoalId}`)) {
                // eslint-disable-next-line no-param-reassign
                row.payload.offerPause = true;
                offered += 1;
            }
        });
        return offered;
    } catch (err: any) {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Habit pause: could not read pause eligibility for nudges; offering none'],
            traceArgs: { 'error.message': err?.message, 'habitPause.candidates': candidates.length },
        });
        return 0;
    }
};

/**
 * The days in [fromDate, upTo] this habit was paused, for the per-habit streak's gap check.
 *
 * Deliberately not caught. Reading "no pauses" on a failure would count paused days as misses and
 * spend freezes on them, or reset the streak — a loss the user cannot undo. Throwing fails the
 * check-in request instead, and the row's `contributedToStreak` is still false, so the client's
 * retry runs the whole streak path again.
 */
export const loadExcusedDatesForHabit = async (
    userId: string,
    habitGoalId: string,
    fromDate: string,
    upTo: string,
): Promise<Set<string>> => {
    const rows = await Store.habitPauses.getOverlapping(userId, fromDate, upTo, habitGoalId);
    if (!rows.length) {
        return new Set();
    }
    return expandExcusedDates(groupExcusedRangesByHabit(rows).get(habitGoalId), fromDate, upTo);
};
