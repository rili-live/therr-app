import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';
import { SOCIAL_SYNCS_TABLE_NAME } from './tableNames';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export interface ICreateOrUpdateParams {
    userId: string;
    platform: string;
    platformUsername?: string;
    platformUserId?: string;
    link: string;
    displayName?: string;
    followerCount?: string;
    customIconFilename?: string;
    updatedAt?: string;
}

export interface ICreateOrUpdateResult {
    rows: any[];
    failures: { platform: string; error: Error }[];
}

/**
 * The statements that upsert one platform's row: an optional delete of a row holding the same link
 * under a different platformUserId, then the upsert on (userId, platformUserId). Exported for tests.
 */
export const buildUpsertQueries = (record: Omit<ICreateOrUpdateParams, 'updatedAt'> & { updatedAt: Date }): string[] => {
    const queryStrings: string[] = [];

    if (record.link) {
        queryStrings.push(knexBuilder.delete()
            .from(SOCIAL_SYNCS_TABLE_NAME)
            .where({ userId: record.userId, link: record.link })
            .andWhereRaw('"platformUserId" IS DISTINCT FROM ?', [record.platformUserId ?? null])
            .toString());
    }

    queryStrings.push(knexBuilder.insert(record)
        .into(SOCIAL_SYNCS_TABLE_NAME)
        .onConflict(['userId', 'platformUserId'])
        .merge()
        .returning('*')
        .toString());

    return queryStrings;
};

export default class SocialSyncsStore {
    db: IConnection;

    constructor(dbConnection) {
        this.db = dbConnection;
    }

    /**
     * Upserts one row per platform. `main.socialSyncs` carries two unique keys, (userId, platformUserId)
     * and (userId, link), and the upsert can only name one of them. The same public profile can arrive
     * under two platform ids (`instagram` and `facebook-instagram` both link to instagram.com/<username>),
     * so a row for that link under another platformUserId is deleted first, in the same transaction:
     * the newest sync of a profile wins, and the user keeps one row per (userId, link). Without this the
     * insert hits socialsyncs_userid_link_unique and the request 500s (#3520).
     *
     * The schema is left as it is: both Cloud Function repos read and write this table
     * (docs/CROSS_REPO_INTEGRATION.md).
     *
     * Each platform is written in its own transaction, so one failing row no longer discards the others.
     * Failures are returned rather than thrown.
     */
    async createOrUpdateSyncs(params: ICreateOrUpdateParams[]): Promise<ICreateOrUpdateResult> {
        const result: ICreateOrUpdateResult = { rows: [], failures: [] };

        // eslint-disable-next-line no-restricted-syntax
        for (const socialSync of params) {
            const record = { ...socialSync, updatedAt: new Date() };
            const queryStrings = buildUpsertQueries(record);
            let client;
            try {
                // eslint-disable-next-line no-await-in-loop
                client = await this.db.write.connect();
                // eslint-disable-next-line no-await-in-loop
                await client.query('BEGIN');
                let response;
                // eslint-disable-next-line no-restricted-syntax
                for (const queryString of queryStrings) {
                    // eslint-disable-next-line no-await-in-loop
                    response = await client.query(queryString);
                }
                // eslint-disable-next-line no-await-in-loop
                await client.query('COMMIT');
                result.rows.push(...(response?.rows || []));
            } catch (error: any) {
                if (client) {
                    // eslint-disable-next-line no-await-in-loop
                    await client.query('ROLLBACK').catch(() => undefined);
                }
                result.failures.push({ platform: socialSync.platform, error });
            } finally {
                if (client) {
                    client.release();
                }
            }
        }

        return result;
    }

    getSyncs(userId: string) {
        const queryString = knexBuilder.select('*')
            .from(SOCIAL_SYNCS_TABLE_NAME)
            .where({ userId })
            .orderBy('updatedAt')
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    deleteSync(userId: string, platform: string) {
        const queryString = knexBuilder.delete()
            .from(SOCIAL_SYNCS_TABLE_NAME)
            .where({ userId, platform })
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }
}
