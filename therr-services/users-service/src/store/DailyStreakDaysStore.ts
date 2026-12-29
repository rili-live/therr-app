import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';
import {
    DAILY_STREAK_DAYS_TABLE_NAME,
    HABIT_CHECKINS_TABLE_NAME,
    STREAK_HISTORY_TABLE_NAME,
    STREAKS_TABLE_NAME,
    USER_DAILY_STREAKS_TABLE_NAME,
} from './tableNames';
import UserDailyStreaksStore, { IDBUserDailyStreak, IUpdateUserDailyStreakParams } from './UserDailyStreaksStore';
import { DailyStreakDayStatus } from '../utilities/dailyStreak';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

/**
 * A freeze lent for a day that is re-opened, but which also saved the habit's own streak: its next
 * check-in counted the day as paid for (`prepaidDates`), and nothing judges that gap again. The cost
 * moves to that check-in, so undoing it gives the freeze back. Matches nothing when the habit itself was
 * checked in for the day, because then it missed nothing (#3881).
 */
const MOVE_FREEZE_TO_CHECKIN_SQL = `
    UPDATE ${STREAK_HISTORY_TABLE_NAME} h
    SET "metadata" = jsonb_set(
        jsonb_set(h."metadata", '{undo,graceDaysUsedChange}',
            to_jsonb(COALESCE((h."metadata"->'undo'->>'graceDaysUsedChange')::int, 0) + 1)),
        '{undo,prepaidDates}', (h."metadata"->'undo'->'prepaidDates') - $3::text)
    FROM ${STREAKS_TABLE_NAME} s
    WHERE h."streakId" = s.id
        AND s."userId" = $1
        AND s."habitGoalId" = $2
        AND h."eventType" = 'completed'
        AND h."eventDate" > $3::date
        AND h."metadata"->'undo'->'prepaidDates' @> to_jsonb($3::text)
        AND NOT EXISTS (
            SELECT 1 FROM ${HABIT_CHECKINS_TABLE_NAME} c
            WHERE c."userId" = $1 AND c."habitGoalId" = $2 AND c."localDate" = $3::date AND c."status" = 'completed'
        )
`;

/**
 * Re-exported rather than redeclared. This type had a second, independent definition here, and
 * adding 'rest' to the rules module left the two disagreeing — the column's CHECK constraint
 * accepted a value the store's type said could not exist. One definition, in the module that
 * owns the rules.
 */
export type { DailyStreakDayStatus };

export interface IDailyStreakDay {
    userId: string;
    localDate: string; // YYYY-MM-DD
    status: DailyStreakDayStatus;
    freezeHabitGoalId: string | null;
    streakAfter: number;
}

export interface ISettleDailyStreakParams {
    /** The row the caller worked from. Nothing is written if it has changed since. */
    basedOn: IDBUserDailyStreak;
    /**
     * Delete the days from this one on first, and give back the freezes they borrowed. A freeze that a
     * habit's own later check-in relied on stays spent (#3881).
     */
    reopenFrom?: string;
    days?: Omit<IDailyStreakDay, 'userId'>[];
    /** Freezes to spend, by habit streak id. */
    freezesBorrowed?: Map<string, number>;
    state: IUpdateUserDailyStreakParams;
}

/**
 * The per-day ledger (`habits.daily_streak_days`) behind the app-level daily streak. See the
 * table migration for row semantics. Dates are returned as YYYY-MM-DD strings (see the note on
 * UserDailyStreaksStore).
 */
export default class DailyStreakDaysStore {
    db: IConnection;

    constructor(dbConnection: IConnection) {
        this.db = dbConnection;
    }

    private static normalize(row: any): IDailyStreakDay {
        return {
            userId: row.userId,
            localDate: UserDailyStreaksStore.dateToString(row.localDate),
            status: row.status,
            freezeHabitGoalId: row.freezeHabitGoalId || null,
            streakAfter: Number(row.streakAfter) || 0,
        };
    }

    getRange(userId: string, startDate: string, endDate: string): Promise<IDailyStreakDay[]> {
        const queryString = knexBuilder
            .from(DAILY_STREAK_DAYS_TABLE_NAME)
            .where({ userId })
            .andWhere('localDate', '>=', startDate)
            .andWhere('localDate', '<=', endDate)
            .orderBy('localDate', 'asc')
            .toString();

        return this.db.read.query(queryString)
            .then((response) => response.rows.map(DailyStreakDaysStore.normalize));
    }

    getOnOrAfter(userId: string, startDate: string): Promise<IDailyStreakDay[]> {
        const queryString = knexBuilder
            .from(DAILY_STREAK_DAYS_TABLE_NAME)
            .where({ userId })
            .andWhere('localDate', '>=', startDate)
            .orderBy('localDate', 'asc')
            .toString();

        return this.db.read.query(queryString)
            .then((response) => response.rows.map(DailyStreakDaysStore.normalize));
    }

    /**
     * The days, both ends included, that the daily streak covered with a freeze from this habit. That
     * freeze has left the habit's own pool, so the habit's streak must not be charged for the same
     * miss again (#3842).
     */
    getDatesFrozenByHabit(userId: string, habitGoalId: string, startDate: string, endDate: string): Promise<Set<string>> {
        return this.getRange(userId, startDate, endDate).then((rows) => new Set(
            rows
                .filter((row) => row.status === 'frozen' && row.freezeHabitGoalId === habitGoalId)
                .map((row) => row.localDate),
        ));
    }

    /** The days covered with a freeze, for callers that judge many people at once. */
    getFrozenForUsers(userIds: string[], startDate: string, endDate: string): Promise<IDailyStreakDay[]> {
        if (!userIds.length) {
            return Promise.resolve([]);
        }
        const queryString = knexBuilder
            .from(DAILY_STREAK_DAYS_TABLE_NAME)
            .whereIn('userId', userIds)
            .andWhere({ status: 'frozen' })
            .andWhere('localDate', '>=', startDate)
            .andWhere('localDate', '<=', endDate)
            .toString();

        return this.db.read.query(queryString)
            .then((response) => response.rows.map(DailyStreakDaysStore.normalize));
    }

    /** The most recent ledger row strictly before `date` — the state a rewind restores to. */
    getLatestBefore(userId: string, date: string): Promise<IDailyStreakDay | undefined> {
        const queryString = knexBuilder
            .from(DAILY_STREAK_DAYS_TABLE_NAME)
            .where({ userId })
            .andWhere('localDate', '<', date)
            .orderBy('localDate', 'desc')
            .limit(1)
            .toString();

        return this.db.read.query(queryString)
            .then((response) => (response.rows[0] ? DailyStreakDaysStore.normalize(response.rows[0]) : undefined));
    }

    /** The most recent *upheld* day strictly before `date` — what `lastUpheldDate` rewinds to. */
    getLatestUpheldBefore(userId: string, date: string): Promise<IDailyStreakDay | undefined> {
        const queryString = knexBuilder
            .from(DAILY_STREAK_DAYS_TABLE_NAME)
            .where({ userId, status: 'upheld' })
            .andWhere('localDate', '<', date)
            .orderBy('localDate', 'desc')
            .limit(1)
            .toString();

        return this.db.read.query(queryString)
            .then((response) => (response.rows[0] ? DailyStreakDaysStore.normalize(response.rows[0]) : undefined));
    }

    /**
     * Upsert a batch of days. The PK (userId, localDate) makes a re-run of the same walk
     * converge on the same rows rather than duplicating them.
     */
    private static toUpsertQuery(days: Omit<IDailyStreakDay, 'userId'>[], userId: string): string {
        return knexBuilder
            .insert(days.map((day) => ({
                userId,
                localDate: day.localDate,
                status: day.status,
                freezeHabitGoalId: day.freezeHabitGoalId || null,
                streakAfter: day.streakAfter,
            })))
            .into(DAILY_STREAK_DAYS_TABLE_NAME)
            .onConflict(['userId', 'localDate'])
            .merge({
                status: knexBuilder.raw('excluded."status"'),
                freezeHabitGoalId: knexBuilder.raw('excluded."freezeHabitGoalId"'),
                streakAfter: knexBuilder.raw('excluded."streakAfter"'),
            })
            .toString();
    }

    /**
     * Write one settlement of a user's daily streak: the days, the freezes they borrow or give back,
     * and the state row, all or nothing (#3853).
     *
     * Resolves to undefined, with nothing written, when the state row changed after `basedOn` was read
     * or a borrowed freeze is already gone. The caller's days are then out of date: read again and
     * work them out again.
     *
     * The state row is updated first. That locks it, so a second settlement of the same user waits
     * here and then finds the row changed. Everything runs on one connection, so many users settled
     * at once cannot use up the pool waiting for each other.
     */
    async settle(userId: string, {
        basedOn, reopenFrom, days = [], freezesBorrowed = new Map(), state,
    }: ISettleDailyStreakParams): Promise<IDBUserDailyStreak | undefined> {
        const now = new Date();
        const client = await this.db.write.connect();
        let releaseError: Error | undefined;

        try {
            await client.query('BEGIN');

            const stateQuery = knexBuilder
                .from(USER_DAILY_STREAKS_TABLE_NAME)
                .where({ userId })
                // `pg` reads a timestamp to the millisecond; the column default is finer than that. As
                // an ISO string, because Knex prints a Date in this process's zone without saying which.
                .andWhereRaw('date_trunc(\'milliseconds\', "updatedAt") = ?::timestamptz', [new Date(basedOn.updatedAt as Date).toISOString()])
                .update({
                    ...state,
                    // Always later than the row it replaces, so no two versions of it look the same.
                    updatedAt: knexBuilder.raw('GREATEST(?::timestamptz, "updatedAt" + interval \'1 millisecond\')', [now.toISOString()]),
                })
                .returning('*')
                .toString();
            const { rows: [updated] } = await client.query(stateQuery);
            if (!updated) {
                await client.query('ROLLBACK');
                return undefined;
            }

            if (reopenFrom) {
                const deleteQuery = knexBuilder
                    .from(DAILY_STREAK_DAYS_TABLE_NAME)
                    .where({ userId })
                    .andWhere('localDate', '>=', reopenFrom)
                    .delete()
                    .returning('*')
                    .toString();
                const { rows: deleted } = await client.query(deleteQuery);
                const refunds = deleted.filter((row) => row.status === 'frozen' && row.freezeHabitGoalId);
                for (let i = 0; i < refunds.length; i += 1) {
                    // eslint-disable-next-line no-await-in-loop
                    const { rowCount: isStillNeeded } = await client.query(
                        MOVE_FREEZE_TO_CHECKIN_SQL,
                        [userId, refunds[i].freezeHabitGoalId, DailyStreakDaysStore.normalize(refunds[i]).localDate],
                    );
                    // Never below 0: a reset of the habit's streak may have zeroed the count since.
                    const refundQuery = knexBuilder
                        .from(STREAKS_TABLE_NAME)
                        .where({ userId, habitGoalId: refunds[i].freezeHabitGoalId })
                        .update({
                            graceDaysUsed: knexBuilder.raw('GREATEST(0, COALESCE("graceDaysUsed", 0) - 1)'),
                            updatedAt: now,
                        })
                        .toString();
                    if (!isStillNeeded) {
                        // eslint-disable-next-line no-await-in-loop
                        await client.query(refundQuery);
                    }
                }
            }

            const borrowed = Array.from(freezesBorrowed.entries());
            for (let i = 0; i < borrowed.length; i += 1) {
                const [streakId, count] = borrowed[i];
                const spendQuery = knexBuilder
                    .from(STREAKS_TABLE_NAME)
                    .where({ id: streakId })
                    .andWhereRaw('COALESCE("gracePeriodDays", 0) - COALESCE("graceDaysUsed", 0) >= ?', [count])
                    .update({
                        graceDaysUsed: knexBuilder.raw('COALESCE("graceDaysUsed", 0) + ?', [count]),
                        updatedAt: now,
                    })
                    .toString();
                // eslint-disable-next-line no-await-in-loop
                const { rowCount } = await client.query(spendQuery);
                if (!rowCount) {
                    // The habit's own check-in spent it after the caller counted.
                    // eslint-disable-next-line no-await-in-loop
                    await client.query('ROLLBACK');
                    return undefined;
                }
            }

            if (days.length) {
                await client.query(DailyStreakDaysStore.toUpsertQuery(days, userId));
            }

            await client.query('COMMIT');
            return UserDailyStreaksStore.normalize(updated);
        } catch (err: any) {
            await client.query('ROLLBACK').catch((rollbackErr: Error) => {
                // A connection that cannot roll back must not go back to the pool mid-transaction.
                releaseError = rollbackErr;
            });
            throw err;
        } finally {
            client.release(releaseError);
        }
    }
}
