import KnexBuilder, { Knex } from 'knex';
// eslint-disable-next-line import/extensions, import/no-unresolved
import { getDbCountQueryString } from 'therr-js-utilities/db';
// eslint-disable-next-line import/extensions, import/no-unresolved
import formatSQLJoinAsJSON from 'therr-js-utilities/format-sql-join-as-json';
import BrandScopedStore, { BrandValue } from './BrandScopedStore';
import { IConnection } from './connection';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

// eslint-disable-next-line therr/no-direct-brand-scoped-table -- this is the sanctioned canonical reference
export const DIRECT_MESSAGES_TABLE_NAME = 'main.directMessages';

export interface ICreateDirectMessageParams {
    message: string;
    toUserId: string;
    fromUserId: string;
    isUnread: boolean;
    locale: string;
}

export interface IUpdateDirectMessageConditions {
    id: string;
}

export interface IUpdateDirectMessageParams {
    message: string;
    isUnread?: boolean;
}

export default class DirectMessagesStore extends BrandScopedStore {
    constructor(dbConnection: IConnection) {
        // Brand-scoped per docs/NICHE_APP_DATABASE_GUIDELINES.md.
        // Stays in 'shadow' for one release cycle alongside the other Phase 3 stores.
        super(dbConnection, DIRECT_MESSAGES_TABLE_NAME, 'shadow');
    }

    countRecords(brand: BrandValue, params) {
        this.assertBrand(brand);
        const queryString = getDbCountQueryString({
            queryBuilder: knexBuilder,
            tableName: DIRECT_MESSAGES_TABLE_NAME,
            params,
            defaultConditions: { [`${DIRECT_MESSAGES_TABLE_NAME}.brandVariation`]: brand },
        });

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    // eslint-disable-next-line default-param-last
    searchDirectMessages(brand: BrandValue, userId, conditions: any = {}, returning, shouldCheckReverse?: string) {
        this.assertBrand(brand);
        const offset = Number(conditions.pagination.itemsPerPage) * (Number(conditions.pagination.pageNumber) - 1);
        const limit = Number(conditions.pagination.itemsPerPage);

        // Allowlist prevents injection when filterBy comes from URL query params.
        const FILTER_COL_MAP: Record<string, string> = {
            fromUserId: '"fromUserId"',
            toUserId: '"toUserId"',
            isUnread: '"isUnread"',
            message: '"message"',
            locale: '"locale"',
        };

        // filterOperator is a user-controlled query param interpolated raw into the SQL
        // string (pg cannot parameter-bind an operator). Allowlist it the same way as the
        // column above — anything unrecognised falls back to '=' so an attacker can't smuggle
        // SQL through the operator slot (knex.raw only checks binding *count*, not content).
        const FILTER_OPERATOR_MAP: Record<string, string> = {
            '=': '=',
            '!=': '!=',
            '<>': '<>',
            '<': '<',
            '<=': '<=',
            '>': '>',
            '>=': '>=',
            like: 'LIKE',
            ilike: 'ILIKE',
        };

        let sql: string;
        let bindings: any[];

        if (conditions.filterBy && conditions.query) {
            const rawOperator = String(conditions.filterOperator || '=').toLowerCase();
            const pgOperator = FILTER_OPERATOR_MAP[rawOperator] || '=';
            const query = pgOperator === 'ILIKE' ? `%${conditions.query}%` : conditions.query;

            if (shouldCheckReverse === 'true' && conditions.filterBy === 'fromUserId') {
                // Bidirectional DM thread: messages I received from the other user + messages I sent them.
                // Explicit parenthesisation ensures each OR branch carries its own brand guard.
                sql = `
                    SELECT * FROM "main"."directMessages"
                    WHERE (
                        "brandVariation" = ?
                        AND "toUserId" = ?
                        AND "fromUserId" = ?
                    ) OR (
                        "brandVariation" = ?
                        AND "fromUserId" = ?
                        AND "toUserId" = ?
                    )
                    ORDER BY "updatedAt" DESC
                    LIMIT ${limit} OFFSET ${offset}
                `;
                bindings = [brand, userId, query, brand, userId, query];
            } else {
                const filterCol = FILTER_COL_MAP[conditions.filterBy];
                if (filterCol) {
                    sql = `
                        SELECT * FROM "main"."directMessages"
                        WHERE "brandVariation" = ?
                        AND "toUserId" = ?
                        AND ${filterCol} ${pgOperator} ?
                        ORDER BY "updatedAt" DESC
                        LIMIT ${limit} OFFSET ${offset}
                    `;
                    bindings = [brand, userId, query];
                } else {
                    sql = `
                        SELECT * FROM "main"."directMessages"
                        WHERE "brandVariation" = ?
                        AND "toUserId" = ?
                        ORDER BY "updatedAt" DESC
                        LIMIT ${limit} OFFSET ${offset}
                    `;
                    bindings = [brand, userId];
                }
            }
        } else {
            sql = `
                SELECT * FROM "main"."directMessages"
                WHERE "brandVariation" = ?
                ORDER BY "updatedAt" DESC
                LIMIT ${limit} OFFSET ${offset}
            `;
            bindings = [brand];
        }

        const native = knexBuilder.raw(sql, bindings).toSQL().toNative();
        return this.db.read.query(native.sql, native.bindings as any[]).then((response) => {
            const configuredResponse = formatSQLJoinAsJSON(response.rows, []);
            return configuredResponse;
        });
    }

    searchLatestDMs(brand: BrandValue, userId: string, conditions: any = {}) {
        this.assertBrand(brand);
        const offset = Number(conditions.pagination.itemsPerPage) * (Number(conditions.pagination.pageNumber) - 1);
        const limit = Number(conditions.pagination.itemsPerPage);
        // Brand filter is applied to BOTH the outer SELECT and the inner aggregate so a per-brand
        // thread is treated as distinct from the cross-brand thread between the same user pair.
        // Brand and userId are parameter-bound (not interpolated) to keep the no-string-concat
        // discipline consistent with the rest of the store, even though both values flow from
        // assertBrand-validated input and the gateway-set x-userid header. limit/offset are
        // coerced to Number so they're safe to embed numerically.
        const sql = `
        SELECT
            *
        FROM
            "main"."directMessages"
        WHERE "brandVariation" = ?
            AND ((least("fromUserId", "toUserId"), greatest("fromUserId", "toUserId")), "updatedAt")
        in(
            SELECT
                (least("fromUserId", "toUserId"), greatest("fromUserId", "toUserId")) AS users, max("updatedAt") AS "maxUpdated" FROM "main"."directMessages"
            WHERE "brandVariation" = ?
                AND ("fromUserId" = ?
                OR "toUserId" = ?)
        GROUP BY
            users
        ORDER BY
            "maxUpdated" DESC
        LIMIT ${limit}
        OFFSET ${offset})
        ORDER BY
            "updatedAt" DESC;
        `;
        const native = knexBuilder.raw(sql, [brand, brand, userId, userId]).toSQL().toNative();

        return this.db.read.query(native.sql, native.bindings as any[]).then((response) => response.rows);
    }

    /**
     * One message, only if it is in the requester's brand and the requester is one of its two
     * participants. Anything else — another brand's thread, someone else's conversation, a
     * missing id — reads as not found, so a reaction can never be attached to a DM the caller
     * cannot see.
     */
    getParticipantMessage(brand: BrandValue, directMessageId: string, userId: string) {
        this.assertBrand(brand);
        const sql = `
            SELECT "id", "fromUserId", "toUserId", "message" FROM "main"."directMessages"
            WHERE "id" = ?
                AND "brandVariation" = ?
                AND ("fromUserId" = ? OR "toUserId" = ?)
            LIMIT 1
        `;
        const native = knexBuilder.raw(sql, [directMessageId, brand, userId, userId]).toSQL().toNative();

        // The write pool: a message the sender's socket only just created may not have reached
        // the read replica yet, and reacting to it straight away is the normal case.
        return this.db.write.query(native.sql, native.bindings as any[])
            .then((response) => response.rows?.[0] as { id: string; fromUserId: string; toUserId: string; message: string } | undefined);
    }

    createDirectMessage(brand: BrandValue, params: ICreateDirectMessageParams) {
        const queryString = this.scopedInsert(brand, { ...params })
            .returning(['id', 'updatedAt'])
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }

    /**
     * Test account cleanup (DELETE /test-account-content, driven by users-service's
     * testAccountCleanupWorker). Only rows older than `createdBefore`, so a reviewer
     * mid-session keeps what they just sent. Unscoped by brand, like deleteByUserId.
     */
    deleteTestAccountContent(userId: string, createdBefore: Date): Promise<number> {
        const queryString = knexBuilder
            .from(DIRECT_MESSAGES_TABLE_NAME)
            .where({ fromUserId: userId })
            .andWhere('createdAt', '<', createdBefore)
            .delete()
            .toString();

        return this.db.write.query(queryString).then((response) => response.rowCount || 0);
    }

    /**
     * Deletes every direct message the user sent OR received, across all brands.
     *
     * Deliberately unscoped by brand. This only runs from the account-deletion fan-out,
     * by which point the identity row in main.users is already gone — scoping to the
     * requesting brand would strand the same user's messages under every other brand
     * they belonged to, which is the gap this closes rather than a case to preserve.
     *
     * Both sides of a thread are removed: a DM has no meaning to the surviving party
     * once the counterpart account no longer exists, and leaving the received half
     * behind would keep the deleted user's message content in the database.
     */
    deleteByUserId(userId: string) {
        const queryString = knexBuilder
            .from(DIRECT_MESSAGES_TABLE_NAME)
            .where({ fromUserId: userId })
            .orWhere({ toUserId: userId })
            .delete()
            .returning('id')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }
}
