import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';
import { IHabitPauseRow } from '../utilities/habitPause';
import { DEFAULT_STARTING_GRACE_PERIOD_DAYS } from '../utilities/streakHelpers';
import { STREAKS_TABLE_NAME, STREAK_HISTORY_TABLE_NAME } from './tableNames';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export interface ICreateStreakParams {
    userId: string;
    habitGoalId: string;
    pactId?: string;
    gracePeriodDays?: number;
}

export interface IUpdateStreakParams {
    currentStreak?: number;
    currentStreakStartDate?: string | null;
    lastCompletedDate?: string;
    longestStreak?: number;
    longestStreakStartDate?: string;
    longestStreakEndDate?: string;
    gracePeriodDays?: number;
    graceDaysUsed?: number;
    isActive?: boolean;
    /** Plus Streak Shield weekly refill stamp — see utilities/streakShield.ts. */
    shieldRefilledAt?: Date;
}

export interface ICreateStreakHistoryParams {
    streakId: string;
    userId: string;
    checkinId?: string;
    eventType: string;
    eventDate: string;
    streakBefore: number;
    streakAfter: number;
    milestoneReached?: number;
    /** Event detail with no column of its own, e.g. a repair's `source` (#3491). */
    metadata?: Record<string, unknown>;
}

/**
 * Streak history event types written by the streak economy's measurement (#3491). The older
 * types (`completed`, `missed`, `grace_used`, `milestone_reached`, `repaired`) are written as
 * literals at their call sites. Every reader filters on the types it knows, so a new type is
 * inert for them.
 */
export const STREAK_BROKEN_EVENT = 'broken';
export const STREAK_FREEZE_EARNED_EVENT = 'freeze_earned';

/**
 * Left behind when a check-in is undone (`HabitCheckinsStore.undo`), in place of the events it
 * had written. It tells a second check-in for the same day what was already paid: `metadata`
 * holds the count the undone check-in reached. `streakBefore` and `streakAfter` are both the
 * restored count, so no reader takes it for a break.
 */
export const STREAK_UNDONE_EVENT = 'undone';

/**
 * The streak as it stood before a check-in touched it. Kept on the `completed` event for undo, and
 * on the `grace_used` or `missed` event before it: a check-in that fails after one of those is
 * retried, and the retry finds the streak already changed.
 */
export interface IStreakUndoSnapshot {
    currentStreak: number;
    currentStreakStartDate: string | null;
    lastCompletedDate: string | null;
    longestStreak: number;
    longestStreakStartDate: string | null;
    longestStreakEndDate: string | null;
    graceDaysUsed: number;
}

/** What undone check-ins, and earlier attempts at this one, left in the history. */
export interface IStreakDayHistory {
    /** Whether a check-in for this same day was undone. */
    wasUndone: boolean;
    /**
     * Streak counts whose milestone and achievements were already paid in this run, by a check-in
     * that was then undone. Not only today's: the run can reach the count again on a later day.
     */
    paidStreaks: number[];
    /** The streak before an earlier, failed attempt at this same check-in changed it. */
    snapshot?: IStreakUndoSnapshot;
}

/** Where a repaired streak's restore came from. Only `plus` exists today. */
export type StreakRepairSource = 'plus' | 'earn-back' | 'consumable';

/** Postgres `undefined_column`. */
const PG_UNDEFINED_COLUMN = '42703';

export default class StreaksStore {
    db: IConnection;

    constructor(dbConnection: IConnection) {
        this.db = dbConnection;
    }

    // Streaks methods
    get(conditions: any, orderBy?: string, limit?: number, offset?: number) {
        let queryString = knexBuilder
            .from(STREAKS_TABLE_NAME)
            .where(conditions);

        if (orderBy) {
            queryString = queryString.orderBy(orderBy, 'desc');
        }

        if (limit) {
            queryString = queryString.limit(limit);
        }

        if (offset) {
            queryString = queryString.offset(offset);
        }

        return this.db.read.query(queryString.toString())
            .then((response) => response.rows);
    }

    getById(id: string) {
        return this.get({ id }).then((results) => results[0]);
    }

    getByUserAndHabit(userId: string, habitGoalId: string) {
        return this.get({ userId, habitGoalId }).then((results) => results[0]);
    }

    getByUserId(userId: string, isActive?: boolean) {
        const conditions: any = { userId };
        if (isActive !== undefined) {
            conditions.isActive = isActive;
        }
        return this.get(conditions, 'currentStreak');
    }

    getActiveStreaksByUserId(userId: string) {
        return this.getByUserId(userId, true);
    }

    getByPactId(pactId: string) {
        return this.get({ pactId }, 'currentStreak');
    }

    /**
     * Streak rows for many (user, habit goal) pairs in one round trip. Pact
     * progress is read per member against the pact's habit goal, so a page of
     * pacts would otherwise fan out a query per member (N+1).
     *
     * Keyed on user+goal rather than `pactId` deliberately: `getOrCreate`
     * reuses an existing user+goal streak when someone who was already
     * building the habit solo joins a pact, leaving that row's `pactId` null.
     */
    getByUserHabitPairs(pairs: { userId: string; habitGoalId: string }[]) {
        if (!pairs.length) {
            return Promise.resolve([]);
        }

        const tuples = pairs.map(() => '(?::uuid, ?::uuid)').join(', ');
        const bindings = pairs.reduce(
            (acc: string[], pair) => acc.concat([pair.userId, pair.habitGoalId]),
            [],
        );

        const queryString = knexBuilder
            .from(STREAKS_TABLE_NAME)
            .whereRaw(`("userId", "habitGoalId") IN (${tuples})`, bindings)
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    create(params: ICreateStreakParams) {
        const queryString = knexBuilder
            .insert({
                ...params,
                currentStreak: 0,
                longestStreak: 0,
                // Every new streak starts with DEFAULT_STARTING_GRACE_PERIOD_DAYS
                // streak freezes (grace days); more are earned at 7+ day
                // milestones, capped at MAX_GRACE_PERIOD_DAYS (see streakHelpers).
                gracePeriodDays: params.gracePeriodDays ?? DEFAULT_STARTING_GRACE_PERIOD_DAYS,
                graceDaysUsed: 0,
                isActive: true,
            })
            .into(STREAKS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /**
     * The (user, habit) streak row, created on first use.
     *
     * Race-safe: `habits.streaks` is UNIQUE (userId, habitGoalId), so two first check-ins in
     * flight at once (a double tap, the tray action plus the app, a replayed offline check-in)
     * used to both miss the read, both INSERT, and the loser answered 500 — which the app reads
     * as a failed check-in. The insert now yields to the winner and reads its row back from the
     * write pool, where it is guaranteed visible.
     */
    getOrCreate(userId: string, habitGoalId: string, pactId?: string) {
        return this.getByUserAndHabit(userId, habitGoalId)
            .then((existing) => {
                if (existing) {
                    return existing;
                }
                const insertQuery = knexBuilder
                    .insert({
                        userId,
                        habitGoalId,
                        pactId,
                        currentStreak: 0,
                        longestStreak: 0,
                        gracePeriodDays: DEFAULT_STARTING_GRACE_PERIOD_DAYS,
                        graceDaysUsed: 0,
                        isActive: true,
                    })
                    .into(STREAKS_TABLE_NAME)
                    .onConflict(['userId', 'habitGoalId'])
                    .ignore()
                    .returning('*')
                    .toString();

                return this.db.write.query(insertQuery).then((response) => {
                    if (response.rows[0]) {
                        return response.rows[0];
                    }
                    const readBack = knexBuilder
                        .select('*')
                        .from(STREAKS_TABLE_NAME)
                        .where({ userId, habitGoalId })
                        .limit(1)
                        .toString();
                    return this.db.write.query(readBack).then((winner) => winner.rows[0]);
                });
            });
    }

    update(id: string, params: IUpdateStreakParams) {
        const queryString = knexBuilder
            .where({ id })
            .update({
                ...params,
                updatedAt: new Date(),
            })
            .into(STREAKS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    incrementStreak(id: string, completionDate: string) {
        return this.getById(id).then((streak) => {
            if (!streak) {
                return null;
            }

            const newStreak = streak.currentStreak + 1;
            const isNewRecord = newStreak > streak.longestStreak;
            const isNewRun = streak.currentStreak === 0;
            const currentRunStartDate = isNewRun ? completionDate : (streak.currentStreakStartDate || completionDate);
            const updates: IUpdateStreakParams = {
                currentStreak: newStreak,
                lastCompletedDate: completionDate,
            };

            // A credited check-in is the user building this habit, so the row is active again.
            // Rows were deactivated when a pact on the habit was abandoned — the partner's
            // included — and nothing else ever set them back, which left the habit's freezes,
            // its /streaks/active entry and its at-risk warning off for good.
            if (streak.isActive === false) {
                updates.isActive = true;
            }

            // If this is the first day of a new streak, set the start date
            if (isNewRun) {
                updates.currentStreakStartDate = completionDate;
            }

            // Update longest streak if we beat the record. The record is now *this* run, so
            // its start is this run's start — not the previous record's, which is what the
            // old "only when empty" guard kept once a later streak beat an earlier one.
            if (isNewRecord) {
                updates.longestStreak = newStreak;
                updates.longestStreakStartDate = currentRunStartDate;
                updates.longestStreakEndDate = completionDate;
            }

            return this.update(id, updates);
        });
    }

    resetStreak(id: string) {
        return this.getById(id).then((streak) => {
            if (!streak) {
                return null;
            }

            // If current streak was the longest, record its end date
            // `null`, not `undefined`: Knex drops undefined keys from an update, so the old
            // value silently stayed on a streak of 0.
            const updates: IUpdateStreakParams = {
                currentStreak: 0,
                currentStreakStartDate: null,
                graceDaysUsed: 0,
            };

            if (streak.currentStreak === streak.longestStreak && streak.currentStreak > 0) {
                updates.longestStreakEndDate = streak.lastCompletedDate;
            }

            return this.update(id, updates);
        });
    }

    useGraceDay(id: string) {
        const queryString = knexBuilder
            .into(STREAKS_TABLE_NAME)
            .where({ id })
            .increment('graceDaysUsed', 1)
            .update({ updatedAt: new Date() })
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /**
     * Give a freeze back. Used by the daily-streak rewind path when a backdated check-in
     * fills a day that had been covered by a freeze borrowed from this habit. Never below 0:
     * a refund for a freeze the row no longer shows as used (a per-habit reset zeroed
     * `graceDaysUsed` in between) is a no-op rather than a negative count.
     */
    refundGraceDay(id: string) {
        const queryString = knexBuilder
            .into(STREAKS_TABLE_NAME)
            .where({ id })
            .update({
                graceDaysUsed: knexBuilder.raw('GREATEST(0, COALESCE("graceDaysUsed", 0) - 1)'),
                updatedAt: new Date(),
            })
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /**
     * Streak Shield repair (utilities/streakShield.ts): set the restored count, but only
     * while the streak still reads `expectedCurrent`. Two repair taps racing both read
     * the same streak; only the first write matches, the second returns undefined.
     */
    repairStreak(id: string, expectedCurrent: number, restoredStreak: number, longestStreak: number) {
        const queryString = knexBuilder
            .into(STREAKS_TABLE_NAME)
            .where({ id, currentStreak: expectedCurrent })
            .update({
                currentStreak: restoredStreak,
                longestStreak,
                updatedAt: new Date(),
            })
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    deactivate(id: string) {
        return this.update(id, { isActive: false });
    }

    // Streak History methods
    getHistory(conditions: any, limit?: number, offset?: number) {
        let queryString = knexBuilder
            .from(STREAK_HISTORY_TABLE_NAME)
            .where(conditions)
            .orderBy('eventDate', 'desc');

        if (limit) {
            queryString = queryString.limit(limit);
        }

        if (offset) {
            queryString = queryString.offset(offset);
        }

        return this.db.read.query(queryString.toString())
            .then((response) => response.rows);
    }

    getHistoryByStreakId(streakId: string, limit?: number) {
        return this.getHistory({ streakId }, limit);
    }

    getHistoryByUserId(userId: string, limit?: number) {
        return this.getHistory({ userId }, limit);
    }

    getMilestoneHistory(userId: string) {
        const queryString = knexBuilder
            .from(STREAK_HISTORY_TABLE_NAME)
            .where({ userId, eventType: 'milestone_reached' })
            .whereNotNull('milestoneReached')
            .orderBy('milestoneReached', 'desc');

        return this.db.read.query(queryString.toString())
            .then((response) => response.rows);
    }

    /**
     * `metadata` arrived with migration 20261215000001, and migrations run after the rollout.
     * Until that one has run, a row carrying metadata is written again without it rather than
     * failing: the `repaired` row is what makes a repair once-per-break, so losing it would let
     * the same break be repaired twice.
     */
    createHistoryEntry(params: ICreateStreakHistoryParams) {
        const insert = (row: ICreateStreakHistoryParams) => {
            const queryString = knexBuilder
                .insert(row.metadata ? { ...row, metadata: JSON.stringify(row.metadata) } : row)
                .into(STREAK_HISTORY_TABLE_NAME)
                .returning('*')
                .toString();

            return this.db.write.query(queryString).then((response) => response.rows[0]);
        };

        if (!params.metadata) {
            return insert(params);
        }

        return insert(params).catch((err: any) => {
            if (err?.code !== PG_UNDEFINED_COLUMN) {
                throw err;
            }
            const { metadata, ...withoutMetadata } = params;
            return insert(withoutMetadata);
        });
    }

    recordCompletion(
        streakId: string,
        userId: string,
        checkinId: string,
        eventDate: string,
        streakBefore: number,
        streakAfter: number,
        // `graceDaysUsedChange`: up when the check-in spent freezes, down when it reset the streak.
        // `endedPause`: the pause the check-in ended, as it was closed.
        undo?: IStreakUndoSnapshot & { graceDaysUsedChange: number; endedPause?: IHabitPauseRow },
    ) {
        return this.createHistoryEntry({
            streakId,
            userId,
            checkinId,
            eventType: 'completed',
            eventDate,
            streakBefore,
            streakAfter,
            ...(undo ? { metadata: { undo } } : {}),
        });
    }

    recordMissed(
        streakId: string,
        userId: string,
        eventDate: string,
        streakBefore: number,
        checkinId?: string,
        undo?: IStreakUndoSnapshot,
    ) {
        return this.createHistoryEntry({
            streakId,
            userId,
            ...(checkinId ? { checkinId } : {}),
            eventType: 'missed',
            eventDate,
            streakBefore,
            streakAfter: 0,
            ...(undo ? { metadata: { undo } } : {}),
        });
    }

    /**
     * One row per streak that ends: a check-in after a gap the freezes could not cover reset a
     * non-zero streak. Written beside the `missed` row, which the repair and pledge rules read;
     * this one exists so the streak survival curve (#3492) can count breaks by length.
     *
     * A streak that lapses with no later check-in is never reset, so it writes nothing here;
     * the survival query infers those from `lastCompletedDate` and the cadence instead.
     */
    recordBroken(streakId: string, userId: string, checkinId: string, eventDate: string, streakBefore: number) {
        return this.createHistoryEntry({
            streakId,
            userId,
            checkinId,
            eventType: STREAK_BROKEN_EVENT,
            eventDate,
            streakBefore,
            streakAfter: 0,
        });
    }

    /** A freeze granted at a 7+ day milestone. `milestoneReached` carries the milestone. */
    recordFreezeEarned(
        streakId: string,
        userId: string,
        checkinId: string,
        eventDate: string,
        currentStreak: number,
        milestoneReached: number,
        freezesAfter: number,
    ) {
        return this.createHistoryEntry({
            streakId,
            userId,
            checkinId,
            eventType: STREAK_FREEZE_EARNED_EVENT,
            eventDate,
            streakBefore: currentStreak,
            streakAfter: currentStreak,
            milestoneReached,
            metadata: { freezesAfter },
        });
    }

    recordGraceUsed(
        streakId: string,
        userId: string,
        eventDate: string,
        currentStreak: number,
        checkinId?: string,
        undo?: IStreakUndoSnapshot,
    ) {
        return this.createHistoryEntry({
            streakId,
            userId,
            ...(checkinId ? { checkinId } : {}),
            eventType: 'grace_used',
            eventDate,
            streakBefore: currentStreak,
            streakAfter: currentStreak,
            ...(undo ? { metadata: { undo } } : {}),
        });
    }

    /**
     * Whether an earlier attempt of this check-in already spent freezes on its gap. The
     * check-in path releases its streak claim when it fails before crediting (#3325), so a
     * retry re-judges the same gap; this is what stops it spending the freezes a second time.
     * Reads the write pool: the retry can arrive before a replica has the row.
     */
    hasGraceUsedForCheckin(streakId: string, checkinId: string): Promise<boolean> {
        const queryString = knexBuilder
            .select('id')
            .from(STREAK_HISTORY_TABLE_NAME)
            .where({ streakId, checkinId, eventType: 'grace_used' })
            .limit(1)
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows.length > 0);
    }

    getDayHistory(streakId: string, eventDate: string, checkinId: string, runStartDate?: string | null): Promise<IStreakDayHistory> {
        const queryString = knexBuilder
            .select('eventType', 'checkinId', 'metadata', knexBuilder.raw('"eventDate" = ? AS "isSameDay"', [eventDate]))
            .from(STREAK_HISTORY_TABLE_NAME)
            .where({ streakId })
            .andWhere('eventDate', '>=', runStartDate && runStartDate < eventDate ? runStartDate : eventDate)
            .whereIn('eventType', [STREAK_UNDONE_EVENT, 'grace_used', 'missed'])
            .orderBy('createdAt', 'asc')
            .toString();

        return this.db.write.query(queryString).then(({ rows }) => {
            const undone = rows.filter((row) => row.eventType === STREAK_UNDONE_EVENT);
            return {
                wasUndone: undone.some((row) => row.isSameDay),
                paidStreaks: undone.map((row) => Number(row.metadata?.paidStreak)),
                snapshot: rows.find((row) => row.checkinId === checkinId && row.metadata?.undo)?.metadata.undo,
            };
        });
    }

    recordMilestone(streakId: string, userId: string, checkinId: string, eventDate: string, streakBefore: number, milestoneReached: number) {
        return this.createHistoryEntry({
            streakId,
            userId,
            checkinId,
            eventType: 'milestone_reached',
            eventDate,
            streakBefore,
            streakAfter: milestoneReached,
            milestoneReached,
        });
    }
}
