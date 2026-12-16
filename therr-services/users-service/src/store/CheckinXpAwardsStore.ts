import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';
import { CHECKIN_XP_AWARDS_TABLE_NAME } from './tableNames';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

// 'checkin':      base XP for a habit's first completion on a day (periodKey = that habit day)
// 'open-pact':    the open-pact bonus on that completion (periodKey = that habit day)
// 'weekly-quota': the cadence bonus for meeting a weekly quota (periodKey = the week's Monday)
// 'proof':        the bonus for a note and/or photo on that day's check-in (periodKey = that habit
//                 day). Unlike the others it can rise (a note now, a photo later), so it is claimed
//                 with `claimUpTo`, and `xp` holds the total paid so far (#3514).
export type CheckinXpAwardKind = 'checkin' | 'open-pact' | 'weekly-quota' | 'proof';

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

    /**
     * Raise an award to `params.xp` and resolve the XP not paid before, which is what the caller
     * should pay now. Zero when this (user, habit, kind, period) was already paid as much or more.
     *
     * For an award that grows over several saves: proof XP is 5 for a note, 10 for a photo and 15
     * for both, and proof usually arrives after the one-tap check-in. The row outlives the
     * check-in, so check-in → undo → check-in with the same proof pays nothing the second time
     * (#3514), and removing a photo and attaching it again pays nothing either.
     *
     * Two statements, each safe under concurrent saves. The insert pays the whole amount to the one
     * caller whose row is new. Otherwise the raise locks the row (`FOR UPDATE`), so a second writer
     * re-reads the first one's total and the two can't both pay the same difference.
     *
     * `paidBeforeLedgerXp` is what was already paid for this award before it had a ledger row, and
     * it only counts when the row is new. Proof XP used to be tracked on the check-in itself
     * (`habit_checkins.proofXpAwarded`), so a check-in saved before this shipped and saved again
     * after it would otherwise be paid its proof twice.
     */
    claimUpTo(params: IClaimCheckinXpParams, paidBeforeLedgerXp = 0): Promise<number> {
        const totalXp = Math.round(params.xp);
        if (!(totalXp > 0)) {
            return Promise.resolve(0);
        }

        return this.claim({ ...params, xp: totalXp }).then((inserted) => {
            if (inserted) {
                return Math.max(0, totalXp - (Number(paidBeforeLedgerXp) || 0));
            }

            const raiseQuery = knexBuilder.raw(
                `UPDATE ${CHECKIN_XP_AWARDS_TABLE_NAME} AS a
                SET "xp" = ?, "checkinId" = COALESCE(?::uuid, a."checkinId")
                FROM (
                    SELECT id, "xp" AS "previousXp"
                    FROM ${CHECKIN_XP_AWARDS_TABLE_NAME}
                    WHERE "userId" = ?::uuid AND "habitGoalId" = ?::uuid AND "kind" = ? AND "periodKey" = ?
                    FOR UPDATE
                ) AS prev
                WHERE a.id = prev.id
                    AND a."xp" < ?
                RETURNING (? - prev."previousXp")::int AS "earnedXp"`,
                [
                    totalXp,
                    params.checkinId || null,
                    params.userId,
                    params.habitGoalId,
                    params.kind,
                    params.periodKey,
                    totalXp,
                    totalXp,
                ],
            ).toString();

            return this.db.write.query(raiseQuery)
                .then((response) => Math.max(0, Number(response.rows[0]?.earnedXp) || 0));
        });
    }
}
