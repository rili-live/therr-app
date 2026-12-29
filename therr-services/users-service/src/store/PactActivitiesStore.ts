import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';
import { PACT_ACTIVITIES_TABLE_NAME } from './tableNames';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export type PactActivityType =
    | 'checkin_completed'
    | 'checkin_skipped'
    | 'reaction_added'
    | 'celebration_sent'
    | 'encouragement_sent'
    | 'streak_milestone'
    | 'streak_broken'
    | 'partner_joined'
    | 'pact_started'
    | 'pact_completed';

export interface ICreatePactActivityParams {
    pactId: string;
    userId: string;
    targetUserId?: string;
    activityType: PactActivityType;
    checkinId?: string;
    data?: object;
}

export default class PactActivitiesStore {
    db: IConnection;

    constructor(dbConnection: IConnection) {
        this.db = dbConnection;
    }

    create(params: ICreatePactActivityParams) {
        const queryString = knexBuilder
            .insert({
                ...params,
                data: params.data ? JSON.stringify(params.data) : null,
            })
            .into(PACT_ACTIVITIES_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /**
     * Records a cheer, or answers undefined when this sender already cheered this member of the pact
     * on `localDate`. The id is derived from those four values, so the primary key is what refuses the
     * second of two simultaneous taps.
     */
    createCheer({
        pactId, userId, targetUserId, localDate,
    }: {
        pactId: string; userId: string; targetUserId: string; localDate: string;
    }) {
        const cheerKey = ['encouragement_sent', pactId, userId, targetUserId, localDate].join(':').toLowerCase();
        const queryString = knexBuilder
            .insert({
                id: knexBuilder.raw('md5(?)::uuid', [cheerKey]),
                pactId,
                userId,
                targetUserId,
                activityType: 'encouragement_sent',
                data: JSON.stringify({ localDate }),
            })
            .into(PACT_ACTIVITIES_TABLE_NAME)
            .onConflict('id')
            .ignore()
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /** Who `userId` cheered in this pact on `localDate` (their own calendar day). */
    getCheeredUserIds(pactId: string, userId: string, localDate: string): Promise<string[]> {
        const queryString = knexBuilder
            .select('targetUserId')
            .from(PACT_ACTIVITIES_TABLE_NAME)
            .where({ pactId, userId, activityType: 'encouragement_sent' })
            .whereRaw('data->>\'localDate\' = ?', [localDate])
            .toString();

        return this.db.read.query(queryString)
            .then((response) => response.rows.map((row: { targetUserId: string }) => row.targetUserId));
    }

    deleteById(id: string) {
        const queryString = knexBuilder
            .delete()
            .from(PACT_ACTIVITIES_TABLE_NAME)
            .where({ id })
            .toString();

        return this.db.write.query(queryString).then((response) => response.rowCount);
    }

    getByPactId(pactId: string, limit = 50, offset = 0) {
        const queryString = knexBuilder
            .from(PACT_ACTIVITIES_TABLE_NAME)
            .where({ pactId })
            .orderBy('createdAt', 'desc')
            .limit(limit)
            .offset(offset)
            .toString();

        return this.db.read.query(queryString)
            .then((response) => response.rows);
    }
}
