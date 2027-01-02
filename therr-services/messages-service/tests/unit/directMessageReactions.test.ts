import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import DirectMessagesStore from '../../src/store/DirectMessagesStore';
import DirectMessageReactionsStore from '../../src/store/DirectMessageReactionsStore';
import { searchDirectMessages, setDirectMessageReaction } from '../../src/handlers/directMessages';
import deleteUserData from '../../src/handlers/deleteUserData';

const MESSAGE_ID = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const VIEWER_ID = '11111111-2222-4333-8444-555555555555';
const OTHER_ID = '99999999-8888-4777-8666-555555555555';

const buildMockDb = (rows: any[] = [], rowCount = 0) => ({
    read: { query: sinon.stub().callsFake(() => Promise.resolve({ rows, rowCount })) },
    write: { query: sinon.stub().callsFake(() => Promise.resolve({ rows, rowCount })) },
});

const buildMockRes = () => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    return res;
};

const authedHeaders = {
    'x-userid': VIEWER_ID,
    'x-localecode': 'en-us',
    'x-brand-variation': 'therr',
};

const run = (handler: any, req: any) => {
    const res = buildMockRes();
    return Promise.resolve(handler(req, res, () => {})).then(() => res);
};

describe('Direct message reactions', () => {
    afterEach(() => {
        sinon.restore();
    });

    describe('DirectMessageReactionsStore', () => {
        it('upserts on (directMessageId, userId) so a second emoji replaces the first', async () => {
            const mockDb = buildMockDb([{ directMessageId: MESSAGE_ID, userId: VIEWER_ID, emoji: '❤️' }]);
            const store = new DirectMessageReactionsStore(mockDb as any);
            await store.setReaction(MESSAGE_ID, VIEWER_ID, '❤️');

            const sql = mockDb.write.query.args[0][0];
            expect(sql).to.contain('insert into "main"."directMessageReactions"');
            expect(sql).to.contain('on conflict ("directMessageId", "userId") do update');
        });

        it('clears only the caller\'s reaction on that message', async () => {
            const mockDb = buildMockDb([], 1);
            const store = new DirectMessageReactionsStore(mockDb as any);
            await store.clearReaction(MESSAGE_ID, VIEWER_ID);

            const sql = mockDb.write.query.args[0][0];
            expect(sql).to.contain('delete from "main"."directMessageReactions"');
            expect(sql).to.contain(`"directMessageId" = '${MESSAGE_ID}'`);
            expect(sql).to.contain(`"userId" = '${VIEWER_ID}'`);
        });

        it('does not query for an empty page of messages', async () => {
            const mockDb = buildMockDb();
            const store = new DirectMessageReactionsStore(mockDb as any);
            const rows = await store.getByMessageIds([]);

            expect(rows).to.deep.equal([]);
            expect(mockDb.read.query.called).to.be.eq(false);
        });
    });

    describe('DirectMessagesStore.getParticipantMessage', () => {
        it('pins the brand and requires the caller to be a participant', async () => {
            const mockDb = buildMockDb();
            const store = new DirectMessagesStore(mockDb as any);
            await store.getParticipantMessage('therr', MESSAGE_ID, VIEWER_ID);

            const [sql, bindings] = mockDb.write.query.args[0];
            expect(sql).to.contain('"brandVariation" = $2');
            expect(sql).to.contain('("fromUserId" = $3 OR "toUserId" = $4)');
            expect(bindings).to.deep.equal([MESSAGE_ID, 'therr', VIEWER_ID, VIEWER_ID]);
        });
    });

    describe('setDirectMessageReaction', () => {
        it('sets the reaction and answers with the message\'s reactions', async () => {
            sinon.stub(Store.directMessages, 'getParticipantMessage').resolves({ id: MESSAGE_ID, fromUserId: OTHER_ID, toUserId: VIEWER_ID });
            const setStub = sinon.stub(Store.directMessageReactions, 'setReaction').resolves();
            sinon.stub(Store.directMessageReactions, 'getByMessageIdFromPrimary').resolves([
                { directMessageId: MESSAGE_ID, userId: OTHER_ID, emoji: '😂' },
                { directMessageId: MESSAGE_ID, userId: VIEWER_ID, emoji: '❤️' },
            ]);

            const res = await run(setDirectMessageReaction, {
                headers: authedHeaders, params: { directMessageId: MESSAGE_ID }, body: { emoji: '❤️' },
            });

            expect(setStub.calledOnceWith(MESSAGE_ID, VIEWER_ID, '❤️')).to.be.eq(true);
            expect(res.status.calledWith(200)).to.be.eq(true);
            expect(res.send.args[0][0]).to.deep.equal({
                directMessageId: MESSAGE_ID,
                reactions: [{ userId: OTHER_ID, emoji: '😂' }, { userId: VIEWER_ID, emoji: '❤️' }],
            });
        });

        it('clears the reaction when emoji is null', async () => {
            sinon.stub(Store.directMessages, 'getParticipantMessage').resolves({ id: MESSAGE_ID, fromUserId: VIEWER_ID, toUserId: OTHER_ID });
            const setStub = sinon.stub(Store.directMessageReactions, 'setReaction').resolves();
            const clearStub = sinon.stub(Store.directMessageReactions, 'clearReaction').resolves(1);
            sinon.stub(Store.directMessageReactions, 'getByMessageIdFromPrimary').resolves([]);

            const res = await run(setDirectMessageReaction, {
                headers: authedHeaders, params: { directMessageId: MESSAGE_ID }, body: { emoji: null },
            });

            expect(clearStub.calledOnceWith(MESSAGE_ID, VIEWER_ID)).to.be.eq(true);
            expect(setStub.called).to.be.eq(false);
            expect(res.status.calledWith(200)).to.be.eq(true);
        });

        it('refuses an emoji outside the curated set without touching the database', async () => {
            const lookupStub = sinon.stub(Store.directMessages, 'getParticipantMessage');

            const res = await run(setDirectMessageReaction, {
                headers: authedHeaders, params: { directMessageId: MESSAGE_ID }, body: { emoji: '🦄' },
            });

            expect(res.status.calledWith(400)).to.be.eq(true);
            expect(lookupStub.called).to.be.eq(false);
        });

        it('answers 404 for a message the caller is not part of, or in another brand', async () => {
            sinon.stub(Store.directMessages, 'getParticipantMessage').resolves(undefined);
            const setStub = sinon.stub(Store.directMessageReactions, 'setReaction').resolves();

            const res = await run(setDirectMessageReaction, {
                headers: authedHeaders, params: { directMessageId: MESSAGE_ID }, body: { emoji: '❤️' },
            });

            expect(res.status.calledWith(404)).to.be.eq(true);
            expect(setStub.called).to.be.eq(false);
        });

        it('answers 404 for a malformed message id', async () => {
            const lookupStub = sinon.stub(Store.directMessages, 'getParticipantMessage');

            const res = await run(setDirectMessageReaction, {
                headers: authedHeaders, params: { directMessageId: 'not-a-uuid' }, body: { emoji: '❤️' },
            });

            expect(res.status.calledWith(404)).to.be.eq(true);
            expect(lookupStub.called).to.be.eq(false);
        });
    });

    describe('searchDirectMessages', () => {
        const query = {
            filterBy: 'fromUserId', query: OTHER_ID, itemsPerPage: 50, pageNumber: 1, shouldCheckReverse: 'true',
        };

        it('attaches each message\'s reactions to the thread', async () => {
            sinon.stub(Store.directMessages, 'searchDirectMessages').resolves([
                { id: MESSAGE_ID, message: 'Hi', createdAt: new Date() },
                { id: 'other-message', message: 'Hey', createdAt: new Date() },
            ] as any);
            sinon.stub(Store.directMessageReactions, 'getByMessageIds').resolves([
                { directMessageId: MESSAGE_ID, userId: OTHER_ID, emoji: '🔥' },
            ]);

            const res = await run(searchDirectMessages, { headers: authedHeaders, query });

            const { results } = res.send.args[0][0];
            expect(results[0].reactions).to.deep.equal([{ userId: OTHER_ID, emoji: '🔥' }]);
            expect(results[1].reactions).to.deep.equal([]);
        });

        it('still serves the thread when reactions cannot be read', async () => {
            sinon.stub(Store.directMessages, 'searchDirectMessages').resolves([
                { id: MESSAGE_ID, message: 'Hi', createdAt: new Date() },
            ] as any);
            sinon.stub(Store.directMessageReactions, 'getByMessageIds').rejects(new Error('relation does not exist'));

            const res = await run(searchDirectMessages, { headers: authedHeaders, query });

            expect(res.status.calledWith(200)).to.be.eq(true);
            expect(res.send.args[0][0].results[0].reactions).to.deep.equal([]);
        });
    });

    describe('deleteUserData', () => {
        it('clears the reactions the user left on other people\'s messages', async () => {
            sinon.stub(Store.directMessages, 'deleteByUserId').resolves([]);
            sinon.stub(Store.forumMessages, 'deleteByUserId').resolves([]);
            sinon.stub(Store.forums, 'reassignByAuthorId').resolves([]);
            sinon.stub(Store.forumReadStates, 'deleteByUserId').resolves(0);
            sinon.stub(Store.forumReports, 'deleteByUserId').resolves(0);
            const reactionsStub = sinon.stub(Store.directMessageReactions, 'deleteByUserId').resolves(3);
            sinon.stub(Store.messageReports, 'deleteByUserId').resolves(0);

            const res = await run(deleteUserData, { headers: { 'x-userid': VIEWER_ID } });

            expect(reactionsStub.calledOnceWith(VIEWER_ID)).to.be.eq(true);
            expect(res.status.calledWith(202)).to.be.eq(true);
            expect(res.send.args[0][0].directMessageReactions).to.equal(3);
        });
    });
});
