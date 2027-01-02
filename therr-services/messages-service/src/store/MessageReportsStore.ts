import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export const MESSAGE_REPORTS_TABLE_NAME = 'main.messageReports';

export const MESSAGE_REPORT_REASONS = ['spam', 'scam', 'offensive', 'other'] as const;

export type MessageReportKind = 'direct' | 'forum';

export interface ICreateMessageReportParams {
    kind: MessageReportKind;
    messageId: string;
    reportedUserId: string;
    reportedByUserId: string;
    reason?: string;
    messageText: string;
}

/**
 * Reports against single messages. One row per (message, reporter).
 *
 * Not a BrandScopedStore: the handlers read the message back under the caller's brand before they
 * write a row (see the migration, 20270102000001_main.messageReports.js).
 */
export default class MessageReportsStore {
    db: IConnection;

    constructor(dbConnection: IConnection) {
        this.db = dbConnection;
    }

    /** Records the report. A repeat is a no-op. Resolves to whether a new row was written. */
    create(params: ICreateMessageReportParams): Promise<boolean> {
        const queryString = knexBuilder
            .insert({ ...params, reason: params.reason || null })
            .into(MESSAGE_REPORTS_TABLE_NAME)
            .onConflict(['messageId', 'reportedByUserId'])
            .ignore();
        const native = queryString.toSQL().toNative();

        return this.db.write.query(native.sql, native.bindings as any[])
            .then((response) => (response.rowCount || 0) > 0);
    }

    /** Both sides: the reports this person filed, and the copies of messages they wrote. */
    deleteByUserId(userId: string): Promise<number> {
        const queryString = knexBuilder
            .from(MESSAGE_REPORTS_TABLE_NAME)
            .where({ reportedByUserId: userId })
            .orWhere({ reportedUserId: userId })
            .delete()
            .toString();

        return this.db.write.query(queryString).then((response) => response.rowCount || 0);
    }
}
