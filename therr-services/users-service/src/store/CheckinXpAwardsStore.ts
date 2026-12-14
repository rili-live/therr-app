import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';
import { CHECKIN_XP_AWARDS_TABLE_NAME } from './tableNames';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

// 'checkin':      base XP for a habit's first completion on a day (periodKey = that habit day)
// 'open-pact':    the open-pact bonus on that completion (periodKey = that habit day)
// 'weekly-quota': the cadence bonus for meeting a weekly quota (periodKey = the week's Monday)
export type CheckinXpAwardKind = 'checkin' | 'open-pact' | 'weekly-quota';

export interface IClaimCheckinXpParams {
    userId: string;
    habitGoalId: string;
    brandVariation: string;
    kind: CheckinXpAwardKind;
    periodKey: string;
    checkinId?: string;
    xp: number;
}

/**
 * The check-in XP ledger (`habits.checkin_xp_awards`). See migration 20261213000001 for why an
 * award is written before it is paid (#3482).
 */
export default class CheckinXpAwardsStore {
    db: IConnection;

    constructor(dbConnection: IConnection) {
        this.db = dbConnection;
    }

    /**
     * Record an award. False when this (user, habit, kind, period) already has one (a check-in
     * redone after an undo, a retry, or another device got there first), and the caller must pay
     * nothing.
     */
    claim(params: IClaimCheckinXpParams): Promise<boolean> {
        const queryString = knexBuilder.raw(
            `INSERT INTO ${CHECKIN_XP_AWARDS_TABLE_NAME}
                ("userId", "habitGoalId", "brandVariation", "kind", "periodKey", "checkinId", "xp")
             VALUES (?::uuid, ?::uuid, ?, ?, ?, ?::uuid, ?)
             ON CONFLICT ("userId", "habitGoalId", "kind", "periodKey") DO NOTHING
             RETURNING "id"`,
            [
                params.userId,
                params.habitGoalId,
                params.brandVariation,
                params.kind,
                params.periodKey,
                params.checkinId || null,
                Math.round(params.xp),
            ],
        ).toString();

        return this.db.write.query(queryString).then((response) => !!response.rows[0]);
    }
}
