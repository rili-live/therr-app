import KnexBuilder, { Knex } from 'knex';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { IConnection } from './connection';
import { PACT_LINK_SEATS_TABLE_NAME } from './tableNames';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export interface IPactLinkSeatRow {
    id: string;
    pactId: string;
    token: string;
    expiresAt: Date;
    claimedAt: Date | null;
    /** NULL while unclaimed, and again if the claimer deletes their account. Read `claimedAt` for "spent". */
    claimedByUserId: string | null;
    /** Who shared it, when they have handed the pact over since. Otherwise the pact's host did. */
    invitedByUserId?: string | null;
    /** Who shared the link last. Missing until the migration that adds the column has run. */
    sentByUserId?: string | null;
}

/**
 * Pact seats reserved by a share link, before anyone has claimed them. See migration
 * 20261223000001_habits.pact_link_seats.js for why these are not pact_members rows.
 */
export default class PactLinkSeatsStore {
    db: IConnection;

    constructor(dbConnection: IConnection) {
        this.db = dbConnection;
    }

    getByToken(token: string): Promise<IPactLinkSeatRow | undefined> {
        const queryString = knexBuilder
            .from(PACT_LINK_SEATS_TABLE_NAME)
            .where({ token })
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows[0]);
    }

    /** The pact's unclaimed seat, if its link still works. */
    getOpenByPactId(pactId: string): Promise<IPactLinkSeatRow | undefined> {
        const queryString = knexBuilder
            .from(PACT_LINK_SEATS_TABLE_NAME)
            .where({ pactId })
            .whereNull('claimedAt')
            .andWhere('expiresAt', '>', new Date())
            .limit(1)
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows[0]);
    }

    /**
     * The pact's one unclaimed seat, created if it has none. A pact that already has one keeps its
     * token and gets the later expiry, so sharing again revives a link already sent rather than
     * killing it. `wasCreated` tells a new seat from a repeat (`xmax` is 0 only on a fresh insert).
     */
    reserve(
        pactId: string,
        token: string,
        expiresAt: Date,
        sharedByUserId: string,
    ): Promise<IPactLinkSeatRow & { wasCreated: boolean }> {
        const queryString = knexBuilder
            .insert({ pactId, token, expiresAt })
            .into(PACT_LINK_SEATS_TABLE_NAME)
            .onConflict(knexBuilder.raw('("pactId") WHERE "claimedAt" IS NULL') as any)
            .merge({ expiresAt, updatedAt: new Date() })
            .returning(['*', knexBuilder.raw('(xmax = 0) AS "wasCreated"')] as any)
            .toString();

        return this.db.write.query(queryString).then(async (response) => {
            const seat = response.rows[0];
            if (seat && 'sentByUserId' in seat && seat.sentByUserId !== sharedByUserId) {
                await this.setSentBy(seat.id, sharedByUserId);
            }
            return seat;
        });
    }

    /**
     * Notes who shared the link last: a new host who shares the former host's link again is the one who
     * sent it (#3928). Apart from the insert because new pods serve traffic before the migration that adds
     * the column has run. Never throws: only the name in a reminder hangs on it, not the link.
     */
    private setSentBy(id: string, sentByUserId: string): Promise<unknown> {
        const queryString = knexBuilder
            .where({ id })
            .whereNull('claimedAt')
            .update({ sentByUserId })
            .into(PACT_LINK_SEATS_TABLE_NAME)
            .toString();

        return this.db.write.query(queryString).catch((err) => logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Failed to note who shared a pact link'],
            traceArgs: { 'error.message': err?.message, 'pactLinkSeat.id': id },
        }));
    }

    /** Takes the seat for `userId`, or returns undefined when someone else already has or it expired. */
    claim(id: string, userId: string): Promise<IPactLinkSeatRow | undefined> {
        const now = new Date();
        const queryString = knexBuilder
            .where({ id })
            .whereNull('claimedAt')
            .andWhere('expiresAt', '>', now)
            .update({ claimedAt: now, claimedByUserId: userId, updatedAt: now })
            .into(PACT_LINK_SEATS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /** Undoes `claim` when the member row could not be written, so the link still works. */
    release(id: string, userId: string): Promise<IPactLinkSeatRow | undefined> {
        const queryString = knexBuilder
            .where({ id, claimedByUserId: userId })
            .update({ claimedAt: null, claimedByUserId: null, updatedAt: new Date() })
            .into(PACT_LINK_SEATS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }
}
