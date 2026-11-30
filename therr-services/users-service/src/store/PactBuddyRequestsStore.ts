import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';
import {
    HABIT_GOALS_TABLE_NAME,
    PACT_BUDDY_REQUESTS_TABLE_NAME,
} from './tableNames';
import { PactBuddyRequestStatus } from '../utilities/pactBuddies';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export interface IPactBuddyRequestRow {
    id: string;
    userId: string;
    habitGoalId: string;
    /** Null only for an instant, between claiming the slot and creating the waiter's pact. */
    pactId: string | null;
    matchKey: string;
    status: PactBuddyRequestStatus;
    matchedUserId: string | null;
    matchedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    /** Present on the asker's own list. */
    habitGoalName?: string | null;
    habitGoalEmoji?: string | null;
}

/**
 * "Pair me with someone on this habit." See utilities/pactBuddies.ts for the rules and migration
 * 20261129000001_habits.pact_buddy_requests.js for why one waiting slot per habit.
 */
export default class PactBuddyRequestsStore {
    db: IConnection;

    constructor(dbConnection: IConnection) {
        this.db = dbConnection;
    }

    getById(id: string): Promise<IPactBuddyRequestRow | undefined> {
        const queryString = knexBuilder
            .from(PACT_BUDDY_REQUESTS_TABLE_NAME)
            .where({ id })
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows[0]);
    }

    /**
     * The habit's waiting slot, if anyone holds it. Read from the write pool: this is the read the
     * claim decides on, and a replica lagging behind a slot taken a moment ago would pair nobody.
     */
    getSearchingByMatchKey(matchKey: string): Promise<IPactBuddyRequestRow | undefined> {
        const queryString = knexBuilder
            .from(PACT_BUDDY_REQUESTS_TABLE_NAME)
            .where({ matchKey, status: 'searching' })
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /** What the asker is waiting on, newest first, with the habit each is for. */
    getSearchingByUser(userId: string): Promise<IPactBuddyRequestRow[]> {
        const queryString = knexBuilder
            .select([
                `${PACT_BUDDY_REQUESTS_TABLE_NAME}.*`,
                `${HABIT_GOALS_TABLE_NAME}.name as habitGoalName`,
                `${HABIT_GOALS_TABLE_NAME}.emoji as habitGoalEmoji`,
            ])
            .from(PACT_BUDDY_REQUESTS_TABLE_NAME)
            .leftJoin(HABIT_GOALS_TABLE_NAME, `${PACT_BUDDY_REQUESTS_TABLE_NAME}.habitGoalId`, `${HABIT_GOALS_TABLE_NAME}.id`)
            .where(`${PACT_BUDDY_REQUESTS_TABLE_NAME}.userId`, userId)
            .andWhere(`${PACT_BUDDY_REQUESTS_TABLE_NAME}.status`, 'searching')
            .orderBy(`${PACT_BUDDY_REQUESTS_TABLE_NAME}.createdAt`, 'desc')
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    countSearchingByUser(userId: string): Promise<number> {
        const queryString = knexBuilder
            .count('* as count')
            .from(PACT_BUDDY_REQUESTS_TABLE_NAME)
            .where({ userId, status: 'searching' })
            .toString();

        return this.db.write.query(queryString)
            .then((response) => parseInt(response.rows[0]?.count ?? '0', 10));
    }

    /**
     * Takes the habit's waiting slot. Undefined when someone else holds it — the partial unique index
     * refused the row — which the caller answers by pairing with whoever does.
     */
    claimSlot(userId: string, habitGoalId: string, matchKey: string): Promise<IPactBuddyRequestRow | undefined> {
        const queryString = knexBuilder.raw(
            `INSERT INTO ${PACT_BUDDY_REQUESTS_TABLE_NAME} ("userId", "habitGoalId", "matchKey", "status")`
            + ' VALUES (?, ?, ?, \'searching\')'
            + ' ON CONFLICT ("matchKey") WHERE "status" = \'searching\' DO NOTHING'
            + ' RETURNING *',
            [userId, habitGoalId, matchKey],
        ).toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /** Attaches the waiter's pact to the slot they just claimed. */
    attachPact(id: string, pactId: string): Promise<IPactBuddyRequestRow | undefined> {
        const queryString = knexBuilder
            .where({ id, status: 'searching' })
            .update({ pactId, updatedAt: new Date() })
            .into(PACT_BUDDY_REQUESTS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /**
     * Pairs the slot with `matchedUserId`. Conditional on the slot still searching, so two newcomers
     * racing for one waiter pair exactly once; the loser gets undefined back and goes round again.
     */
    claimMatch(id: string, matchedUserId: string): Promise<IPactBuddyRequestRow | undefined> {
        const now = new Date();
        const queryString = knexBuilder
            .where({ id, status: 'searching' })
            .whereNotNull('pactId')
            .update({
                status: 'matched',
                matchedUserId,
                matchedAt: now,
                updatedAt: now,
            })
            .into(PACT_BUDDY_REQUESTS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /** Puts a claimed match back, when seating the newcomer failed after the claim. */
    revertMatch(id: string): Promise<IPactBuddyRequestRow | undefined> {
        const queryString = knexBuilder
            .where({ id, status: 'matched' })
            .update({
                status: 'searching',
                matchedUserId: null,
                matchedAt: null,
                updatedAt: new Date(),
            })
            .into(PACT_BUDDY_REQUESTS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /** The newcomer's own record of the pairing. History only; nothing decides on it. */
    createMatched(params: {
        userId: string;
        habitGoalId: string;
        pactId: string;
        matchKey: string;
        matchedUserId: string;
    }): Promise<IPactBuddyRequestRow | undefined> {
        const now = new Date();
        const queryString = knexBuilder
            .insert({
                ...params,
                status: 'matched',
                matchedAt: now,
            })
            .into(PACT_BUDDY_REQUESTS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /**
     * Ends a searching row: `cancelled` by its owner, `expired` when the next arrival found it dead.
     * Conditional on it still searching, so it never undoes a pairing that landed first.
     */
    endSearching(id: string, status: Extract<PactBuddyRequestStatus, 'cancelled' | 'expired'>): Promise<IPactBuddyRequestRow | undefined> {
        const queryString = knexBuilder
            .where({ id, status: 'searching' })
            .update({ status, updatedAt: new Date() })
            .into(PACT_BUDDY_REQUESTS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /** Removes a claim whose pact could not be created, so the slot is free at once. */
    deleteUnattached(id: string): Promise<void> {
        const queryString = knexBuilder
            .where({ id, status: 'searching' })
            .whereNull('pactId')
            .delete()
            .from(PACT_BUDDY_REQUESTS_TABLE_NAME)
            .toString();

        return this.db.write.query(queryString).then(() => undefined);
    }
}
