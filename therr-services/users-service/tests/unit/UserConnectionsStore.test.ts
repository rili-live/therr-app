/* eslint-disable quotes, max-len */
import { expect } from 'chai';
import sinon from 'sinon';
import { UserConnectionTypes } from 'therr-js-utilities/constants';
import UserConnectionsStore from '../../src/store/UserConnectionsStore';
import { USER_CONNECTIONS_TABLE_NAME } from '../../src/store/tableNames';

describe('UserConnectionsStore', () => {
    describe('countRecords', () => {
        it('queries for total records', () => {
            const expected = `select count(*) from "main"."userConnections" inner join "main"."users" on ("main"."users"."id" = "main"."userConnections"."requestingUserId" or "main"."users"."id" = "main"."userConnections"."acceptingUserId") where "isConnectionBroken" = false and "requestStatus" = 'complete' and ("requestingUserId" = true)`;
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UserConnectionsStore(mockStore);
            store.countRecords({
                filterBy: 'isUnread',
                query: true,
            });

            expect(mockStore.read.query.args[0][0]).to.be.equal(expected);
        });
    });

    describe('searchUserConnections', () => {
        it('joins on userConnections', () => {
            const expected = `select "main"."userConnections"."id", "main"."userConnections"."requestingUserId", "main"."userConnections"."acceptingUserId", "main"."userConnections"."interactionCount", "main"."userConnections"."requestStatus", "main"."userConnections"."isConnectionBroken", "main"."userConnections"."createdAt", "main"."userConnections"."updatedAt", "main"."users"."id" as "users[].id", "main"."users"."userName" as "users[].userName", "main"."users"."firstName" as "users[].firstName", "main"."users"."lastName" as "users[].lastName", "main"."users"."media" as "users[].media", "main"."users"."settingsIsProfilePublic" as "users[].settingsIsProfilePublic", (case when "settingsIsProfilePublic" then "lastKnownLatitude" end) as "users[].lastKnownLatitude", (case when "settingsIsProfilePublic" then "lastKnownLongitude" end) as "users[].lastKnownLongitude" from "main"."userConnections" inner join "main"."users" on ("main"."users"."id" = "main"."userConnections"."requestingUserId" or "main"."users"."id" = "main"."userConnections"."acceptingUserId") where "isConnectionBroken" = false and "requestStatus" = 'complete' and "userConnections"."requestingUserId" > 5 limit 100 offset 100`;
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UserConnectionsStore(mockStore);
            store.searchUserConnections({
                pagination: {
                    itemsPerPage: 100,
                    pageNumber: 2,
                },
                filterBy: `${USER_CONNECTIONS_TABLE_NAME}.associationId`,
                filterOperator: '>',
                query: 5,
                order: 'desc',
            }, []);

            expect(mockStore.read.query.args[0][0]).to.be.equal(expected);
        });
    });

    describe('findUserConnections', () => {
        it('joins on userConnections', () => {
            const expected = `select "acceptingUserId", "requestingUserId", "requestStatus", "isConnectionBroken" from "main"."userConnections" where ("requestingUserId" = 'abc' and "acceptingUserId" in ('def', 'ghi')) or ("acceptingUserId" = 'abc' and "requestingUserId" in ('def', 'ghi'))`;
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UserConnectionsStore(mockStore);
            store.findUserConnections('abc', ['def', 'ghi']);

            expect(mockStore.read.query.args[0][0]).to.be.equal(expected);
        });
    });

    describe('createUserConnections', () => {
        it('joins on userConnections', () => {
            const expected = `insert into "main"."userConnections" ("acceptingUserId", "requestStatus", "requestingUserId") values ('def', 'pending', 'abc'), ('ghi', 'pending', 'abc') on conflict do nothing returning "id", "acceptingUserId", "requestingUserId"`;
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UserConnectionsStore(mockStore);
            store.createUserConnections('abc', ['def', 'ghi']);

            expect(mockStore.write.query.args[0][0]).to.be.equal(expected);
        });
    });

    describe('createUserConnections with nobody to ask', () => {
        it('does not run an empty insert', async () => {
            const mockStore = { write: { query: sinon.stub().resolves({ rows: [] }) } };
            const store = new UserConnectionsStore(mockStore);

            expect(await store.createUserConnections('abc', [])).to.deep.equal([]);
            expect(mockStore.write.query.called).to.be.equal(false);
        });
    });

    describe('convertToPendingRequest', () => {
        it('matches the pair in either direction and stores the sender as the requester', () => {
            const mockStore = { write: { query: sinon.stub().resolves({ rows: [] }) } };
            const store = new UserConnectionsStore(mockStore);
            store.convertToPendingRequest('sender', 'recipient', {
                requestStatus: UserConnectionTypes.MIGHT_KNOW,
                isConnectionBroken: false,
            });

            const sql = mockStore.write.query.args[0][0];
            expect(sql).to.contain(`"requestingUserId" = 'sender', "acceptingUserId" = 'recipient', "requestStatus" = 'pending'`);
            expect(sql).to.contain(`where "requestStatus" = 'might-know' and "isConnectionBroken" = false and (`);
            expect(sql).to.contain(`"requestingUserId" = 'sender' and "acceptingUserId" = 'recipient'`);
            expect(sql).to.contain(`or ("requestingUserId" = 'recipient' and "acceptingUserId" = 'sender')`);
        });
    });

    describe('updateUserConnection', () => {
        it('joins on userConnections', () => {
            const expected1 = `update "main"."userConnections" set "interactionCount" = 5, "isConnectionBroken" = false, "requestStatus" = 'complete', "updatedAt" =`;
            const expected2 = `where "requestingUserId" = 'abc' and "acceptingUserId" = 'abc' returning *`;
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UserConnectionsStore(mockStore);
            store.updateUserConnection({
                requestingUserId: 'abc',
                acceptingUserId: 'abc',
            }, {
                interactionCount: 5,
                isConnectionBroken: false,
                requestStatus: UserConnectionTypes.COMPLETE,
            });

            expect(mockStore.write.query.args[0][0].includes(expected1)).to.be.equal(true);
            expect(mockStore.write.query.args[0][0].includes(expected2)).to.be.equal(true);
        });
    });
    describe('getLiveConnectionUserIdsAmong', () => {
        it('requires a complete, unbroken connection in either direction', async () => {
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({
                        rows: [
                            { requestingUserId: 'me', acceptingUserId: 'a' },
                            { requestingUserId: 'b', acceptingUserId: 'me' },
                        ],
                    })),
                },
            };
            const store = new UserConnectionsStore(mockStore);
            const ids = await store.getLiveConnectionUserIdsAmong('me', ['a', 'b', 'c']);
            const sql = mockStore.read.query.args[0][0];

            expect(ids).to.deep.equal(['a', 'b']);
            expect(sql).to.contain(`"requestStatus" = '${UserConnectionTypes.COMPLETE}'`);
            expect(sql).to.contain('"isConnectionBroken" = false');
            expect(sql).to.contain(`("requestingUserId" = 'me' and "acceptingUserId" in ('a', 'b', 'c')) or ("acceptingUserId" = 'me' and "requestingUserId" in ('a', 'b', 'c'))`);
        });

        it('skips the query when there is no one to check', async () => {
            const mockStore = { read: { query: sinon.stub() } };
            const store = new UserConnectionsStore(mockStore);

            expect(await store.getLiveConnectionUserIdsAmong('me', [])).to.deep.equal([]);
            expect(mockStore.read.query.called).to.equal(false);
        });
    });
});
