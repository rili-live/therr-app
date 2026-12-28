import { RequestHandler } from 'express';
import { validate as isUuid } from 'uuid';
import { parseHeaders } from 'therr-js-utilities/http';
import Store from '../store';
import {
    IUserHabitDetail,
    IUserHabitNotificationPreferences,
    USER_HABIT_NOTIFICATION_PREFERENCE_KEYS,
} from '../store/UserHabitsStore';
import handleHttpError from '../utilities/handleHttpError';
import translate from '../utilities/translator';
import { checkHabitCapacity, getHabitCapacityStatus } from './helpers/habitCapacity';
import {
    describeSoloGrace,
    getSoloInviteProgress,
    ISoloInviteProgress,
    SOLO_GRACE_DAYS,
    SOLO_GRACE_KEEP_INVITE_COUNT,
    spendSoloGraceIfNeeded,
} from './helpers/soloHabitAccess';
import { describeWeekProgress, getCadence, getWarnableFrom } from '../utilities/habitCadence';
import { attachAmountTotals } from './helpers/savings';
import resolveWeekBounds from './helpers/weekBounds';
import { excuseArchivedDays, queuePauseReminders } from './helpers/habitPause';
import { liveStreakCountForNudge } from './helpers/liveStreakRead';
import { getLocalDate, resolveCheckinTimeZone } from '../utilities/dailyStreak';
import {
    formatLocalDateForLocale,
    getDaysPaused,
    getPauseEligibility,
    getPauseReminderSchedule,
    PAUSE_COOLDOWN_DAYS,
    PAUSE_REMINDER_DAYS,
} from '../utilities/habitPause';

/**
 * Personal ("solo") habits — habits tracked without an accountability partner.
 *
 * Friends with Habits is built on the principle that you do not keep a habit
 * alone; the invite is the app's growth loop. Solo habits keep the requirement
 * and change its shape: rather than one invite acting as a toll on the way in,
 * it takes `HABITS_SOLO_UNLOCK_INVITE_COUNT` distinct people, and the client
 * shows progress toward it. A requirement the user can see coming is something
 * to finish; an invisible one is just a wall.
 *
 * The one exception is the first solo habit, which needs no invite for
 * `SOLO_GRACE_DAYS` and one invite to keep after that (see
 * `helpers/soloHabitAccess.ts` and #3010): the ask comes once there is a streak
 * worth protecting, not before the first check-in.
 *
 * Paid accounts (`hasHabitsPremiumEntitlement`: founder lifetime, premium, super
 * admin) skip the invite requirement entirely. It is a free-tier limit like the
 * habit cap, and telling a customer who paid to lift the limits to "invite 3
 * more" asks them to pay twice.
 *
 * Two things this deliberately does NOT do:
 *
 *   - It does not wait on acceptance. The bar is invites *sent*, so a friend
 *     who never installs the app cannot strand the inviter.
 *   - It does not gate pact habits. Anyone can create a habit with a partner
 *     from the first minute; the threshold only unlocks tracking *alone*.
 *
 * See `getSoloInviteProgress` for what counts and why it fails closed.
 */

/**
 * Attach the habit's pause state in the shape the client renders, so the client never has to
 * re-derive a rule from utilities/habitPause.ts:
 *
 *   - `pause` — set only while paused: when it began, how long it has run, the streak it is
 *     holding, and which of the 7/14/30-day resume reminders are still to come.
 *   - `pauseAvailableOn` — set only while the re-pause cooldown is running.
 *
 * Both are always present, as null when they do not apply, so a client that merges a habit
 * into its cached copy (as the therr-react reducer does) clears them on resume instead of
 * keeping a stale pause. An older server sends neither; treat `undefined` like `null`.
 *
 * `today` is the user's local day (`resolveWeekBounds`). It is required, not defaulted: a UTC
 * stand-in would put "days paused" and the cooldown date a day off for users far from UTC.
 */
const withPauseState = <T extends IUserHabitDetail>(habit: T, today: string) => {
    const result: any = { ...habit, pause: null, pauseAvailableOn: null };

    if (habit.pauseId && habit.pausedOn) {
        const daysPaused = getDaysPaused(habit.pausedOn, today);
        result.pause = {
            id: habit.pauseId,
            pausedOn: habit.pausedOn,
            daysPaused,
            streakAtPause: Number(habit.streakAtPause) || 0,
            upcomingReminderDays: PAUSE_REMINDER_DAYS.filter((day) => day > daysPaused),
        };
        return result;
    }

    const eligibility = getPauseEligibility({
        lastClosedPause: habit.lastResumedOn ? { resumedOn: habit.lastResumedOn } : null,
        today,
    });
    if (!eligibility.canPause && eligibility.reason === 'cooldown') {
        result.pauseAvailableOn = eligibility.availableOn;
    }
    return result;
};

/**
 * Attach "where you stand in your week" to each habit.
 *
 * Derived server-side rather than by the client, because deciding what a cadence asks for is
 * exactly the rule `utilities/habitCadence.ts` exists to own — a second implementation on the
 * client is the failure that module was created to delete. The client renders what it is told.
 *
 * Omitted entirely when the tally is NULL (no resolvable week). A client must read its absence
 * as "unknown", never as zero.
 */
const withWeekProgress = (userHabits: IUserHabitDetail[], today: string) => userHabits.map((habit) => {
    const withPause = withPauseState(habit, today);
    if (habit.completionsEarlierThisWeek === null || habit.completionsEarlierThisWeek === undefined) {
        return withPause;
    }

    const cadence = getCadence(habit);
    return {
        ...withPause,
        weekProgress: describeWeekProgress(
            cadence,
            today,
            Number(habit.completionsEarlierThisWeek) || 0,
            getWarnableFrom(cadence, habit.cadenceEffectiveFrom, habit.currentStreakStartDate, habit.lastResumedOn),
        ),
    };
});

/**
 * The 403 every solo refusal sends. The counts ride along so the client can render how far off
 * the user is without a second round trip — this response is what it draws the "invite N more
 * friends" state from.
 */
const sendSoloLocked = (res: any, locale: string, soloProgress: ISoloInviteProgress) => res.status(403).send({
    error: 'solo-locked',
    message: translate(locale, 'errorMessages.habits.soloLocked', {
        remaining: soloProgress.requiredCount - soloProgress.invitedCount,
        required: soloProgress.requiredCount,
    }),
    invitedCount: soloProgress.invitedCount,
    requiredCount: soloProgress.requiredCount,
});

/**
 * The list's `currentStreak` as it stands today, not as last written (#3285): the stored count
 * is only corrected at the next check-in, so a lapsed user's dashboard showed "12-day streak" for
 * a streak that check-in was about to drop to 1. A broken one reads 0, with `isStreakBroken` and
 * the stored value kept alongside for anything that wants to say "you had 12".
 */
const withLiveStreaks = async <T extends IUserHabitDetail>(rows: T[], today: string): Promise<T[]> => Promise.all(
    rows.map(async (row) => {
        if (!row.streakIsActive || !(Number(row.currentStreak) > 0)) {
            return row;
        }
        const live = await liveStreakCountForNudge(
            {
                userId: row.userId,
                habitGoalId: row.habitGoalId,
                currentStreak: Number(row.currentStreak),
                isActive: row.streakIsActive,
                lastCompletedDate: row.lastCompletedDate,
                currentStreakStartDate: row.currentStreakStartDate,
                gracePeriodDays: Number(row.gracePeriodDays),
                graceDaysUsed: Number(row.graceDaysUsed),
                shieldRefilledAt: row.shieldRefilledAt,
            },
            getCadence(row),
            row.cadenceEffectiveFrom,
            today,
        );
        return live === Number(row.currentStreak)
            ? row
            : {
                ...row, currentStreak: live, storedCurrentStreak: Number(row.currentStreak), isStreakBroken: live === 0,
            };
    }),
);

// READ
const getUserHabits: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);
    const { status, timeZone } = req.query;

    if (status && status !== 'active' && status !== 'archived') {
        return handleHttpError({
            res,
            message: 'status must be one of: active, archived',
            statusCode: 400,
        });
    }

    const weekBounds = await resolveWeekBounds(userId, timeZone);

    return Store.userHabits.getDetailByUser(userId, status, weekBounds)
        .then(attachAmountTotals)
        .then((userHabits) => withLiveStreaks(userHabits, weekBounds.today))
        .then((userHabits) => res.status(200).send({
            userHabits: withWeekProgress(userHabits, weekBounds.today),
        }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_HABITS_ROUTES:ERROR' }));
};

// CREATE
/**
 * Start tracking a habit personally.
 *
 * Accepts either an existing `habitGoalId` (picked from the template list) or
 * an inline `goal` to create and track in one call. The second form exists
 * because the mobile flow reaches this from the pact wizard's "track this on my
 * own" branch, where the user has already composed a custom habit and a
 * two-request dance would leave an orphan goal behind if the second call failed.
 *
 * Gated on the solo unlock (see the note at the top of this file) and then on
 * the free-tier cap. The unlock is checked first: being short of the invite
 * threshold is not a paywall, and offering to sell a habit slot to someone who
 * could have the feature for free by inviting a friend is the wrong answer.
 */
const createUserHabit: RequestHandler = async (req: any, res: any) => {
    const { locale, userId, brandVariation } = parseHeaders(req.headers);
    const { habitGoalId, goal } = req.body;

    if (!habitGoalId && !goal?.name) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.habits.habitGoalRequired'),
            statusCode: 400,
        });
    }

    try {
        const soloProgress = await getSoloInviteProgress(userId);

        // The cap counts *active* tracking rows, so a habit already being tracked
        // actively occupies its slot already and re-starting it consumes nothing.
        // Checking capacity unconditionally would 402 a user at the limit for
        // re-tapping a habit they are already doing — a paywall in front of a
        // no-op. An archived row is a different case: restoring it does take a
        // slot, so it must still be gated.
        //
        // Only meaningful when an existing goal was named. An inline goal is new
        // by construction, so there is nothing to already be tracking.
        const existingTracking = habitGoalId
            ? await Store.userHabits.getByUserAndHabit(userId, habitGoalId)
            : undefined;
        const isAlreadyTrackingActively = existingTracking?.status === 'active';
        // Re-starting the habit the grace was spent on is not a second solo start.
        const isGraceHabit = !!existingTracking && soloProgress.soloGrace?.userHabitId === existingTracking.id;

        if (!soloProgress.canCreateSolo && !isGraceHabit) {
            return sendSoloLocked(res, locale, soloProgress);
        }

        // Checked before anything is written — see the note on `checkHabitCapacity`
        // about why the tracking row must not exist yet when the count is taken.
        // Re-starting an archived habit revives its row without re-stamping
        // `startedAt`, so it is a restore as far as the start window goes.
        if (!isAlreadyTrackingActively) {
            const denial = await checkHabitCapacity({
                userId,
                brandVariation,
                locale,
                countsAsStart: existingTracking?.status !== 'archived',
            });

            if (denial) {
                return res.status(402).send(denial);
            }
        }

        let resolvedGoalId = habitGoalId;

        if (!resolvedGoalId) {
            const createdGoal = await Store.habitGoals.create({
                name: goal.name,
                description: goal.description,
                category: goal.category,
                emoji: goal.emoji,
                goalType: goal.goalType,
                frequencyType: goal.frequencyType,
                frequencyCount: goal.frequencyCount,
                targetDaysOfWeek: goal.targetDaysOfWeek,
                createdByUserId: userId,
                isTemplate: false,
                isPublic: false,
            });
            resolvedGoalId = createdGoal.id;
        } else {
            const existingGoal = await Store.habitGoals.getByIdForUser(resolvedGoalId, userId);

            if (!existingGoal) {
                return handleHttpError({
                    res,
                    message: `Habit goal not found with id ${resolvedGoalId}`,
                    statusCode: 404,
                });
            }
        }

        const userHabit = await Store.userHabits.getOrCreate(userId, resolvedGoalId);

        // Spent after the row exists because the grace marks a row. A start that lost the grace
        // to a concurrent one is refused like any other locked start, and a row this request
        // created is archived rather than left behind as an unpaid-for solo habit. A habit already
        // tracked actively is a no-op start (often a pact habit), so it never spends the grace.
        if (!isGraceHabit && !isAlreadyTrackingActively && !(await spendSoloGraceIfNeeded(soloProgress, userHabit))) {
            if (!existingTracking) {
                await Store.userHabits.setStatus(userHabit.id, userId, 'archived');
            }
            return sendSoloLocked(res, locale, { ...soloProgress, isGraceAvailable: false, canCreateSolo: false });
        }

        // A habit the user had archived and is now starting again comes back
        // through this path rather than through restore, because from their
        // point of view they are adding a habit, not undoing an archive. The
        // capacity check above already covered the slot.
        if (userHabit.status === 'archived' && await Store.userHabits.setStatus(userHabit.id, userId, 'active')) {
            await excuseArchivedDays(userHabit, req.body?.timeZone);
        }

        // The streak ladder is created eagerly so the dashboard has something to
        // render before the first check-in, matching what pact acceptance does.
        await Store.streaks.getOrCreate(userId, resolvedGoalId);

        const weekBounds = await resolveWeekBounds(userId, req.body?.timeZone);
        const [detail] = await Store.userHabits.getDetailByUser(userId, 'active', weekBounds)
            .then((rows) => withWeekProgress(
                rows.filter((row) => row.habitGoalId === resolvedGoalId),
                weekBounds.today,
            ));

        return res.status(201).send(detail || userHabit);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:USER_HABITS_ROUTES:ERROR' });
    }
};

/** The user's zone, resolved the way every habits read resolves it. Fails soft to the fallback. */
const resolveUserTimeZone = async (userId: string, deviceTimezone?: unknown): Promise<string> => {
    const [user] = await Store.users
        .getUserById(userId, ['id', 'settingsTimezone'])
        .catch(() => [] as any[]);
    return resolveCheckinTimeZone(user?.settingsTimezone, deviceTimezone);
};

// UPDATE
/**
 * Archive a tracked habit. This is the free escape hatch for a user at the
 * habit cap, so it must never be lossy: the row stays, and every check-in,
 * streak and journal entry attached to the habit goal survives untouched.
 */
const archiveUserHabit: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);
    const { id } = req.params;

    return Store.userHabits.setStatus(id, userId, 'archived')
        .then(async (updated) => {
            if (updated) {
                // Archiving ends a pause: the habit has left the list, so there is nothing to
                // come back to, and a restored habit should not reappear as paused. The pending
                // resume reminders are dropped at send time because the habit is archived.
                // Best-effort — a pause left open on an archived habit excuses nothing, because
                // archived habits are already outside every streak read.
                const timeZone = await resolveUserTimeZone(userId, req.body?.timeZone);
                await Store.habitPauses.close(userId, updated.habitGoalId, getLocalDate(timeZone)).catch(() => undefined);
                return res.status(200).send(updated);
            }

            // Either the habit belongs to someone else, or it is already
            // archived. Distinguish them so a double-tap is a no-op rather than
            // a confusing 404.
            const existing = await Store.userHabits.getById(id);

            if (!existing || existing.userId !== userId) {
                return handleHttpError({
                    res,
                    message: `Habit not found with id ${id}`,
                    statusCode: 404,
                });
            }

            return res.status(200).send(existing);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_HABITS_ROUTES:ERROR' }));
};

const restoreUserHabit: RequestHandler = async (req: any, res: any) => {
    const { locale, userId, brandVariation } = parseHeaders(req.headers);
    const { id } = req.params;

    const existing = await Store.userHabits.getById(id);

    if (!existing || existing.userId !== userId) {
        return handleHttpError({
            res,
            message: `Habit not found with id ${id}`,
            statusCode: 404,
        });
    }

    if (existing.status === 'active') {
        return res.status(200).send(existing);
    }

    // Restoring occupies a slot, so it is gated on the active cap like starting
    // one. It is not a start — `startedAt` is left alone — so the start window
    // does not apply: a user who has used their starts can still bring an
    // archived habit back into a free slot.
    const denial = await checkHabitCapacity({
        userId, brandVariation, locale, countsAsStart: false,
    });

    if (denial) {
        return res.status(402).send(denial);
    }

    return Store.userHabits.setStatus(id, userId, 'active')
        .then(async (updated) => {
            if (updated) {
                await excuseArchivedDays(existing, req.body?.timeZone);
            }
            return res.status(200).send(updated || existing);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_HABITS_ROUTES:ERROR' }));
};

/** The habit's detail row after a pause or resume, in the same shape the list endpoint returns. */
const readDetail = async (userId: string, habitGoalId: string, deviceTimezone?: unknown) => {
    const weekBounds = await resolveWeekBounds(userId, deviceTimezone);
    const [detail] = await Store.userHabits.getDetailByUser(userId, undefined, weekBounds)
        .then((rows) => withWeekProgress(
            rows.filter((row) => row.habitGoalId === habitGoalId),
            weekBounds.today,
        ));
    return detail;
};

/**
 * Pause a habit — see utilities/habitPause.ts for exactly what that protects and what it does not.
 *
 * From today, the habit asks nothing of the user: its streak holds where it is, it costs no
 * freezes, and it cannot break the overall daily streak. Its reminders stop, and three "ready to
 * come back?" pushes are queued for 7, 14 and 30 days out. The response carries the reminder
 * dates so the client can tell the user exactly when to expect them.
 *
 * Refused (409) for a habit already paused, for one inside the re-pause cooldown, and for an
 * archived one. A lost race against a concurrent pause is answered like a successful one: the
 * habit is paused either way.
 */
const pauseUserHabit: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;

    try {
        const existing = await Store.userHabits.getById(id);

        if (!existing || existing.userId !== userId) {
            return handleHttpError({ res, message: `Habit not found with id ${id}`, statusCode: 404 });
        }

        if (existing.status !== 'active') {
            return res.status(409).send({
                error: 'habit-archived',
                message: translate(locale, 'errorMessages.habits.pauseArchivedHabit'),
            });
        }

        const timeZone = await resolveUserTimeZone(userId, req.body?.timeZone);
        const today = getLocalDate(timeZone);
        const { habitGoalId } = existing;

        const [openPause, lastClosedPause] = await Promise.all([
            Store.habitPauses.getOpen(userId, habitGoalId),
            Store.habitPauses.getLastClosed(userId, habitGoalId),
        ]);
        const eligibility = getPauseEligibility({ openPause, lastClosedPause, today });

        if (!eligibility.canPause && eligibility.reason === 'already-paused') {
            return res.status(409).send({
                error: 'habit-already-paused',
                message: translate(locale, 'errorMessages.habits.pauseAlreadyPaused'),
                habit: await readDetail(userId, habitGoalId, req.body?.timeZone),
            });
        }

        if (!eligibility.canPause && eligibility.reason === 'cooldown') {
            return res.status(409).send({
                error: 'habit-pause-cooldown',
                message: translate(locale, 'errorMessages.habits.pauseCooldown', {
                    date: formatLocalDateForLocale(eligibility.availableOn, locale, today),
                }),
                pauseAvailableOn: eligibility.availableOn,
                pauseCooldownDays: PAUSE_COOLDOWN_DAYS,
            });
        }

        const [streak, goal] = await Promise.all([
            Store.streaks.getByUserAndHabit(userId, habitGoalId),
            Store.habitGoals.getById(habitGoalId),
        ]);

        const pause = await Store.habitPauses.create({
            userId,
            habitGoalId,
            pausedOn: today,
            streakAtPause: Number(streak?.currentStreak) || 0,
        });

        // Only the request that actually opened the pause queues its reminders. A double-tap
        // finds the row the first tap wrote and simply reports it.
        const reminders = pause
            ? await queuePauseReminders({
                pause,
                timeZone,
                locale: locale || 'en-us',
                habitName: goal?.name || '',
            })
            : getPauseReminderSchedule({ pausedOn: today, timeZone, pausedAt: new Date() });

        return res.status(200).send({
            habit: await readDetail(userId, habitGoalId, req.body?.timeZone),
            reminders: reminders.map((reminder) => ({
                dayCount: reminder.dayCount,
                localDate: reminder.localDate,
            })),
            pauseCooldownDays: PAUSE_COOLDOWN_DAYS,
        });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:USER_HABITS_ROUTES:ERROR' });
    }
};

/**
 * Resume a paused habit. From today it is an ordinary habit again — today counts — and the
 * paused days stay excused for good. Resuming on the day the pause began is an undo: the pause
 * covered nothing, so it leaves no trace and starts no cooldown (`resumeResult: 'undone'`).
 *
 * Idempotent: resuming a habit that is not paused is a 200 with `resumeResult: null`.
 */
const resumeUserHabit: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);
    const { id } = req.params;

    try {
        const existing = await Store.userHabits.getById(id);

        if (!existing || existing.userId !== userId) {
            return handleHttpError({ res, message: `Habit not found with id ${id}`, statusCode: 404 });
        }

        const timeZone = await resolveUserTimeZone(userId, req.body?.timeZone);
        const today = getLocalDate(timeZone);
        const result = await Store.habitPauses.close(userId, existing.habitGoalId, today);

        return res.status(200).send({
            habit: await readDetail(userId, existing.habitGoalId, req.body?.timeZone),
            resumeResult: result?.action || null,
            pauseCooldownDays: PAUSE_COOLDOWN_DAYS,
        });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:USER_HABITS_ROUTES:ERROR' });
    }
};

/**
 * Commit to a habit whose invite went unanswered as a personal ("solo") one.
 *
 * The situation this exists for: a user creates a habit with a partner, invites
 * someone, nobody accepts — and meanwhile the daily reminders fire as if it were
 * an ordinary habit they signed up to do alone. The dashboard offers two ways
 * out, this and archive. Archiving mutes the habit and keeps the invite open to
 * auto-revive on acceptance; "continue solo" is the other choice — stop waiting
 * on anyone and keep the habit, alone.
 *
 * So it does two things:
 *
 *   1. Enforces the solo-habit constraint. Tracking a habit alone is gated the
 *      same way every solo habit is (see `getSoloInviteProgress` and the note
 *      atop this file): by the invite threshold, or by spending the first-habit
 *      grace on this habit. A user with neither gets the same 403 `solo-locked`
 *      the create path returns, with progress, so the client can render
 *      "invite N more, or archive" rather than a dead end. Having sent the
 *      unanswered invite already covers SOLO_GRACE_KEEP_INVITE_COUNT, so a habit
 *      continued on the grace never locks.
 *   2. Abandons the outstanding invite(s). This is what makes the two options
 *      genuinely distinct: after this the habit is solo with nothing pending, so
 *      it stops being surfaced as "waiting on a friend" and there is nothing left
 *      to accept. (Archive, by contrast, leaves the pact pending on purpose.)
 *      The pact rows are abandoned, not deleted, so the invites still count
 *      toward the user's solo-unlock progress for their other habits.
 *
 * The tracking row is already `active` in the common case (the habit has been
 * tracked since the pact was created), so no capacity slot is consumed and none
 * is checked. The one exception is a habit the user had archived and is now
 * un-archiving into solo: reviving occupies a slot, so it is gated exactly like
 * restore.
 */
const continueSoloHabit: RequestHandler = async (req: any, res: any) => {
    const {
        locale, userId, brandVariation,
    } = parseHeaders(req.headers);
    const { id } = req.params;

    try {
        const existing = await Store.userHabits.getById(id);

        if (!existing || existing.userId !== userId) {
            return handleHttpError({
                res,
                message: `Habit not found with id ${id}`,
                statusCode: 404,
            });
        }

        // Solo constraint first. Failing closed here is deliberate: wrongly
        // letting someone bypass the invite requirement cannot be undone once the
        // habit is theirs, while wrongly denying is a retryable error on a screen
        // they are already on (mirrors createUserHabit).
        const soloProgress = await getSoloInviteProgress(userId);
        const isGraceHabit = soloProgress.soloGrace?.userHabitId === existing.id;

        if (!soloProgress.canCreateSolo && !isGraceHabit) {
            return sendSoloLocked(res, locale, soloProgress);
        }

        // Reviving an archived habit into solo takes a slot; an already-active one
        // occupies its slot already. `countActiveByUser` counts only active rows,
        // so checking before the flip is naturally safe. Like restore, it is not a
        // start, so the start window does not apply.
        if (existing.status === 'archived') {
            const denial = await checkHabitCapacity({
                userId, brandVariation, locale, countsAsStart: false,
            });

            if (denial) {
                return res.status(402).send(denial);
            }
        }

        // After the capacity check, so a 402 does not spend the grace, and before the revive, so
        // a grace lost to a concurrent start leaves the habit as it was.
        if (!isGraceHabit && !(await spendSoloGraceIfNeeded(soloProgress, existing))) {
            return sendSoloLocked(res, locale, { ...soloProgress, isGraceAvailable: false, canCreateSolo: false });
        }

        if (existing.status === 'archived' && await Store.userHabits.setStatus(existing.id, userId, 'active')) {
            await excuseArchivedDays(existing, req.body?.timeZone);
        }

        // Abandon the outstanding invite(s) — pending pacts this user created for
        // this goal. Abandon rather than delete so the invites keep counting
        // toward solo-unlock progress; deleting the pact_members would silently
        // re-lock the user's other habits.
        const pendingPacts = await Store.pacts.get({
            creatorUserId: userId,
            habitGoalId: existing.habitGoalId,
            status: 'pending',
        });
        await Promise.all(pendingPacts.map((pact: any) => Store.pacts.abandon(pact.id, userId, true)));

        const weekBounds = await resolveWeekBounds(userId, req.body?.timeZone);
        const [detail] = await Store.userHabits.getDetailByUser(userId, 'active', weekBounds)
            .then((rows) => withWeekProgress(
                rows.filter((row) => row.habitGoalId === existing.habitGoalId),
                weekBounds.today,
            ));

        return res.status(200).send(detail || { ...existing, status: 'active' });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:USER_HABITS_ROUTES:ERROR' });
    }
};

/**
 * Update the per-habit notification switches.
 *
 * Why per habit rather than one more account-wide toggle: the two columns on
 * `main.users` are already all-or-nothing across every habit someone tracks, so
 * "keep the morning reminder, stop telling me to nudge my partner" had no answer
 * short of muting the app. See the migration header for the category list and
 * for why `pactNudge` — a person deliberately poking you — is not one of them.
 *
 * The body is a partial: only the keys present are written, so an older client
 * cannot reset a category it does not know about. A body with none of the four
 * keys is a 400 rather than a silent no-op — it almost always means a client
 * spelled a key wrong, and answering 200 would hide that until someone noticed
 * their setting never stuck.
 */
const updateUserHabitNotificationPreferences: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);
    const { id } = req.params;

    const prefs = USER_HABIT_NOTIFICATION_PREFERENCE_KEYS.reduce((acc, key) => {
        if (typeof req.body?.[key] === 'boolean') {
            acc[key] = req.body[key];
        }
        return acc;
    }, {} as Partial<IUserHabitNotificationPreferences>);

    if (!Object.keys(prefs).length) {
        return handleHttpError({
            res,
            message: `Request must include at least one boolean of: ${USER_HABIT_NOTIFICATION_PREFERENCE_KEYS.join(', ')}`,
            statusCode: 400,
        });
    }

    try {
        const existing = await Store.userHabits.getById(id);

        if (!existing || existing.userId !== userId) {
            return handleHttpError({
                res,
                message: `Habit not found with id ${id}`,
                statusCode: 404,
            });
        }

        const updated = await Store.userHabits.updateNotificationPreferences(id, userId, prefs);

        return res.status(200).send(updated || existing);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:USER_HABITS_ROUTES:ERROR' });
    }
};

/**
 * Whether the caller may start habits on their own yet, how close they are to
 * earning it, and where they stand against the free-tier cap.
 *
 * The client needs all of this before it can decide what to render: not just
 * whether to show the "track on my own" affordance, but — when it is still
 * locked — the progress toward unlocking it, which is the thing that turns the
 * invite requirement into a reason to invite. Asking for it as three separate
 * derivations from other endpoints is how the mobile and server answers drift
 * apart.
 */
const getSoloEligibility: RequestHandler = async (req: any, res: any) => {
    const { locale, userId, brandVariation } = parseHeaders(req.headers);

    try {
        const [soloProgress, capacity] = await Promise.all([
            getSoloInviteProgress(userId),
            getHabitCapacityStatus({ userId, brandVariation, locale }),
        ]);

        // The limits are reported whenever they apply, not only once they have
        // been hit: the client renders "2 of 3 free habits" from them, and a
        // client that had to hardcode the numbers would drift from the server
        // the first time an env override changed them. Null means no cap
        // applies to this account (another brand, or an entitled one).
        const isCapped = !capacity.isExempt;

        return res.status(200).send({
            canCreateSolo: soloProgress.canCreateSolo,
            invitedCount: soloProgress.invitedCount,
            soloUnlockInviteCount: soloProgress.requiredCount,
            // The first-habit grace. `canCreateSolo` already includes it; these say *why*, so the
            // client can offer "start your first habit" rather than "you've unlocked solo", and
            // count down the grace on the habit it was spent on.
            isSoloGraceAvailable: soloProgress.isGraceAvailable,
            // A paid account is exempt from the invite requirement entirely, like the habit cap.
            isSoloUnlockedByEntitlement: soloProgress.isUnlockedByEntitlement,
            soloGrace: soloProgress.soloGrace,
            soloGraceDays: SOLO_GRACE_DAYS,
            soloGraceKeepInviteCount: SOLO_GRACE_KEEP_INVITE_COUNT,
            activeHabitCount: capacity.activeHabitCount,
            isAtHabitLimit: !!capacity.denial,
            habitLimitReason: capacity.denial?.error ?? null,
            habitLimit: isCapped ? capacity.limit : null,
            habitStartLimit: isCapped ? capacity.startLimit : null,
            habitStartWindowDays: isCapped ? capacity.startWindowDays : null,
            recentHabitStartCount: capacity.recentStartCount,
        });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:USER_HABITS_ROUTES:ERROR' });
    }
};

/**
 * The user finished the share sheet for their invite link from this solo-grace habit (#3267).
 *
 * Sharing `/invite/<username>` creates no pact_members row, so before this it never counted toward
 * keeping the grace habit and a user who did exactly what the app asked was still locked. A
 * completed share now counts as one invite for the grace only — not toward the 3-invite solo
 * unlock, which measures distinct people invited. Interim until a link seat (#3009) exists.
 *
 * Idempotent: the first share is stamped and later ones change nothing. 404 for a row that is not
 * the caller's grace habit.
 */
const markSoloGraceInviteShared: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);
    const { id } = req.params;

    // Postgres rejects a malformed uuid with an error, which would surface as a 500; it is simply
    // not one of the caller's habits.
    if (!isUuid(String(id))) {
        return handleHttpError({ res, message: `Solo grace habit not found with id ${id}`, statusCode: 404 });
    }

    try {
        const row = await Store.userHabits.markSoloGraceInviteShared(id, userId);

        if (!row) {
            return handleHttpError({ res, message: `Solo grace habit not found with id ${id}`, statusCode: 404 });
        }

        const invitedCount = await Store.pactMembers.countDistinctInvitedByCreator(userId);

        return res.status(200).send({
            soloGrace: describeSoloGrace(row, invitedCount),
        });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:USER_HABITS_ROUTES:ERROR' });
    }
};

export {
    markSoloGraceInviteShared,
    getUserHabits,
    getSoloEligibility,
    createUserHabit,
    archiveUserHabit,
    restoreUserHabit,
    continueSoloHabit,
    pauseUserHabit,
    resumeUserHabit,
    updateUserHabitNotificationPreferences,
};
