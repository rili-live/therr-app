import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';
import { PACT_STREAK_DAYS_TABLE_NAME } from './tableNames';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export interface ICreatePactStreakDayParams {
    pactId: string;
    streakDate: string; // YYYY-MM-DD
    activeMemberCount: number;
    completedCount: number;
    /** Absent when the day does not move the pact's streak. */
    previousStreak?: IPreviousPactStreak;
}

/** Postgres `undefined_column`. */
const PG_UNDEFINED_COLUMN = '42703';

/** A pact's shared streak before a day was credited, for `HabitCheckinsStore.undo` to put back. */
export interface IPreviousPactStreak {
    currentPactStreak: number;
    longestPactStreak: number;
    lastPactStreakDate: string | null;
}

/**
 * The per-day majority ledger (`habits.pact_streak_days`) — one row per pact per day the
 * pact's active members hit their majority threshold. See the table migration for why this
 * ledger backs both the shared pact streak and individual streak protection.
 */
export default class PactStreakDaysStore {
    db: IConnection;

    constructor(dbConnection: IConnection) {
        this.db = dbConnection;
    }

    /**
     * Credit a day for a pact. Idempotent: the UNIQUE (pactId, streakDate) means a repeat
     * credit — a second check-in the same day, a retry — inserts nothing and returns
     * undefined, which is exactly the signal the caller needs to decide whether *this* was
     * the check-in that first won the day (and so should advance the shared streak).
     */
    create({ previousStreak, ...params }: ICreatePactStreakDayParams) {
        const insert = (row: object) => this.db.write.query(knexBuilder
            .insert(row)
            .into(PACT_STREAK_DAYS_TABLE_NAME)
            .onConflict(['pactId', 'streakDate'])
            .ignore()
            .returning('*')
            .toString()).then((response) => response.rows[0]);

        if (!previousStreak) {
            return insert(params);
        }
        return insert({ ...params, previousStreak: JSON.stringify(previousStreak) }).catch((err: any) => {
            // Migrations run after the rollout. Until then the day is credited but can't be undone.
            if (err?.code !== PG_UNDEFINED_COLUMN) {
                throw err;
            }
            return insert(params);
        });
    }

    getByPactAndDate(pactId: string, streakDate: string) {
        const queryString = knexBuilder
            .from(PACT_STREAK_DAYS_TABLE_NAME)
            .where({ pactId, streakDate })
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows[0]);
    }

    /**
     * The distinct days these pacts have won, **inclusive** of both endpoints — what a
     * weekly-quota cadence needs to decide whether a closed week met its target.
     *
     * Dates rather than a count: a count can't say which week a day fell in, or whether the day was
     * excused already. The caller folds them into a quota's completions or a daily habit's excused days.
     */
    getCreditedDatesForPacts(pactIds: string[], startDate: string, endDate: string): Promise<Set<string>> {
        if (!pactIds.length) {
            return Promise.resolve(new Set<string>());
        }

        const queryString = knexBuilder
            .distinct(knexBuilder.raw('"streakDate"::text AS "streakDate"'))
            .from(PACT_STREAK_DAYS_TABLE_NAME)
            .whereIn('pactId', pactIds)
            .andWhere('streakDate', '>=', startDate)
            .andWhere('streakDate', '<=', endDate)
            .toString();

        return this.db.read.query(queryString).then((response) => new Set<string>(
            response.rows.map((row: any) => String(row.streakDate).slice(0, 10)),
        ));
    }

    /** `getCreditedDatesForPacts`, kept apart by pact, for callers that judge many people at once. */
    getCreditedDatesByPact(pactIds: string[], startDate: string, endDate: string): Promise<Record<string, string[]>> {
        if (!pactIds.length) {
            return Promise.resolve({});
        }

        const queryString = knexBuilder
            .select('pactId', knexBuilder.raw('"streakDate"::text AS "streakDate"'))
            .from(PACT_STREAK_DAYS_TABLE_NAME)
            .whereIn('pactId', pactIds)
            .andWhere('streakDate', '>=', startDate)
            .andWhere('streakDate', '<=', endDate)
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows.reduce(
            (acc: Record<string, string[]>, row: any) => {
                acc[row.pactId] = acc[row.pactId] || [];
                acc[row.pactId].push(String(row.streakDate).slice(0, 10));
                return acc;
            },
            {},
        ));
    }
}
