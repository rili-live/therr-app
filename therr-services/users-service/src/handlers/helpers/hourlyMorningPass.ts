import { PoolClient } from 'pg';
import { BrandVariations, HabitGoalTypes, PushNotifications } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../../store';
import { IUserHabitReminderRow } from '../../store/UserHabitsStore';
import enqueueNotification, { EnqueueOutcome } from '../../utilities/enqueueNotification';
import { shouldNudgeToday } from '../../utilities/streakHelpers';
import { addDays, getWeekStart } from '../../utilities/dailyStreak';
import { getCadence, getWarnableFrom } from '../../utilities/habitCadence';
import {
    checkinNudgeDedupeKey,
    createCheckinNudgeAccumulator,
    lastChanceNudgeDedupeKey,
} from '../../utilities/checkinNudgeRollup';
import {
    getLocalParts,
    IReminderPreferences,
    isValidTimeZone,
    localTimeToInstant,
    resolveReminderSchedule,
} from '../../utilities/localReminderSchedule';
import {
    buildHabitLifecycleContext,
    isPhaseEngineEnabled,
    pairKey,
    EMPTY_LIFECYCLE_CONTEXT,
} from '../../utilities/habitLifecycleContext';
import { createNameResolvers } from '../../utilities/notificationNames';
import { RetentionMessageVariant } from '../../utilities/retentionLadder';
import { markPauseOffers } from './habitPause';
import {
    countLearnedReminderTimeUse,
    emptyLearnedReminderTimeCounters,
    ILearnedReminderTimeCounters,
    loadLearnedReminderTimes,
    withLearnedReminderTimes,
} from './learnedReminderTimes';
import { isSoloGraceCheckinRefused } from './soloHabitAccess';
import { evaluateDailyStreak } from './dailyStreak';
import { createPlusLookup, loadNudgeStreak } from './liveStreakRead';
import {
    decideNudgeRetention,
    emptyRetentionCounters,
    isDayTwoCandidate,
    isNewUserMessageCandidate,
    isUserBackedOff,
    loadRetentionContext,
    loadUsersWithDevice,
} from './retentionMessaging';

/**
 * The hourly morning pass (#3155): the morning check-in nudge, decided in each user's own early
 * morning instead of at the daily digest's 14:00 UTC.
 *
 * WHY. The daily digest decides once a day at 09:00 America/Chicago. `resolveReminderSchedule`
 * turns a morning slot that has already passed into "as soon as possible" and drops a last-chance
 * slot that falls less than four hours after it, so the further east a user is, the worse their
 * day goes: Europe/Berlin got its "morning" nudge at 16:00, and Asia/Kolkata at about 20:30 with no
 * last-chance nudge at all. The best-retaining cohort is now largely India, the UK and Germany.
 *
 * WHAT. Once an hour, for users whose local time is 04:00–04:59, this queues the same check-in
 * nudge the digest would have — the morning slot (08:00 local ± jitter, or the user's own time)
 * and the evening last-chance slot (19:30 local) — with dedupe keys stamped with the user's *local*
 * date. Every valid zone, half-hour ones included, passes through 04:xx exactly once a day, so each
 * user is decided on once, about four hours before their morning slot. Nothing is sent from here;
 * rows land in `main.notificationQueue` for the worker, with the send-time freshness gate intact.
 *
 * WHAT IT LEAVES TO THE DAILY RUN. Everything else: partner pushes, pact expiry, the lifecycle
 * milestones and phase writes, the comeback ladder, the weekly recap, and the first-checkin /
 * day-two messages for users it reaches the same day. East of about UTC+7 it is night when that run
 * decides, so this pass sends those two pushes there, judged on the day they arrive (#3835). Someone
 * without a device gets "Day 2" by e-mail, which has no queue to wait in: where the daily run is past
 * midnight, a second look at 08:00 local sends it, once that day's daytime has begun (#3837). With
 * the flag on, the daily run keys its own check-in nudges by the user's local date as well, so a
 * user this pass already reached collides on the queue's UNIQUE (brandVariation, userId, dedupeKey)
 * and gets no second row — and a user it missed (a skipped hour, a pod restart) still gets the
 * daily run's, exactly as before. The exception is a user whose daily-run nudge would only arrive the
 * next day (UTC+7 and east): the daily run leaves them to this pass, which judges the day the push
 * arrives (`findUsersLeftToHourlyPass`, #3833). Users with no saved zone are never touched here: they stay on the
 * daily run's America/Chicago fallback, unchanged.
 *
 * SAFE TO RUN TWICE. Two pods take `pg_try_advisory_lock`, so one does the work and the other
 * returns; and a second run in the same hour inserts nothing because the keys hold no time.
 *
 * Off unless HABIT_HOURLY_MORNING_PASS_ENABLED=true, so it deploys dark.
 */

/** Postgres advisory locks are keyed by number; a literal is greppable and cannot drift. */
export const HOURLY_MORNING_PASS_LOCK_KEY = 8155001;

/** The local hour whose users each tick decides on. Four hours ahead of the default 08:00 slot. */
export const MORNING_PASS_LOCAL_HOUR = 4;

/**
 * The hours a tick reads: the pass hour, then the hour after it again. A user the daily run left to
 * this pass has no other row, so a tick that failed or never ran is made up an hour later (#3833).
 * For everyone the first tick reached, the date-stamped keys make the second one insert nothing.
 * The second hour is read only where the local date is ahead of UTC's: the daily run still covers
 * everyone else, and in Hawaii it runs between the two, so a second look could undo its decision.
 */
const MORNING_PASS_READ_HOURS = [MORNING_PASS_LOCAL_HOUR, MORNING_PASS_LOCAL_HOUR + 1];

/**
 * The local hours in which "Day 2" is e-mailed to users without a device whom the daily run would reach
 * on day three (#3837). The second makes up a missed tick or a failed read, not an e-mail SES refused:
 * that one is claimed already, and the claim is what keeps it to one e-mail.
 */
const DAY_TWO_EMAIL_LOCAL_HOURS = [8, 9];

/** When Cloud Scheduler fires the daily run: `0 9 * * *` America/Chicago (docs/CROSS_REPO_INTEGRATION.md). */
const DAILY_RUN_TIME_ZONE = 'America/Chicago';
const DAILY_RUN_MINUTES = 9 * 60;
/** The run decides on nudges some minutes in. Someone this close to their quiet hours counts as late. */
const DAILY_RUN_MARGIN_MINUTES = 15;

const TICK_INTERVAL_MS = 60 * 60 * 1000;

/** Whether a tick at `at` takes the second look, in the 05:00 hour, at a zone on `localToday`. Pure. */
const isSecondLookTaken = (localToday: string, at: Date): boolean => localToday > at.toISOString().slice(0, 10);

/** Same contract as the daily digest's DIGEST_MAX_HABITS, read once per candidate local date. */
export const MORNING_PASS_MAX_HABITS = 2000;

export const isHourlyMorningPassEnabled = (): boolean => process.env.HABIT_HOURLY_MORNING_PASS_ENABLED === 'true';

const areLastChanceRemindersEnabled = (): boolean => process.env.HABIT_LAST_CHANCE_REMINDERS_ENABLED !== 'false';
const areDailyRemindersEnabled = (): boolean => process.env.HABIT_DAILY_REMINDERS_ENABLED !== 'false';

export interface IHourlyMorningPassCounters {
    /** False when another pod held the lock, or the pass is disabled. */
    ran: boolean;
    habitsEvaluated: number;
    usersInWindow: number;
    morningQueued: number;
    lastChanceQueued: number;
    deduped: number;
    remindersNotDue: number;
    remindersMutedByHabit: number;
    remindersSoloGraceLocked: number;
    remindersMutedByPreference: number;
    lastChanceMutedByPreference: number;
    lastChanceNotScheduled: number;
    lastChanceSkippedNoStreak: number;
    nudgesTapered: number;
    /** "Day 1" and "Day 2" pushes, for users the daily run would reach a day late (#3835). In `morningQueued` too. */
    firstCheckinQueued: number;
    dayTwoQueued: number;
    /** "Day 2" e-mails, for users without a device the daily run would reach on day three (#3837). */
    dayTwoEmailed: number;
    /** Lapsed users, and the first-checkin / day-two ones the daily run reaches in time or whose message is an e-mail. */
    leftToDailyRun: number;
    habitsCapped: boolean;
    errors: number;
    /** Learned reminder times (#3155 Phase 1a). All zero while the flag is off. */
    learnedReminderTime: ILearnedReminderTimeCounters;
}

export const emptyHourlyMorningPassCounters = (): IHourlyMorningPassCounters => ({
    ran: false,
    habitsEvaluated: 0,
    usersInWindow: 0,
    morningQueued: 0,
    lastChanceQueued: 0,
    deduped: 0,
    remindersNotDue: 0,
    remindersMutedByHabit: 0,
    remindersSoloGraceLocked: 0,
    remindersMutedByPreference: 0,
    lastChanceMutedByPreference: 0,
    lastChanceNotScheduled: 0,
    lastChanceSkippedNoStreak: 0,
    nudgesTapered: 0,
    firstCheckinQueued: 0,
    dayTwoQueued: 0,
    dayTwoEmailed: 0,
    leftToDailyRun: 0,
    habitsCapped: false,
    errors: 0,
    learnedReminderTime: emptyLearnedReminderTimeCounters(),
});

/**
 * True when `timeZone` is a usable zone whose local hour at `now` is `localHour`. Pure.
 */
export const isInMorningPassWindow = (
    timeZone: unknown,
    now: Date,
    localHour: number = MORNING_PASS_LOCAL_HOUR,
): boolean => {
    if (!isValidTimeZone(timeZone)) {
        return false;
    }
    const parts = getLocalParts(timeZone.trim(), now);
    return !!parts && Math.floor(parts.minutesOfDay / 60) === localHour;
};

/**
 * The local dates a zone in the pass hour can be on at `now`. At one instant every zone whose
 * local hour is 04 has an offset within the same hour band, modulo a day — so there are at most
 * two such bands inside the real range of offsets (UTC−12 to UTC+14), e.g. UTC−12 and UTC+12 at
 * 16:00 UTC, and they sit on different calendar days. Pure.
 */
export const getMorningPassLocalDates = (now: Date, localHour: number = MORNING_PASS_LOCAL_HOUR): string[] => {
    const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
    const dates = new Set<string>();
    // Every offset that puts the local time inside that hour at `now`, in 15-minute steps
    // (the finest real offset granularity), across the real range of offsets.
    for (let offset = -12 * 60; offset <= 14 * 60; offset += 15) {
        const localMinutes = utcMinutes + offset;
        const minutesOfDay = ((localMinutes % 1440) + 1440) % 1440;
        if (Math.floor(minutesOfDay / 60) === localHour) {
            dates.add(new Date(now.getTime() + offset * 60 * 1000).toISOString().slice(0, 10));
        }
    }
    return [...dates].sort();
};

/** When the daily run of `localDate` decides on nudges, at the latest. */
const getDailyRunInstant = (localDate: string): Date | null => {
    const [year, month, day] = localDate.split('-').map(Number);
    return localTimeToInstant(DAILY_RUN_TIME_ZONE, { year, month, day }, DAILY_RUN_MINUTES + DAILY_RUN_MARGIN_MINUTES);
};

/**
 * True when the daily run of `localDate` comes on a later date in this zone, so an e-mail it sends for
 * that date is a day late. An e-mail goes out at once, so only the clock counts. Pure.
 */
export const isPastMidnightAtDailyRun = (timeZone: string, localDate: string): boolean => {
    const runAt = getDailyRunInstant(localDate);
    const local = runAt && getLocalParts(timeZone.trim(), runAt);
    return !!local && local.date > localDate;
};

/**
 * The local dates to read at `now` for `localHour`'s "Day 2" e-mails: only those where some zone in that
 * hour can be past midnight at the daily run. Everywhere else the read would find nobody. Pure.
 */
export const getDayTwoEmailDates = (now: Date, localHour: number): string[] => getMorningPassLocalDates(now, localHour)
    .filter((localToday) => {
        // The earliest their next midnight can be: they are at most a minute short of the next hour.
        const nextMidnight = now.getTime() + (23 - localHour) * 60 * 60 * 1000;
        const runAt = getDailyRunInstant(localToday);
        return !!runAt && nextMidnight < runAt.getTime();
    });

/**
 * True when a push from the daily run of `localDate` would still reach this user on that date. It asks
 * the same schedule the run does, so quiet hours and chosen times count. Pure.
 */
export const isReachedByDailyRun = (userId: string, preferences: IReminderPreferences, localDate: string): boolean => {
    const runAt = getDailyRunInstant(localDate);
    return !!runAt && resolveReminderSchedule(preferences, runAt, { jitterSeed: userId }).morningLocalDate <= localDate;
};

export interface IDailyRunNudge {
    userId: string;
    timeZone?: string | null;
    /** The user's own date when the daily run's nudge would reach them. */
    arrivalDate: string;
}

/**
 * Of the daily run's nudges, the users to leave to this pass because the nudge would arrive on a
 * later day than the run judged (#3833). East of about UTC+7 the run is at night: a push that says a
 * freeze is left arrives after the day in between has claimed it. Queued anyway, it would take the
 * dedupe key this pass needs a few hours later, and the wrong one would be sent.
 *
 * Only users this pass will really decide on. Anyone else would hear nothing, so the daily run keeps:
 * - a zone the database doesn't list, which the pass's read never matches;
 * - a user whose 04:00 hour on that date is already over.
 * The caller keeps new users without a device while their message can still be e-mailed in time.
 *
 * Someone who counts as lapsed on that date hears nothing that morning. The next daily run sends the
 * comeback, which reaches them the morning after. Someone whose day two is the run's date gets this
 * pass's plain nudge: a "Day 2, yesterday you started" that arrives on day three is wrong.
 * A failed read leaves nobody to this pass: a nudge judged a day early is better than none.
 */
export const findUsersLeftToHourlyPass = async (
    nudges: IDailyRunNudge[],
    runDate: string,
    now: Date,
): Promise<Set<string>> => {
    const left = new Set<string>();
    if (!isHourlyMorningPassEnabled() || !areDailyRemindersEnabled()) {
        return left;
    }

    const late = nudges.filter(({ timeZone, arrivalDate }) => {
        if (arrivalDate <= runDate || !isValidTimeZone(timeZone)) {
            return false;
        }
        const local = getLocalParts(timeZone.trim(), now);
        return !!local && (local.date < arrivalDate
            || (local.date === arrivalDate && Math.floor(local.minutesOfDay / 60) <= MORNING_PASS_LOCAL_HOUR));
    });
    if (!late.length) {
        return left;
    }

    try {
        const listedZones = await Store.users.getListedTimeZones([...new Set(late.map(({ timeZone }) => String(timeZone).trim()))]);
        late.filter(({ timeZone }) => listedZones.has(String(timeZone).trim())).forEach(({ userId }) => left.add(userId));
        return left;
    } catch (err: any) {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: [err?.message, 'Habits digest: could not tell whom the hourly morning pass reaches; queuing their nudges now'],
            traceArgs: { 'habitsDigest.lateNudges': late.length },
        });
        return new Set();
    }
};

interface IRunArgs {
    now?: Date;
    counters?: IHourlyMorningPassCounters;
}

/**
 * One pass over the users in the morning window. Does not take the lock — `runHourlyMorningTick`
 * does — so tests can drive it directly.
 */
export const runHourlyMorningPass = async ({
    now = new Date(),
    counters: providedCounters,
}: IRunArgs = {}): Promise<IHourlyMorningPassCounters> => {
    // Filled in place, so a caller that passed its own object (the tick) reads the same counts.
    const allCounters = providedCounters || emptyHourlyMorningPassCounters();
    const brand = BrandVariations.HABITS;
    allCounters.ran = true;

    if (!areDailyRemindersEnabled()) {
        return allCounters;
    }

    const windows = MORNING_PASS_READ_HOURS.flatMap((localHour) => getMorningPassLocalDates(now, localHour)
        .filter((localToday) => localHour === MORNING_PASS_LOCAL_HOUR || isSecondLookTaken(localToday, now))
        .map((localToday) => ({ localHour, localToday, isEmailOnly: false })));
    // Nothing but the "Day 2" e-mail comes from these, and only its own counter and errors move.
    windows.push(...DAY_TWO_EMAIL_LOCAL_HOURS.flatMap((localHour) => getDayTwoEmailDates(now, localHour)
        .map((localToday) => ({ localHour, localToday, isEmailOnly: true }))));

    // eslint-disable-next-line no-restricted-syntax
    for (const { localHour, localToday, isEmailOnly } of windows) {
        // The e-mail hours count nothing but their e-mails and errors: the other counters describe the 04:00 hour.
        const counters = isEmailOnly ? emptyHourlyMorningPassCounters() : allCounters;
        // eslint-disable-next-line no-await-in-loop
        const habits: IUserHabitReminderRow[] = await Store.userHabits
            .getActiveForReminders(localToday, getWeekStart(localToday), MORNING_PASS_MAX_HABITS, {
                at: now,
                localHour,
            })
            .catch((err: any) => {
                allCounters.errors += 1;
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Hourly morning pass: failed to read trackable habits'],
                });
                return [] as IUserHabitReminderRow[];
            });
        counters.habitsEvaluated += habits.length;
        if (habits.length >= MORNING_PASS_MAX_HABITS) {
            // The read is already one hour's cohort, so this is a real overflow: the habits past
            // the cap get the daily run's nudge instead, or none if that run left them to this pass
            // (#3833). Loud, so it is seen before it is common.
            allCounters.habitsCapped = true;
            logSpan({
                level: 'warn',
                messageOrigin: 'API_SERVER',
                messages: ['Hourly morning pass: habit read hit its cap; the rest fall back to the daily run'],
                traceArgs: { localToday, cap: MORNING_PASS_MAX_HABITS },
            });
        }
        if (!habits.length) {
            // eslint-disable-next-line no-continue
            continue;
        }

        // Only users whose own saved zone is in the window *and* on this local date. A user with
        // no zone is the daily run's, unchanged.
        // eslint-disable-next-line no-await-in-loop
        const preferences = await Store.users
            .getHabitReminderPreferences([...new Set(habits.map((habit) => habit.userId))])
            .catch((err: any) => {
                allCounters.errors += 1;
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Hourly morning pass: failed to read reminder preferences'],
                });
                return {} as Record<string, any>;
            });
        const inWindow = new Set(Object.keys(preferences).filter((userId) => {
            const zone = preferences[userId]?.settingsTimezone;
            return isInMorningPassWindow(zone, now, localHour)
                && getLocalParts(String(zone).trim(), now)?.date === localToday;
        }));
        const windowHabits = habits.filter((habit) => inWindow.has(habit.userId));
        counters.usersInWindow += inWindow.size;
        if (!windowHabits.length) {
            // eslint-disable-next-line no-continue
            continue;
        }

        // Lapsed users get the comeback ladder, and first-checkin / day-two users get their nudge
        // rewritten — both decided by the daily run, which this pass leaves them to. The exception is
        // a new user that run would reach a day late: their message goes out from here (#3835).
        const retentionCounters = emptyRetentionCounters();
        // eslint-disable-next-line no-await-in-loop
        const retention = await loadRetentionContext([...inWindow], localToday, retentionCounters);
        // Asked of the next tick, not this one: at 04:35 in India it is still yesterday in UTC, at 05:35 it isn't.
        const isReadAgain = localHour === MORNING_PASS_LOCAL_HOUR
            && isSecondLookTaken(localToday, new Date(now.getTime() + TICK_INTERVAL_MS));
        if (retentionCounters.profileReadFailed) {
            allCounters.errors += 1;
            // Without the history a new user gets the plain nudge, and it takes the key their message needs.
            if (isReadAgain) {
                // eslint-disable-next-line no-continue
                continue;
            }
        }
        const lateNewUsers = [...inWindow].filter((userId) => (isEmailOnly
            ? isDayTwoCandidate(retention, userId) && isPastMidnightAtDailyRun(String(preferences[userId]?.settingsTimezone), localToday)
            : isNewUserMessageCandidate(retention, userId) && !isReachedByDailyRun(userId, preferences[userId] || {}, localToday)));
        // Without a device the message is an e-mail: "Day 1" stays with the daily run, "Day 2" goes out in
        // the e-mail hours. When the devices can't be read, the 05:00 tick tries again; the last tick
        // sends the plain nudge and claims nothing.
        // eslint-disable-next-line no-await-in-loop
        const usersWithDevice = await loadUsersWithDevice(brand, lateNewUsers);
        if (isEmailOnly && !usersWithDevice) {
            allCounters.errors += 1;
        }
        const newUsersHere = new Set(lateNewUsers.filter((userId) => {
            if (isEmailOnly) {
                return !!usersWithDevice && !usersWithDevice.has(userId);
            }
            return usersWithDevice ? usersWithDevice.has(userId) : !isReadAgain;
        }));
        if (isEmailOnly && !newUsersHere.size) {
            // eslint-disable-next-line no-continue
            continue;
        }
        const isLeftToDailyRun = (userId: string): boolean => (isEmailOnly
            ? !newUsersHere.has(userId)
            : isUserBackedOff(retention, userId)
                || (isNewUserMessageCandidate(retention, userId) && !newUsersHere.has(userId)));

        // The phase engine's taper, read but never written: milestones and phase writes stay with
        // the daily run.
        const lifecycle = isPhaseEngineEnabled()
            // eslint-disable-next-line no-await-in-loop
            ? await buildHabitLifecycleContext(
                windowHabits.map((habit) => ({ userId: habit.userId, habitGoalId: habit.habitGoalId })),
                localToday,
            ).catch(() => EMPTY_LIFECYCLE_CONTEXT)
            : EMPTY_LIFECYCLE_CONTEXT;

        const nudges = createCheckinNudgeAccumulator();
        const isPlus = createPlusLookup();
        /**
         * Settles the person's daily streak up to yesterday, once, before their reminder counts freezes. The
         * daily run does this first; here it may be hours away, and could still borrow the freeze the reminder
         * promises (#3859). Resolves to whether it spent one. A failure leaves the days to the daily run.
         */
        const settledUsers = new Map<string, Promise<boolean>>();
        const settleBeforeNudge = (userId: string): Promise<boolean> => {
            const settled = settledUsers.get(userId) || evaluateDailyStreak(userId, addDays(localToday, -1))
                .then(({ events }) => !!events?.freezeSaved)
                .catch((err: any) => {
                    logSpan({
                        level: 'warn',
                        messageOrigin: 'API_SERVER',
                        messages: ['Hourly morning pass: could not settle the daily streak first'],
                        traceArgs: { 'error.message': err?.message, 'user.id': userId },
                    });
                    return false;
                });
            settledUsers.set(userId, settled);
            return settled;
        };
        const leftUsers = new Set<string>();
        // eslint-disable-next-line no-restricted-syntax
        for (const habit of windowHabits) {
            // As in the daily run: one habit's failed read must not cost everyone after it their reminder.
            try {
                if (habit.completedToday) {
                    // eslint-disable-next-line no-continue
                    continue;
                }
                if (isLeftToDailyRun(habit.userId)) {
                    leftUsers.add(habit.userId);
                    // eslint-disable-next-line no-continue
                    continue;
                }
                if (habit.notifyReminders === false) {
                    counters.remindersMutedByHabit += 1;
                    // eslint-disable-next-line no-continue
                    continue;
                }
                // A locked solo-grace habit would refuse the check-in (#3070): same skip as the daily run.
                // eslint-disable-next-line no-await-in-loop
                if (await isSoloGraceCheckinRefused({
                    userId: habit.userId,
                    row: habit,
                    currentStreak: Number(habit.currentStreak) || 0,
                    hasActivePact: !!habit.activePactId,
                    now,
                })) {
                    counters.remindersSoloGraceLocked += 1;
                    // eslint-disable-next-line no-continue
                    continue;
                }
                if (!shouldNudgeToday(habit, localToday)) {
                    counters.remindersNotDue += 1;
                    // eslint-disable-next-line no-continue
                    continue;
                }
                const decision = lifecycle.decisions[pairKey(habit.userId, habit.habitGoalId)];
                if (decision && !decision.allowsDailyNudge) {
                    counters.nudgesTapered += 1;
                    // eslint-disable-next-line no-continue
                    continue;
                }
                const cadence = getCadence(habit);
                const warnableFrom = getWarnableFrom(
                    cadence,
                    habit.cadenceEffectiveFrom,
                    habit.currentStreakStartDate,
                    habit.lastResumedOn,
                );
                // eslint-disable-next-line no-await-in-loop
                const hasSpentFreeze = await settleBeforeNudge(habit.userId);
                const freezes = hasSpentFreeze
                    // eslint-disable-next-line no-await-in-loop
                    ? await Store.streaks.getByUserAndHabit(habit.userId, habit.habitGoalId) || habit
                    : habit;
                // The same candidate the daily run's reminder pass records — see habitsDigest.ts.
                nudges.add(habit.userId, {
                    habitGoalId: habit.habitGoalId,
                    pactId: habit.activePactId || undefined,
                    habitName: habit.goalName,
                    isSavingsGoal: habit.goalType === HabitGoalTypes.SAVINGS_GOAL,
                    currencyCode: habit.currencyCode || undefined,
                    allowsStreakAlerts: habit.notifyStreakAlerts,
                    // A broken streak reads 0 and gets the plain reminder.
                    // eslint-disable-next-line no-await-in-loop
                    ...await loadNudgeStreak({
                        streak: {
                            userId: habit.userId,
                            habitGoalId: habit.habitGoalId,
                            currentStreak: Number(habit.currentStreak),
                            isActive: !!habit.streakIsActive,
                            lastCompletedDate: habit.lastCompletedDate,
                            currentStreakStartDate: habit.currentStreakStartDate,
                            gracePeriodDays: Number(freezes.gracePeriodDays),
                            graceDaysUsed: Number(freezes.graceDaysUsed),
                            shieldRefilledAt: habit.shieldRefilledAt,
                        },
                        cadence,
                        effectiveFrom: habit.cadenceEffectiveFrom,
                        warnableFrom,
                        today: localToday,
                        completionsEarlierThisWeek: Number(habit.completionsEarlierThisWeek) || 0,
                        isPlus,
                    }),
                });
            } catch (err: any) {
                allCounters.errors += 1;
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Hourly morning pass: failed to evaluate habit reminder'],
                    traceArgs: { 'user.id': habit.userId, habitGoalId: habit.habitGoalId },
                });
            }
        }
        counters.leftToDailyRun += leftUsers.size;

        const rows = nudges.drain();

        const names = createNameResolvers();
        /** The other active member's name, for the "Day 1" and "Day 2" copy. */
        const getPartnerName = async (pactId: string | undefined, userId: string): Promise<string | undefined> => {
            const members: any[] = pactId ? await Store.pactMembers.getByPactId(pactId).catch(() => []) : [];
            const partners = members.filter((member) => member.status === 'active' && member.userId !== userId);
            // Not someone who deactivated their account, as in the daily run (#3845).
            const deactivated = await Store.users.getDeactivatedIds(partners.map((member) => member.userId)).catch(() => new Set<string>());
            const partner = partners.find((member) => !deactivated.has(member.userId));
            return partner ? names.getUserDisplayName(partner.userId) : undefined;
        };

        if (isEmailOnly) {
            // eslint-disable-next-line no-restricted-syntax
            for (const row of rows) {
                // The same switch the daily run asks before it sends this e-mail.
                if (preferences[row.userId]?.settingsPushHabitReminders === false) {
                    // eslint-disable-next-line no-continue
                    continue;
                }
                // Claims the once-ever message, so neither the next hour nor the daily run sends a second one.
                // eslint-disable-next-line no-await-in-loop
                await decideNudgeRetention(
                    row,
                    retention,
                    usersWithDevice,
                    // eslint-disable-next-line no-await-in-loop
                    await getPartnerName(row.payload.pactId, row.userId),
                    // No request here to take an origin from; without one the brand decides the links.
                    { brandVariation: brand, whiteLabelOrigin: '' },
                    retentionCounters,
                    { push: localToday, email: localToday },
                );
            }
            allCounters.dayTwoEmailed += retentionCounters.dayTwo.emailed;
            allCounters.errors += retentionCounters.dayTwo.errors;
            // eslint-disable-next-line no-continue
            continue;
        }

        // eslint-disable-next-line no-await-in-loop
        await markPauseOffers(rows, localToday).catch(() => 0);

        // Learned reminder times (#3155 Phase 1a) for this hour's cohort. Flag off or a failed read
        // gives {}, which leaves every user on the default morning time.
        // eslint-disable-next-line no-await-in-loop
        const learnedTimes = await loadLearnedReminderTimes(
            rows.map((row) => row.userId),
            preferences,
            now,
            counters.learnedReminderTime,
            brand,
        );

        // One locale read per user, not one per queued row: the morning and last-chance rows
        // for the same user would otherwise each read it.
        const localeByUser = new Map<string, Promise<string>>();
        const getLocale = (userId: string): Promise<string> => {
            if (!localeByUser.has(userId)) {
                localeByUser.set(userId, Store.users.findUser({ id: userId }, ['settingsLocale'])
                    .then((found: any[]) => found?.[0]?.settingsLocale || 'en-us')
                    .catch(() => 'en-us'));
            }
            return localeByUser.get(userId) as Promise<string>;
        };

        const queue = async (
            userId: string,
            type: PushNotifications.Types,
            dedupeKey: string,
            payload: Record<string, any>,
            scheduledFor: Date,
        ): Promise<EnqueueOutcome> => {
            const locale = await getLocale(userId);
            const outcome = await enqueueNotification({
                brandVariation: brand,
                toUserId: userId,
                type,
                dedupeKey,
                payload: { ...payload, locale },
                scheduledFor,
            });
            if (outcome === 'duplicate') {
                counters.deduped += 1;
            } else if (outcome === 'failed') {
                allCounters.errors += 1;
            }
            return outcome;
        };

        // eslint-disable-next-line no-restricted-syntax
        for (const row of rows) {
            const userPreferences = preferences[row.userId] || {};
            if (userPreferences.settingsPushHabitReminders === false) {
                counters.remindersMutedByPreference += 1;
                // eslint-disable-next-line no-continue
                continue;
            }

            const schedule = resolveReminderSchedule(
                withLearnedReminderTimes(userPreferences, learnedTimes[row.userId]),
                now,
                { jitterSeed: row.userId },
            );
            countLearnedReminderTimeUse(schedule, learnedTimes[row.userId], counters.learnedReminderTime);

            let variant: RetentionMessageVariant | undefined;
            let partnerName: string | undefined;
            if (usersWithDevice && newUsersHere.has(row.userId)) {
                // eslint-disable-next-line no-await-in-loop
                partnerName = await getPartnerName(row.payload.pactId, row.userId);
                // Claims the once-ever message, so the 05:00 read and the daily run send no second one.
                // eslint-disable-next-line no-await-in-loop
                const decision = await decideNudgeRetention(
                    row,
                    retention,
                    usersWithDevice,
                    partnerName,
                    // Never used: everyone here has a device, and only a user without one gets an e-mail.
                    { brandVariation: brand, whiteLabelOrigin: '' },
                    retentionCounters,
                    { push: schedule.morningLocalDate, email: localToday },
                );
                if (decision.action === 'push') {
                    variant = decision.variant;
                }
            }

            // Stamped with the user's local date, never the UTC one. The daily run uses the same
            // key with the flag on, which is what keeps the two from both queuing a morning row.
            // eslint-disable-next-line no-await-in-loop
            const morning = await queue(
                row.userId,
                // The variant copy exists on this type only, as in the daily run.
                variant ? PushNotifications.Types.dailyHabitReminder : row.type,
                checkinNudgeDedupeKey(schedule.morningLocalDate),
                {
                    ...row.payload,
                    checkinDate: schedule.morningLocalDate,
                    ...(variant ? { messageVariant: variant, partnerName } : {}),
                },
                schedule.morningAt,
            );
            if (morning === 'queued') {
                counters.morningQueued += 1;
                if (variant === 'day-two') {
                    counters.dayTwoQueued += 1;
                } else if (variant === 'first-checkin') {
                    counters.firstCheckinQueued += 1;
                }
            }

            if (!areLastChanceRemindersEnabled()) {
                // eslint-disable-next-line no-continue
                continue;
            }
            if (!row.hasStreakAtStakeToday) {
                counters.lastChanceSkippedNoStreak += 1;
                // eslint-disable-next-line no-continue
                continue;
            }
            if (userPreferences.settingsPushStreakAlerts === false) {
                counters.lastChanceMutedByPreference += 1;
                // eslint-disable-next-line no-continue
                continue;
            }
            if (!schedule.lastChanceAt || !schedule.lastChanceLocalDate) {
                counters.lastChanceNotScheduled += 1;
                // eslint-disable-next-line no-continue
                continue;
            }
            // eslint-disable-next-line no-await-in-loop
            const lastChance = await queue(
                row.userId,
                PushNotifications.Types.eveningCheckIn,
                lastChanceNudgeDedupeKey(schedule.lastChanceLocalDate),
                { ...row.payload, checkinDate: schedule.lastChanceLocalDate },
                schedule.lastChanceAt,
            );
            if (lastChance === 'queued') {
                counters.lastChanceQueued += 1;
            }
        }
        allCounters.errors += retentionCounters.firstCheckin.errors + retentionCounters.dayTwo.errors;
    }

    return allCounters;
};

/**
 * One hourly tick: takes the session advisory lock on a dedicated client so only one pod runs the
 * pass, and always releases it on that same client.
 */
export const runHourlyMorningTick = async (now: Date = new Date()): Promise<IHourlyMorningPassCounters> => {
    const counters = emptyHourlyMorningPassCounters();
    if (!isHourlyMorningPassEnabled()) {
        return counters;
    }

    // `connect()` is inside the try: the tick runs from a timer with nothing awaiting it, so a
    // rejection here (pool exhausted, DB restarting) would be unhandled, and the process-level
    // handler exits on those — every pod at once, since they all tick at the same minute.
    let client: PoolClient | undefined;
    let locked = false;
    // Set when the lock may still be held on this session: the client is then destroyed rather
    // than returned to the pool, because a session advisory lock lives as long as the connection.
    let releaseError: Error | undefined;
    try {
        client = await Store.db.write.connect();
        const result = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [HOURLY_MORNING_PASS_LOCK_KEY]);
        locked = !!result.rows[0]?.locked;
        if (!locked) {
            return counters;
        }
        await runHourlyMorningPass({ now, counters });
        logSpan({
            level: 'info',
            messageOrigin: 'API_SERVER',
            messages: ['Hourly morning pass complete'],
            traceArgs: {
                ...Object.fromEntries(Object.entries(counters).map(([key, value]) => [`hourlyMorningPass.${key}`, value])),
                source: 'users-service',
            },
        });
        return counters;
    } catch (err: any) {
        counters.errors += 1;
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: [err?.message, 'Hourly morning pass failed'],
        });
        return counters;
    } finally {
        if (locked) {
            await (client as PoolClient).query('SELECT pg_advisory_unlock($1)', [HOURLY_MORNING_PASS_LOCK_KEY]).catch((err: any) => {
                releaseError = err instanceof Error ? err : new Error(String(err?.message || err));
            });
        }
        if (client) {
            client.release(releaseError);
        }
    }
};

/**
 * Starts the hourly tick. Called once from index.ts; returns a stop function for shutdown.
 * Aligned to a few minutes past the top of each UTC hour, so the pass runs early in the local
 * 04:xx window of whole-hour zones and every zone is still seen exactly once a day.
 */
export const startHourlyMorningPass = (): (() => void) => {
    if (!isHourlyMorningPassEnabled()) {
        logSpan({
            level: 'info',
            messageOrigin: 'API_SERVER',
            messages: ['Hourly morning pass disabled (HABIT_HOURLY_MORNING_PASS_ENABLED != true)'],
            traceArgs: { source: 'users-service' },
        });
        return () => undefined;
    }

    const OFFSET_PAST_HOUR_MS = 5 * 60 * 1000;
    const nowMs = Date.now();
    const untilNext = (TICK_INTERVAL_MS - ((nowMs - OFFSET_PAST_HOUR_MS) % TICK_INTERVAL_MS)) % TICK_INTERVAL_MS;
    let interval: NodeJS.Timeout | undefined;
    // The tick catches its own failures; the `.catch` is the backstop that keeps a timer
    // callback from ever producing an unhandled rejection.
    const tick = () => {
        runHourlyMorningTick().catch(() => undefined);
    };
    const first = setTimeout(() => {
        tick();
        interval = setInterval(tick, TICK_INTERVAL_MS);
        interval.unref();
    }, untilNext);
    first.unref();

    return () => {
        clearTimeout(first);
        if (interval) clearInterval(interval);
    };
};
