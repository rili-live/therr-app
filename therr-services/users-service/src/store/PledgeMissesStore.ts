import KnexBuilder, { Knex } from 'knex';
import { PledgeCharityKey } from 'therr-js-utilities/constants';
import { IConnection } from './connection';
import { PLEDGE_MISSES_TABLE_NAME } from './tableNames';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export interface ICreatePledgeMissParams {
    pactId: string;
    userId: string;
    weekStart: string; // YYYY-MM-DD, a Monday in the member's own zone
    amount: number;
    charityKey: PledgeCharityKey;
}

export interface IPledgeMissRow extends ICreatePledgeMissParams {
    id: string;
    honouredAt: string | Date | null;
    createdAt: string | Date;
}

/**
 * Missed pledge weeks (`habits.pledge_misses`): one row per member per missed week, and whether
 * they said they gave. See the table migration for why this is not a pact activity.
 */
export default class PledgeMissesStore {
    db: IConnection;

    constructor(dbConnection: IConnection) {
        this.db = dbConnection;
    }

    /** Record a miss. A repeat for the same week inserts nothing and keeps the first snapshot. */
    create(params: ICreatePledgeMissParams): Promise<IPledgeMissRow | undefined> {
        const queryString = knexBuilder
            .insert(params)
            .into(PLEDGE_MISSES_TABLE_NAME)
            .onConflict(['pactId', 'userId', 'weekStart'])
            .ignore()
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /** Every member's misses on a pact for weeks starting on or after `sinceDate`, newest first. */
    getRecentByPact(pactId: string, sinceDate: string): Promise<IPledgeMissRow[]> {
        const queryString = knexBuilder
            .from(PLEDGE_MISSES_TABLE_NAME)
            .where({ pactId })
            .andWhere('weekStart', '>=', sinceDate)
            .orderBy('weekStart', 'desc')
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    /**
     * "Done, I gave". Keyed by the caller's own id, so nobody can answer for a partner. Repeating
     * it keeps the first timestamp. Undefined when no miss was recorded for that week.
     */
    honour(pactId: string, userId: string, weekStart: string): Promise<IPledgeMissRow | undefined> {
        const queryString = knexBuilder
            .where({ pactId, userId, weekStart })
            .update({ honouredAt: knexBuilder.raw('COALESCE("honouredAt", now())') })
            .into(PLEDGE_MISSES_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }
}
