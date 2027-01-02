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
        return this.createOnce(['encouragement_sent', pactId, userId, targetUserId, localDate], {
            pactId,
            userId,
            targetUserId,
            activityType: 'encouragement_sent',
            data: { localDate },
        });
    }

    /**
     * Records a celebration of one member's habit day, or answers undefined when this sender already
     * celebrated it. Keyed on the day and not the check-in's id, because an undone check-in is deleted and
     * the next one gets a new id. The pact is left out, because one check-in can count in several pacts.
     */
    createCelebration({ habitGoalId, scheduledDate, ...params }: {
        pactId: string;
        userId: string;
        targetUserId: string;
        checkinId: string;
        habitGoalId: string;
        scheduledDate: string; // YYYY-MM-DD
        data?: object;
    }) {
        return this.createOnce(['celebration_sent', params.userId, params.targetUserId, habitGoalId, scheduledDate], {
            ...params,
            activityType: 'celebration_sent',
        });
    }

    /** Inserts under an id derived from `keyParts`; undefined when that id is already taken. */
    private createOnce(keyParts: string[], params: ICreatePactActivityParams) {
        const queryString = knexBuilder
            .insert({
                ...params,
                id: knexBuilder.raw('md5(?)::uuid', [keyParts.join(':').toLowerCase()]),
                data: params.data ? JSON.stringify(params.data) : null,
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
