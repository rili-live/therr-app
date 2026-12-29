/* eslint-disable quotes, max-len */
/**
 * main.socialSyncs has two unique keys, (userId, platformUserId) and (userId, link). The upsert names
 * the first, so a row holding the same link under another platformUserId must be removed first or the
 * insert fails on socialsyncs_userid_link_unique and the whole request 500s (#3520).
 */
import { expect } from 'chai';
import sinon from 'sinon';
import SocialSyncsStore, { buildUpsertQueries } from '../../src/store/SocialSyncsStore';

const updatedAt = new Date('2026-12-17T00:00:00.000Z');

const igRecord = {
    userId: 'user-1',
    platform: 'facebook-instagram',
    platformUsername: 'jane',
    platformUserId: 'ig-business-1',
    link: 'https://instagram.com/jane',
};

const buildMockConnection = (failOn?: (sql: string) => boolean) => {
    const clientQuery = sinon.stub().callsFake((sql: string) => {
        if (failOn && failOn(sql)) {
            return Promise.reject(new Error('duplicate key value violates unique constraint'));
        }
        return Promise.resolve({ rows: sql.startsWith('insert') ? [{ id: 'row', sql }] : [], rowCount: 1 });
    });
    const release = sinon.stub();
    const connect = sinon.stub().resolves({
        query: clientQuery, release, on: sinon.stub(), removeListener: sinon.stub(),
    });
    return {
        connection: { read: { query: sinon.stub() } as any, write: { connect } as any },
        clientQuery,
        release,
        connect,
    };
};

describe('SocialSyncsStore', () => {
    describe('buildUpsertQueries', () => {
        it('deletes a row with the same link under another platformUserId, then upserts on (userId, platformUserId)', () => {
            const [deleteSql, upsertSql] = buildUpsertQueries({ ...igRecord, updatedAt });

            expect(deleteSql).to.equal(`delete from "main"."socialSyncs" where "userId" = 'user-1' and "link" = 'https://instagram.com/jane' and "platformUserId" IS DISTINCT FROM 'ig-business-1'`);
            expect(upsertSql).to.match(/^insert into "main"."socialSyncs" /);
            expect(upsertSql).to.contain(`on conflict ("userId", "platformUserId") do update set`);
            expect(upsertSql).to.match(/returning \*$/);
        });

        it('skips the delete when there is no link (NULL never conflicts)', () => {
            const queries = buildUpsertQueries({ ...igRecord, link: undefined as any, updatedAt });

            expect(queries).to.have.length(1);
            expect(queries[0]).to.match(/^insert into/);
        });
    });

    describe('createOrUpdateSyncs', () => {
        it('runs the delete and the upsert in one transaction per platform', async () => {
            const { connection, clientQuery, release } = buildMockConnection();
            const store = new SocialSyncsStore(connection);

            const result = await store.createOrUpdateSyncs([igRecord]);

            const statements = clientQuery.args.map((args) => args[0].split(' ')[0]);
            expect(statements).to.deep.equal(['BEGIN', 'delete', 'insert', 'COMMIT']);
            expect(result.rows).to.have.length(1);
            expect(result.failures).to.deep.equal([]);
            expect(release.calledOnce).to.equal(true);
        });

        it('keeps the other platforms when one platform fails, and reports the failure', async () => {
            const twitterRecord = {
                userId: 'user-1',
                platform: 'twitter',
                platformUsername: 'jane',
                platformUserId: 'tw-1',
                link: 'https://twitter.com/jane',
            };
            const { connection, clientQuery, release } = buildMockConnection((sql) => sql.startsWith('insert') && sql.includes('ig-business-1'));
            const store = new SocialSyncsStore(connection);

            const result = await store.createOrUpdateSyncs([igRecord, twitterRecord]);

            expect(result.failures).to.have.length(1);
            expect(result.failures[0].platform).to.equal('facebook-instagram');
            expect(result.rows).to.have.length(1);
            expect(result.rows[0].sql).to.contain('tw-1');
            expect(clientQuery.args.map((args) => args[0])).to.include('ROLLBACK');
            expect(release.calledTwice).to.equal(true);
        });

        it('does not open a connection when there is nothing to save', async () => {
            const { connection, connect } = buildMockConnection();
            const store = new SocialSyncsStore(connection);

            const result = await store.createOrUpdateSyncs([]);

            expect(result).to.deep.equal({ rows: [], failures: [] });
            expect(connect.called).to.equal(false);
        });
    });
});
