import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export const DIRECT_MESSAGE_REACTIONS_TABLE_NAME = 'main.directMessageReactions';

export interface IDirectMessageReactionRow {
    directMessageId: string;
    userId: string;
    emoji: string;
}

/**
 * One row per (direct message, reacting user): that user's emoji on that message.
 *
 * Not a BrandScopedStore: rows are always reached through a directMessageId, and the message
 * carries the brand (see the migration, 20261203000001_main.directMessageReactions.js). Callers
 * must read the message back under the requester's brand before writing here.
 */
export default class DirectMessageReactionsStore {
    db: IConnection;

    constructor(dbConnection: IConnection) {
        this.db = dbConnection;
    }

    /** Every reaction on the given messages, oldest first, so chips keep first-reacted order. */
    getByMessageIds(directMessageIds: string[]): Promise<IDirectMessageReactionRow[]> {
        if (!directMessageIds.length) {
            return Promise.resolve([]);
        }

        const queryString = knexBuilder
            .select(['directMessageId', 'userId', 'emoji'])
            .from(DIRECT_MESSAGE_REACTIONS_TABLE_NAME)
            .whereIn('directMessageId', directMessageIds)
            .orderBy('createdAt', 'asc')
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows || []);
    }

    /**
     * Reads one message's reactions from the write pool, for the response to a write: a replica
     * that has not caught up would hand back the state from before the caller's own change.
     */
    getByMessageIdFromPrimary(directMessageId: string): Promise<IDirectMessageReactionRow[]> {
        const queryString = knexBuilder
            .select(['directMessageId', 'userId', 'emoji'])
            .from(DIRECT_MESSAGE_REACTIONS_TABLE_NAME)
            .where({ directMessageId })
            .orderBy('createdAt', 'asc')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows || []);
    }

    /** Sets, or replaces, the caller's one reaction on a message. */
    setReaction(directMessageId: string, userId: string, emoji: string): Promise<IDirectMessageReactionRow | undefined> {
        const queryString = knexBuilder
            .insert({ directMessageId, userId, emoji })
            .into(DIRECT_MESSAGE_REACTIONS_TABLE_NAME)
            .onConflict(['directMessageId', 'userId'])
            .merge({ emoji, updatedAt: knexBuilder.raw('NOW()') })
            .returning(['directMessageId', 'userId', 'emoji'])
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows?.[0]);
    }

    clearReaction(directMessageId: string, userId: string): Promise<number> {
        const queryString = knexBuilder
            .from(DIRECT_MESSAGE_REACTIONS_TABLE_NAME)
            .where({ directMessageId, userId })
            .delete()
            .toString();

        return this.db.write.query(queryString).then((response) => response.rowCount || 0);
    }

    /**
     * Account deletion. Reactions on the user's own messages already went with those messages
     * (FK cascade); this clears the reactions they left on other people's.
     */
    deleteByUserId(userId: string): Promise<number> {
        const queryString = knexBuilder
            .from(DIRECT_MESSAGE_REACTIONS_TABLE_NAME)
            .where({ userId })
            .delete()
            .toString();

        return this.db.write.query(queryString).then((response) => response.rowCount || 0);
    }
}
