import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';
import {
    HABIT_CHECKINS_TABLE_NAME,
    HABIT_GOALS_TABLE_NAME,
    HABIT_PAUSES_TABLE_NAME,
    PACTS_TABLE_NAME,
    PACT_MEMBERS_TABLE_NAME,
    STREAKS_TABLE_NAME,
    USER_HABITS_TABLE_NAME,
    USERS_TABLE_NAME,
} from './tableNames';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

/**
 * The registry of "habits this user is tracking" — see
 * `20260815000001_habits.user_habits.js` for why it exists.
 *
 * Not brand-scoped, and deliberately so: `habits.*` is a niche schema owned
 * entirely by Friends with Habits, so — like `habits.streaks` next door — there
 * is no cross-brand read for a `brandVariation` predicate to protect. The
 * brand-scoping rule applies to `main.*` tables that several apps share.
 */
export type UserHabitStatus = 'active' | 'archived';

/** One row of `getCheckinDaySamples`. */
export interface ICheckinDaySampleRow {
    userId: string;
    /** YYYY-MM-DD. */
    localDate: string;
    firstCompletedAt: Date;
    lastCompletedAt: Date;
}

/** Narrows `getActiveForReminders` to users whose saved zone is at `localHour` on its `today`. */
export interface IReminderLocalHourWindow {
    at: Date;
    localHour: number;
}

/**
 * The per-habit notification switches — see
 * `20260919000001_habits.user_habits.notificationPrefs.js` for why they live on
 * the tracking row and why the set is this coarse.
 *
 * All four default to `true` in the schema and are NOT NULL, so unlike the
 * account-wide `settingsPush*` columns there is no "absent means opted in" rule
 * to get wrong. They only ever *narrow*: an account-level mute still wins.
 */
export interface IUserHabitNotificationPreferences {
    notifyReminders: boolean;
    notifyStreakAlerts: boolean;
    notifyPartnerActivity: boolean;
    notifyPactUpdates: boolean;
}

export const USER_HABIT_NOTIFICATION_PREFERENCE_KEYS: (keyof IUserHabitNotificationPreferences)[] = [
    'notifyReminders',
    'notifyStreakAlerts',
    'notifyPartnerActivity',
    'notifyPactUpdates',
];

/**
 * What a caller that could not read the row should assume.
 *
 * Every gate in the digest and the check-in handler falls back to this on a
 * failed lookup. Defaulting to "on" means a database hiccup degrades to today's
 * behaviour (the notification is sent) rather than to silence, which is the
 * failure users cannot see and would not report.
 */
export const DEFAULT_USER_HABIT_NOTIFICATION_PREFERENCES: IUserHabitNotificationPreferences = {
    notifyReminders: true,
    notifyStreakAlerts: true,
    notifyPartnerActivity: true,
    notifyPactUpdates: true,
};

export interface IUserHabitRow extends IUserHabitNotificationPreferences {
    id: string;
    userId: string;
    habitGoalId: string;
    status: UserHabitStatus;
    startedAt: Date;
    archivedAt: Date | null;
    /** Set on the one row tracked under the first-habit solo grace. See `getSoloGraceRow`. */
    soloGraceStartedAt?: Date | null;
    /** The user shared their invite link from the share sheet; counts as one invite for the grace (#3267). */
    soloGraceInviteSharedAt?: Date | null;
    createdAt: Date;
    updatedAt: Date;
}

/**
 * A tracked habit joined to the goal it points at, plus the two facts the
 * dashboard needs and cannot cheaply derive client-side: whether a pact is
 * currently backing it, and where the streak stands.
 *
 * `isSolo` is computed here rather than stored — see the migration header. It
 * is `true` exactly when no *active* pact covers this (userId, habitGoalId),
 * which means a habit whose pact was abandoned quietly becomes personal instead
 * of disappearing from the dashboard.
 */
export interface IUserHabitDetail extends IUserHabitRow {
    goalName: string;
    goalEmoji: string | null;
    goalCategory: string | null;
    goalType: string;
    frequencyType: string;
    frequencyCount: number | null;
    targetDaysOfWeek: number[] | null;
    cadenceEffectiveFrom: string | null;
    /**
     * Completed days for this habit earlier in the user's current week, excluding today.
     * NULL when the caller did not supply week bounds — see `getDetailByUser`.
     */
    completionsEarlierThisWeek: number | null;
    isSolo: boolean;
    activePactCount: number;
    currentStreak: number;
    longestStreak: number;
    /** The streak row's own fields, for the live-streak check. */
    streakIsActive?: boolean;
    lastCompletedDate?: string | null;
    currentStreakStartDate?: string | null;
    gracePeriodDays?: number;
    graceDaysUsed?: number;
    shieldRefilledAt?: Date | string | null;
    /** Set by the read handler: the stored count when it differs from the live one. */
    storedCurrentStreak?: number;
    isStreakBroken?: boolean;
    /**
     * A pact this user created for this habit that is still `pending` — i.e. no
     * invitee has accepted yet. Null once a partner joins (the pact activates) or
     * when the habit was started solo in the first place.
     *
     * This is what lets a client tell "waiting on a friend" apart from a genuine
     * solo habit: both read `isSolo = true` (no *active* pact backs them), but
     * only the former has an outstanding invite. It is the signal behind the
     * "continue solo or archive?" prompt — a habit whose reminders are firing
     * while the user waits on someone who may never accept.
     */
    pendingPactId: string | null;
    /**
     * The goal's savings target, as text straight from Postgres `numeric`. Null on
     * every habit that is not a `savings_goal`, and on an open-ended one.
     *
     * Left as a string at this layer on purpose — see the cast in the query. The
     * handler parses it alongside the totals so a client never sees the driver's
     * representation.
     */
    targetAmount: string | null;
    currencyCode: string | null;
    savingsTargetScope: string | null;
    /** The unit of a measured (non-savings) habit, or null when it is not measured. */
    amountUnit: string | null;
    /**
     * The amount recorded this week, today included, as `numeric` text. NULL when the
     * caller did not supply week bounds; the handler turns it into `weekAmount` on
     * measured habits only.
     */
    amountThisWeek: string | null;
    /**
     * The open pause on this habit, or null when it is not paused. `pausedOn` is the user's local
     * day it began; `streakAtPause` is the streak it is holding. See utilities/habitPause.ts.
     */
    pauseId: string | null;
    pausedOn: string | null;
    streakAtPause: number | null;
    /** The day this habit's most recent finished pause ended — what the re-pause cooldown reads. */
    lastResumedOn: string | null;
}

/**
 * One row of the daily-reminder universe: everything the digest needs to decide
 * whether to nudge this (user, habit) today, gathered in a single query.
 *
 * Deliberately flatter than `IUserHabitDetail` — the digest does not want the
 * dashboard's shape, it wants the cadence, the streak and whether today is
 * already done, for every active habit in the system at once.
 */
export interface IUserHabitReminderRow extends IUserHabitNotificationPreferences {
    /** The tracking row's id, with the two grace columns: enough to judge the solo-grace lock (#3070). */
    id: string;
    soloGraceStartedAt: Date | null;
    soloGraceInviteSharedAt: Date | null;
    userId: string;
    habitGoalId: string;
    goalName: string;
    /** `savings_goal` is what makes the reminder offer an amount field. */
    goalType: string;
    /** Null on every non-savings habit, and on a savings one with no currency set. */
    currencyCode: string | null;
    frequencyType: string;
    frequencyCount: number | null;
    targetDaysOfWeek: number[] | null;
    cadenceEffectiveFrom: string | null;
    currentStreak: number;
    streakIsActive: boolean;
    gracePeriodDays: number;
    graceDaysUsed: number;
    shieldRefilledAt?: Date | string | null;
    lastCompletedDate: string | null;
    currentStreakStartDate?: string | null;
    completedToday: boolean;
    /** Completed check-ins for this habit earlier in the current week, excluding today. */
    completionsEarlierThisWeek: number;
    /** The day this habit's most recent finished pause ended. A week with a paused day is not judged. */
    lastResumedOn?: string | null;
    activePactId: string | null;
}

/**
 * One active habit's cadence, for deciding whether a given local day was required of the user.
 * See `getActiveCadencesByUser`.
 */
export interface IUserHabitCadence {
    habitGoalId: string;
    startedAt: Date;
    frequencyType: string;
    frequencyCount: number | null;
    targetDaysOfWeek: number[] | null;
    cadenceEffectiveFrom: string | null;
    /** First check-in of the current streak; null before the first check-in and while no streak is running. */
    currentStreakStartDate?: string | null;
    /**
     * Every pause on this habit, as `{ from, until }` local days (`until` exclusive, null while
     * open). A paused day is not required by the habit. Absent on rows from a stub or an older
     * caller, which reads as "never paused".
     */
    pausedRanges?: { from: string; until: string | null }[];
}

/**
 * The per-habit notification switches as they apply *right now*: a paused habit reads as muted
 * for everything but pact updates. Pausing is the user saying "stop asking me about this", so the
 * reminders, the streak alarms and the "your partner just checked in — your turn" nudges stop with
 * it. Pact updates stay on: they are facts about a shared commitment (it ended, it is expiring)
 * that a pause does not make any less true.
 *
 * The 7/14/30-day resume reminders are a different type and are not gated by these switches.
 */
// Both fragments read the tracking row as `uh`, the alias every query in this store uses for it.
const OPEN_PAUSE_EXISTS = `EXISTS (
                    SELECT 1 FROM ${HABIT_PAUSES_TABLE_NAME} hp
                    WHERE hp."userId" = uh."userId"
                        AND hp."habitGoalId" = uh."habitGoalId"
                        AND hp."resumedOn" IS NULL
                )`;

const EFFECTIVE_PREFERENCE_COLUMNS = `
                (uh."notifyReminders" AND NOT ${OPEN_PAUSE_EXISTS}) AS "notifyReminders",
                (uh."notifyStreakAlerts" AND NOT ${OPEN_PAUSE_EXISTS}) AS "notifyStreakAlerts",
                (uh."notifyPartnerActivity" AND NOT ${OPEN_PAUSE_EXISTS}) AS "notifyPartnerActivity",
                uh."notifyPactUpdates" AS "notifyPactUpdates"`;

export default class UserHabitsStore {
    db: IConnection;

    constructor(dbConnection: IConnection) {
        this.db = dbConnection;
    }

    get(conditions: any, limit?: number) {
        let queryString = knexBuilder
            .from(USER_HABITS_TABLE_NAME)
            .where(conditions);

        if (limit) {
            queryString = queryString.limit(limit);
        }

        return this.db.read.query(queryString.toString())
            .then((response) => response.rows as IUserHabitRow[]);
    }

    getById(id: string): Promise<IUserHabitRow | undefined> {
        return this.get({ id }, 1).then((rows) => rows[0]);
    }

    getByUserAndHabit(userId: string, habitGoalId: string): Promise<IUserHabitRow | undefined> {
        return this.get({ userId, habitGoalId }, 1).then((rows) => rows[0]);
    }

    /** When each of these (user, habit goal) pairs was started, keyed `${userId}:${habitGoalId}`. Untracked pairs are absent. */
    getStartedAtForPairs(pairs: { userId: string; habitGoalId: string }[]): Promise<Record<string, Date | string>> {
        if (!pairs.length) {
            return Promise.resolve({});
        }
        const values = pairs.map(() => '(?::uuid, ?::uuid)').join(', ');
        const bindings = pairs.flatMap((pair) => [pair.userId, pair.habitGoalId]);
        const queryString = knexBuilder.raw(
            `SELECT "userId", "habitGoalId", "startedAt" FROM ${USER_HABITS_TABLE_NAME}
             WHERE ("userId", "habitGoalId") IN (${values})`,
            bindings,
        ).toString();

        return this.db.read.query(queryString).then((response) => Object.fromEntries(response.rows
            .filter((row: any) => row.startedAt)
            .map((row: any) => [`${row.userId}:${row.habitGoalId}`, row.startedAt])));
    }

    /**
     * The row this user is tracking under the first-habit solo grace, if they have used it — in
     * any status, because archiving the habit must not hand the grace back. At most one exists
     * (partial unique index, migration 20261008000001).
     */
    getSoloGraceRow(userId: string): Promise<IUserHabitRow | undefined> {
        const queryString = knexBuilder
            .from(USER_HABITS_TABLE_NAME)
            .where({ userId })
            .whereNotNull('soloGraceStartedAt')
            .limit(1)
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows[0]);
    }

    /**
     * Mark a tracking row as the user's solo-grace habit. Conditional on the row not already being
     * marked; the partial unique index refuses a second marked row for the same user, which is
     * reported as `false` rather than thrown so the caller can treat a lost race like any other
     * "already used".
     */
    claimSoloGrace(id: string, userId: string): Promise<boolean> {
        const queryString = knexBuilder
            .where({ id, userId })
            .whereNull('soloGraceStartedAt')
            .update({ soloGraceStartedAt: knexBuilder.fn.now() })
            .into(USER_HABITS_TABLE_NAME)
            .returning('id')
            .toString();

        return this.db.write.query(queryString)
            .then((response) => response.rows.length > 0)
            .catch((err: any) => {
                if (err?.code === '23505') {
                    return false;
                }
                throw err;
            });
    }

    /**
     * Record that the user shared their invite link for this grace habit (#3267). Only the first
     * share is stamped; a repeat is a no-op. Returns the row (with the stamp) when it is the user's
     * grace row, else undefined, so the caller can 404 a habit that is not theirs or not the grace.
     */
    markSoloGraceInviteShared(id: string, userId: string): Promise<IUserHabitRow | undefined> {
        const queryString = knexBuilder
            .into(USER_HABITS_TABLE_NAME)
            .where({ id, userId })
            .whereNotNull('soloGraceStartedAt')
            .update({
                soloGraceInviteSharedAt: knexBuilder.raw('COALESCE("soloGraceInviteSharedAt", now())'),
                updatedAt: knexBuilder.fn.now(),
            })
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /**
     * The number that the free-tier cap is measured against.
     *
     * Counts only `active` rows, which is what makes archiving a real escape
     * hatch rather than a cosmetic one: a user at the limit can archive a habit
     * they have stopped doing and immediately start another, without paying and
     * without losing the archived habit's check-ins or streak history.
     */
    countActiveByUser(userId: string): Promise<number> {
        const queryString = knexBuilder
            .from(USER_HABITS_TABLE_NAME)
            .where({ userId, status: 'active' })
            .count('id as count')
            .toString();

        return this.db.read.query(queryString)
            .then((response) => parseInt(response.rows[0]?.count ?? '0', 10));
    }

    /**
     * Habits the user started on or after `since`, in any status.
     *
     * The second number the free-tier cap reads. `countActiveByUser` alone lets
     * a user archive one habit and start another forever; this bounds how many
     * *new* habits a rolling window allows. Archived rows count on purpose — a
     * habit started and shelved this month was still a start. A restore does
     * not re-stamp `startedAt` (see `setStatus`), so archiving and restoring the
     * same habit is charged nothing here: it gains the user nothing either, and
     * the active cap already bounds it.
     */
    countStartedSinceByUser(userId: string, since: Date): Promise<number> {
        const queryString = knexBuilder
            .from(USER_HABITS_TABLE_NAME)
            .where({ userId })
            .andWhere('startedAt', '>=', since.toISOString())
            .count('id as count')
            .toString();

        return this.db.read.query(queryString)
            .then((response) => parseInt(response.rows[0]?.count ?? '0', 10));
    }

    /**
     * Just enough of each active habit to decide, for any given local day, whether that day was
     * *required* of the user — the input the app-level daily streak needs to tell a rest day
     * from a missed one.
     *
     * Deliberately lean and deliberately keyed on `habits.user_habits` rather than on
     * `habits.streaks`, which the freeze pool is read from. A streak row is only created on the
     * first check-in, so a habit the user started but has not yet logged has no streak row — and
     * that habit is exactly the one whose cadence can make today required. Reading the tracking
     * registry instead is what keeps a brand-new habit from being invisible to the walk.
     *
     * `startedAt` comes back so the caller can leave days before the habit existed alone: a habit
     * started on Thursday cannot have required Monday.
     */
    getActiveCadencesByUser(userId: string): Promise<IUserHabitCadence[]> {
        return this.getActiveCadencesForUsers([userId]);
    }

    /**
     * `getActiveCadencesByUser` for many users in one read, each row carrying its `userId`. The
     * habits digest uses it to tell a lapse from a rest day (`utilities/retentionLadder.ts`).
     */
    getActiveCadencesForUsers(userIds: string[]): Promise<(IUserHabitCadence & { userId: string })[]> {
        if (!userIds.length) {
            return Promise.resolve([]);
        }
        const queryString = knexBuilder.raw(
            `SELECT uh."userId" AS "userId",
                uh."habitGoalId" AS "habitGoalId",
                uh."startedAt" AS "startedAt",
                g."frequencyType" AS "frequencyType",
                g."frequencyCount" AS "frequencyCount",
                g."targetDaysOfWeek" AS "targetDaysOfWeek",
                g."cadenceEffectiveFrom"::text AS "cadenceEffectiveFrom",
                s."currentStreakStartDate"::text AS "currentStreakStartDate",
                -- Every pause on the habit, carried here rather than read separately so the
                -- daily streak walk keeps one cadence read with one failure mode: a failed read
                -- fails the evaluation instead of quietly treating paused days as required.
                COALESCE((
                    SELECT json_agg(json_build_object(
                        'from', hp."pausedOn"::text,
                        'until', hp."resumedOn"::text
                    ) ORDER BY hp."pausedOn")
                    FROM ${HABIT_PAUSES_TABLE_NAME} hp
                    WHERE hp."userId" = uh."userId" AND hp."habitGoalId" = uh."habitGoalId"
                ), '[]'::json) AS "pausedRanges"
            FROM ${USER_HABITS_TABLE_NAME} uh
            INNER JOIN ${HABIT_GOALS_TABLE_NAME} g ON g."id" = uh."habitGoalId"
            -- LEFT: a habit with no check-in yet has no streak row and must stay in the walk.
            LEFT JOIN ${STREAKS_TABLE_NAME} s
                ON s."userId" = uh."userId" AND s."habitGoalId" = uh."habitGoalId"
            WHERE uh."userId" IN (${userIds.map(() => '?::uuid').join(', ')})
                AND uh."status" = 'active'`,
            userIds,
        ).toString();

        return this.db.read.query(queryString).then((response) => response.rows as (IUserHabitCadence & { userId: string })[]);
    }

    /**
     * Full detail for the dashboard and the `user-habits` list endpoint.
     *
     * The pact join is an aggregate rather than a row join because a habit can
     * legitimately be backed by more than one active pact — the same goal with
     * two different partners is a supported shape, and joining rows would
     * duplicate the habit once per pact.
     *
     * `weekBounds` is the user's own Monday and their own today. Supplying it adds this
     * week's completed-day tally per habit, which is what the caller turns into
     * `weekProgress` ("2 of 4 this week"). It is optional because the tally is only
     * meaningful against a resolved timezone: without one the column comes back NULL and the
     * caller omits `weekProgress` entirely rather than reporting a confident zero — a client
     * that renders "0 of 4" for someone who trained four times is worse than one that renders
     * nothing.
     */
    getDetailByUser(
        userId: string,
        status?: UserHabitStatus,
        weekBounds?: { weekStart: string; today: string },
    ): Promise<IUserHabitDetail[]> {
        // Bindings are positional, so they must be pushed in the order their `?` appears in
        // the SQL below — the week tally sits in the SELECT list and therefore binds BEFORE
        // the WHERE clause's userId and status.
        const bindings: any[] = [];

        // Days strictly BEFORE today, matching what `isRequiredOn` and `describeWeekProgress`
        // expect for `completionsEarlierThisWeek` — the same convention as the identical
        // subquery in `getActiveForReminders`.
        let weekTallyColumn = 'NULL::int';
        if (weekBounds) {
            bindings.push(weekBounds.weekStart, weekBounds.today);
            weekTallyColumn = `(
                    SELECT COUNT(DISTINCT c."scheduledDate")::int
                    FROM ${HABIT_CHECKINS_TABLE_NAME} c
                    WHERE c."userId" = uh."userId"
                        AND c."habitGoalId" = uh."habitGoalId"
                        AND c."scheduledDate" >= ?::date
                        AND c."scheduledDate" < ?::date
                        AND c."status" = 'completed'
                )`;
        }

        // The amount recorded this week, for a measured habit's weekly target. Unlike the
        // tally above it includes today, since today's minutes count toward this week's
        // target the moment they are logged. Its bindings follow the tally's, in SELECT
        // order.
        let weekAmountColumn = 'NULL::text';
        if (weekBounds) {
            bindings.push(weekBounds.weekStart, weekBounds.today);
            weekAmountColumn = `(
                    SELECT COALESCE(SUM(c."savedAmount"), 0)::text
                    FROM ${HABIT_CHECKINS_TABLE_NAME} c
                    WHERE c."userId" = uh."userId"
                        AND c."habitGoalId" = uh."habitGoalId"
                        AND c."scheduledDate" >= ?::date
                        AND c."scheduledDate" <= ?::date
                        AND c."savedAmount" IS NOT NULL
                )`;
        }

        bindings.push(userId);
        let statusPredicate = '';
        if (status) {
            bindings.push(status);
            statusPredicate = 'AND uh."status" = ?';
        }

        const queryString = knexBuilder.raw(
            `SELECT
                uh.*,
                g."name" AS "goalName",
                g."emoji" AS "goalEmoji",
                g."category" AS "goalCategory",
                g."goalType" AS "goalType",
                g."frequencyType" AS "frequencyType",
                g."frequencyCount" AS "frequencyCount",
                g."targetDaysOfWeek" AS "targetDaysOfWeek",
                g."cadenceEffectiveFrom"::text AS "cadenceEffectiveFrom",
                -- These two stay ahead of every other interpolated fragment: they are the
                -- only columns carrying bindings, and bindings are positional.
                ${weekTallyColumn} AS "completionsEarlierThisWeek",
                ${weekAmountColumn} AS "amountThisWeek",
                -- Savings target, mirrored from the goal so the habit list can draw a
                -- progress bar without a goal fetch per row. Cast to text because
                -- node-postgres returns numeric as a string anyway; making that
                -- explicit here keeps the parse in one place (the handler) instead of
                -- leaving a value whose type depends on the driver.
                g."targetAmount"::text AS "targetAmount",
                g."currencyCode" AS "currencyCode",
                g."savingsTargetScope" AS "savingsTargetScope",
                g."amountUnit" AS "amountUnit",
                COALESCE(s."currentStreak", 0) AS "currentStreak",
                COALESCE(s."longestStreak", 0) AS "longestStreak",
                -- What the live streak (handlers/helpers/liveStreakRead.ts) judges the stored
                -- count against, so the list never shows a streak that is already broken.
                COALESCE(s."isActive", false) AS "streakIsActive",
                s."lastCompletedDate"::text AS "lastCompletedDate",
                s."currentStreakStartDate"::text AS "currentStreakStartDate",
                COALESCE(s."gracePeriodDays", 0) AS "gracePeriodDays",
                COALESCE(s."graceDaysUsed", 0) AS "graceDaysUsed",
                s."shieldRefilledAt" AS "shieldRefilledAt",
                COALESCE(pact_counts."activePactCount", 0) AS "activePactCount",
                COALESCE(pact_counts."activePactCount", 0) = 0 AS "isSolo",
                (
                    SELECT p."id"
                    FROM ${PACTS_TABLE_NAME} p
                    WHERE p."creatorUserId" = uh."userId"
                        AND p."habitGoalId" = uh."habitGoalId"
                        AND p."status" = 'pending'
                    ORDER BY p."createdAt" ASC
                    LIMIT 1
                ) AS "pendingPactId",
                open_pause."id" AS "pauseId",
                open_pause."pausedOn"::text AS "pausedOn",
                open_pause."streakAtPause" AS "streakAtPause",
                (
                    SELECT MAX(hp2."resumedOn")::text
                    FROM ${HABIT_PAUSES_TABLE_NAME} hp2
                    WHERE hp2."userId" = uh."userId"
                        AND hp2."habitGoalId" = uh."habitGoalId"
                        AND hp2."resumedOn" IS NOT NULL
                ) AS "lastResumedOn"
            FROM ${USER_HABITS_TABLE_NAME} uh
            INNER JOIN ${HABIT_GOALS_TABLE_NAME} g ON g."id" = uh."habitGoalId"
            LEFT JOIN ${STREAKS_TABLE_NAME} s
                ON s."userId" = uh."userId" AND s."habitGoalId" = uh."habitGoalId"
            LEFT JOIN LATERAL (
                SELECT COUNT(*)::int AS "activePactCount"
                FROM ${PACT_MEMBERS_TABLE_NAME} pm
                INNER JOIN ${PACTS_TABLE_NAME} p ON p."id" = pm."pactId"
                WHERE pm."userId" = uh."userId"
                    AND pm."status" = 'active'
                    AND p."habitGoalId" = uh."habitGoalId"
                    AND p."status" = 'active'
            ) pact_counts ON true
            LEFT JOIN ${HABIT_PAUSES_TABLE_NAME} open_pause
                ON open_pause."userId" = uh."userId"
                AND open_pause."habitGoalId" = uh."habitGoalId"
                AND open_pause."resumedOn" IS NULL
            WHERE uh."userId" = ?::uuid ${statusPredicate}
            ORDER BY uh."status" ASC, uh."startedAt" DESC`,
            bindings,
        ).toString();

        return this.db.read.query(queryString)
            .then((response) => response.rows as IUserHabitDetail[]);
    }

    /**
     * Every actively-tracked habit in the system, for the daily reminder pass.
     *
     * WHY THIS EXISTS AND NOT A LOOP OVER PACTS
     *
     * The digest used to reach users only through `habits.pacts`, so a user
     * with a solo habit — or a user whose pact ended — generated zero sends,
     * forever. `habits.user_habits` is the registry of what people are actually
     * trying to do, solo and pact-backed alike, so it is the correct spine for
     * "remind me to do my habit today".
     *
     * One query for the whole run, in the same spirit as
     * `buildHabitLifecycleContext`: the alternative is a per-habit check-in
     * lookup and a per-habit streak lookup, which turns a background job into
     * thousands of round trips against the read pool.
     *
     * `activePactId` is a sample, not a count — it exists so reminder copy can
     * deep-link into a pact when one happens to back the habit, and is null for
     * a solo habit. Pact-scoped notifications still come from the pact loop.
     */
    getActiveForReminders(
        today: string,
        weekStart: string,
        limit: number,
        localHourWindow?: IReminderLocalHourWindow,
    ): Promise<IUserHabitReminderRow[]> {
        // The hourly morning pass reads only the users whose saved zone is at `localHour` on
        // `today` at `at` (#3324). Unfiltered, its LIMIT counted every active habit in the app,
        // so past the cap every tick re-read the same oldest rows and the newest users were
        // never in any hour's window. Joining pg_timezone_names means a zone the server's tz
        // database does not list (a typo, or an alias the installed tzdata omits) simply matches
        // nothing and that user stays with the daily run, where AT TIME ZONE on it would fail the
        // whole read. The caller still re-checks each zone with Intl, so this narrows the read and
        // never widens it.
        const windowCte = localHourWindow
            ? `WITH window_zones AS MATERIALIZED (
                SELECT tz."name"
                FROM pg_timezone_names tz
                WHERE EXTRACT(HOUR FROM (?::timestamptz AT TIME ZONE tz."name")) = ?
                    AND (?::timestamptz AT TIME ZONE tz."name")::date = ?::date
            )
            `
            : '';
        const windowWhere = localHourWindow
            ? `AND uh."userId" IN (
                    SELECT u."id"
                    FROM ${USERS_TABLE_NAME} u
                    WHERE TRIM(u."settingsTimezone") IN (SELECT wz."name" FROM window_zones wz)
                )`
            : '';
        const windowBindings = localHourWindow
            ? [localHourWindow.at.toISOString(), localHourWindow.localHour, localHourWindow.at.toISOString(), today]
            : [];

        const queryString = knexBuilder.raw(
            `${windowCte}SELECT
                uh."id",
                uh."userId",
                uh."habitGoalId",
                uh."soloGraceStartedAt",
                uh."soloGraceInviteSharedAt",
                uh."notifyReminders",
                uh."notifyStreakAlerts",
                uh."notifyPartnerActivity",
                uh."notifyPactUpdates",
                g."name" AS "goalName",
                g."goalType" AS "goalType",
                g."frequencyType" AS "frequencyType",
                g."frequencyCount" AS "frequencyCount",
                g."targetDaysOfWeek" AS "targetDaysOfWeek",
                g."cadenceEffectiveFrom"::text AS "cadenceEffectiveFrom",
                -- Carried so the reminder can offer an amount field on a savings habit.
                -- Only the currency is needed, to label the input; the notification does
                -- not render progress. Note the absence of any question mark in this
                -- comment: knex treats that character as a binding placeholder
                -- anywhere in a raw string, SQL comments included, and one here makes
                -- the whole query fail with a binding-count mismatch at runtime.
                g."currencyCode" AS "currencyCode",
                COALESCE(s."currentStreak", 0) AS "currentStreak",
                COALESCE(s."isActive", false) AS "streakIsActive",
                COALESCE(s."gracePeriodDays", 0) AS "gracePeriodDays",
                COALESCE(s."graceDaysUsed", 0) AS "graceDaysUsed",
                s."shieldRefilledAt" AS "shieldRefilledAt",
                s."lastCompletedDate" AS "lastCompletedDate",
                s."currentStreakStartDate"::text AS "currentStreakStartDate",
                EXISTS (
                    SELECT 1
                    FROM ${HABIT_CHECKINS_TABLE_NAME} c
                    WHERE c."userId" = uh."userId"
                        AND c."habitGoalId" = uh."habitGoalId"
                        AND c."scheduledDate" = ?::date
                        AND c."status" = 'completed'
                ) AS "completedToday",
                (
                    -- How much of this week's quota is already discharged, counting days
                    -- strictly BEFORE today so it lines up with what \`isRequiredOn\` and
                    -- \`describeWeekProgress\` expect. Without it a weekly cadence has no way to
                    -- know whether it still owes the user a nudge, and the old code fell back to
                    -- a spacing heuristic that nudged a 4x/week habit all seven days.
                    SELECT COUNT(DISTINCT c2."scheduledDate")::int
                    FROM ${HABIT_CHECKINS_TABLE_NAME} c2
                    WHERE c2."userId" = uh."userId"
                        AND c2."habitGoalId" = uh."habitGoalId"
                        AND c2."scheduledDate" >= ?::date
                        AND c2."scheduledDate" < ?::date
                        AND c2."status" = 'completed'
                ) AS "completionsEarlierThisWeek",
                (
                    SELECT MAX(hp2."resumedOn")::text
                    FROM ${HABIT_PAUSES_TABLE_NAME} hp2
                    WHERE hp2."userId" = uh."userId"
                        AND hp2."habitGoalId" = uh."habitGoalId"
                        AND hp2."resumedOn" IS NOT NULL
                ) AS "lastResumedOn",
                (
                    SELECT p."id"
                    FROM ${PACT_MEMBERS_TABLE_NAME} pm
                    INNER JOIN ${PACTS_TABLE_NAME} p ON p."id" = pm."pactId"
                    WHERE pm."userId" = uh."userId"
                        AND pm."status" = 'active'
                        AND p."habitGoalId" = uh."habitGoalId"
                        AND p."status" = 'active'
                    ORDER BY p."createdAt" ASC
                    LIMIT 1
                ) AS "activePactId"
            FROM ${USER_HABITS_TABLE_NAME} uh
            INNER JOIN ${HABIT_GOALS_TABLE_NAME} g ON g."id" = uh."habitGoalId"
            LEFT JOIN ${STREAKS_TABLE_NAME} s
                ON s."userId" = uh."userId" AND s."habitGoalId" = uh."habitGoalId"
            WHERE uh."status" = 'active'
                -- A paused habit is out of the reminder universe entirely: no daily reminder,
                -- no streak-at-risk, no evening nudge. Its resume reminders are queued at pause
                -- time instead (handlers/helpers/habitPause.ts).
                AND NOT ${OPEN_PAUSE_EXISTS}
                -- Nor is a deactivated account (#3845). IS TRUE, because the column can be null.
                AND NOT EXISTS (
                    SELECT 1
                    FROM ${USERS_TABLE_NAME} gone
                    WHERE gone."id" = uh."userId" AND gone."settingsIsAccountSoftDeleted" IS TRUE
                )
                ${windowWhere}
            ORDER BY uh."startedAt" ASC, uh."id" ASC
            LIMIT ?`,
            [...windowBindings, today, weekStart, today, limit],
        ).toString();

        return this.db.read.query(queryString)
            .then((response) => response.rows as IUserHabitReminderRow[]);
    }

    /**
     * Insert-or-return.
     *
     * ON CONFLICT DO NOTHING + a follow-up read rather than DO UPDATE: this is
     * called from several places that all mean "make sure this habit is
     * tracked" (pact create, pact accept, first check-in, explicit solo start),
     * and none of them should overwrite state another one just wrote. In
     * particular an `archived` row must stay archived — a stray check-in on an
     * archived habit should not silently un-archive it and put the user back
     * over the cap.
     */
    async getOrCreate(userId: string, habitGoalId: string): Promise<IUserHabitRow> {
        const insertQuery = knexBuilder.raw(
            `INSERT INTO ${USER_HABITS_TABLE_NAME} ("userId", "habitGoalId")
             VALUES (?::uuid, ?::uuid)
             ON CONFLICT ("userId", "habitGoalId") DO NOTHING
             RETURNING *`,
            [userId, habitGoalId],
        ).toString();

        const inserted = await this.db.write.query(insertQuery).then((response) => response.rows[0]);
        if (inserted) {
            return inserted as IUserHabitRow;
        }

        return this.getByUserAndHabit(userId, habitGoalId) as Promise<IUserHabitRow>;
    }

    /**
     * Flip status, guarded in SQL on the *current* status.
     *
     * The guard matters because both directions are cap-relevant: a double
     * archive request would otherwise stamp a second `archivedAt`, and a double
     * restore would pass the capacity check twice for one slot. `rowCount` of 0
     * means "already in that state", which callers treat as a no-op rather than
     * an error.
     */
    setStatus(id: string, userId: string, nextStatus: UserHabitStatus) {
        const queryString = knexBuilder.raw(
            `UPDATE ${USER_HABITS_TABLE_NAME}
             SET "status" = ?,
                 "archivedAt" = CASE WHEN ? = 'archived' THEN now() ELSE NULL END,
                 "updatedAt" = now()
             WHERE "id" = ?::uuid AND "userId" = ?::uuid AND "status" <> ?
             RETURNING *`,
            [nextStatus, nextStatus, id, userId, nextStatus],
        ).toString();

        return this.db.write.query(queryString)
            .then((response) => response.rows[0] as IUserHabitRow | undefined);
    }

    /**
     * Bring an archived habit back to `active`, addressed by (userId, habitGoalId)
     * rather than by row id.
     *
     * Used when someone creates or joins a pact (`ensureActiveHabitTracking`). A user who archived a habit while its
     * invite sat unanswered — to stop the reminders for something they were
     * waiting on — should have it come back the moment a partner actually joins.
     * `getOrCreate` deliberately will *not* do this (an archived row must survive
     * a stray check-in), so reviving is a separate, explicit verb used only where
     * the resurrection is the intended effect.
     *
     * Keyed on the habit rather than the row id because the caller (acceptPact)
     * holds the pact's habitGoalId, not the creator's tracking-row id, and looking
     * the id up first would be a redundant round trip. The `status = 'archived'`
     * guard makes it a no-op (rowCount 0) for a habit that is already active,
     * which every acceptance after the first will be.
     */
    reviveArchivedByHabit(userId: string, habitGoalId: string) {
        const queryString = knexBuilder.raw(
            `UPDATE ${USER_HABITS_TABLE_NAME}
             SET "status" = 'active',
                 "archivedAt" = NULL,
                 "updatedAt" = now()
             WHERE "userId" = ?::uuid AND "habitGoalId" = ?::uuid AND "status" = 'archived'
             RETURNING *`,
            [userId, habitGoalId],
        ).toString();

        return this.db.write.query(queryString)
            .then((response) => response.rows[0] as IUserHabitRow | undefined);
    }

    /**
     * Write a partial set of per-habit notification switches.
     *
     * Partial on purpose: the settings screen sends only the toggle the user
     * flipped, so a client on an older build cannot silently reset a category it
     * does not know about yet. An empty `prefs` is a caller bug rather than a
     * no-op UPDATE, so it is rejected here — `undefined` columns in a knex
     * `update` would otherwise produce `SET "updatedAt" = now()` and report
     * success for a write that changed nothing the caller asked for.
     */
    updateNotificationPreferences(
        id: string,
        userId: string,
        prefs: Partial<IUserHabitNotificationPreferences>,
    ): Promise<IUserHabitRow | undefined> {
        const updates = USER_HABIT_NOTIFICATION_PREFERENCE_KEYS.reduce((acc, key) => {
            if (typeof prefs[key] === 'boolean') {
                acc[key] = prefs[key];
            }
            return acc;
        }, {} as Record<string, boolean>);

        if (!Object.keys(updates).length) {
            return Promise.resolve(undefined);
        }

        const queryString = knexBuilder
            .from(USER_HABITS_TABLE_NAME)
            .where({ id, userId })
            .update({ ...updates, updatedAt: new Date() })
            .returning('*')
            .toString();

        return this.db.write.query(queryString)
            .then((response) => response.rows[0] as IUserHabitRow | undefined);
    }

    /**
     * Preferences for a set of (userId, habitGoalId) pairs, in one read.
     *
     * The digest's pact loop needs the *recipient's* preference for the habit a
     * pact is about, and a pact member is not necessarily in the reminder pass's
     * result set (their habit may be archived, or beyond `DIGEST_MAX_HABITS`).
     * One round trip per member would turn a background job into thousands, so
     * the caller collects its pairs and asks once — the same shape as
     * `getHabitReminderPreferences` next door in UsersStore.
     *
     * Keyed `${userId}:${habitGoalId}` in the returned map. A pair with no
     * tracking row is simply absent; callers fall back to
     * `DEFAULT_USER_HABIT_NOTIFICATION_PREFERENCES`, which is today's behaviour.
     */
    getNotificationPreferencesForPairs(
        pairs: { userId: string; habitGoalId: string }[],
    ): Promise<Record<string, IUserHabitNotificationPreferences>> {
        // De-duplicated so a habit held through two pacts is asked for once.
        const unique = new Map<string, { userId: string; habitGoalId: string }>();
        pairs.forEach((pair) => {
            if (pair?.userId && pair?.habitGoalId) {
                unique.set(`${pair.userId}:${pair.habitGoalId}`, pair);
            }
        });

        if (!unique.size) {
            return Promise.resolve({});
        }

        const tuples = Array.from(unique.values());
        // Effective switches, not stored ones: a paused habit reads as muted. See
        // `EFFECTIVE_PREFERENCE_COLUMNS`. Every per-habit gate in the digest and the check-in
        // fan-out goes through this read, which is what makes it the one place to apply it.
        const tupleSql = tuples.map(() => '(?::uuid, ?::uuid)').join(', ');
        const queryString = knexBuilder.raw(
            `SELECT uh."userId", uh."habitGoalId",
                ${EFFECTIVE_PREFERENCE_COLUMNS}
            FROM ${USER_HABITS_TABLE_NAME} uh
            WHERE (uh."userId", uh."habitGoalId") IN (${tupleSql})`,
            tuples.reduce((acc: string[], pair) => acc.concat([pair.userId, pair.habitGoalId]), []),
        ).toString();

        return this.db.read.query(queryString).then((response) => response.rows.reduce((acc, row) => {
            acc[`${row.userId}:${row.habitGoalId}`] = {
                notifyReminders: row.notifyReminders !== false,
                notifyStreakAlerts: row.notifyStreakAlerts !== false,
                notifyPartnerActivity: row.notifyPartnerActivity !== false,
                notifyPactUpdates: row.notifyPactUpdates !== false,
            };
            return acc;
        }, {} as Record<string, IUserHabitNotificationPreferences>));
    }

    /**
     * Per-(user, local day) first and last completed check-in since `sinceLocalDate`, for the
     * learned reminder time (`utilities/checkinTimeProfile.ts`, #3155). At most ~29 rows a user,
     * served by the ("userId", "localDate") index. `localDate` comes back as text so node-pg's
     * `date` parsing cannot shift it by the server's own zone.
     */
    getCheckinDaySamples(userIds: string[], sinceLocalDate: string): Promise<ICheckinDaySampleRow[]> {
        if (!userIds.length) {
            return Promise.resolve([]);
        }
        const queryString = knexBuilder
            .select(
                'userId',
                knexBuilder.raw('"localDate"::text AS "localDate"'),
                knexBuilder.raw('MIN("completedAt") AS "firstCompletedAt"'),
                knexBuilder.raw('MAX("completedAt") AS "lastCompletedAt"'),
            )
            .from(HABIT_CHECKINS_TABLE_NAME)
            .whereIn('userId', userIds)
            .where('localDate', '>=', sinceLocalDate)
            .where('status', '=', 'completed')
            .whereNotNull('completedAt')
            .groupBy('userId', 'localDate')
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    delete(id: string, userId: string) {
        const queryString = knexBuilder
            .from(USER_HABITS_TABLE_NAME)
            .where({ id, userId })
            .delete()
            .returning('id')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }
}
