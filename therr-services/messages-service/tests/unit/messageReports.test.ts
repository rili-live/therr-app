import { expect } from 'chai';
import sinon from 'sinon';
import * as logSpanModule from 'therr-js-utilities/log-or-update-span';
import Store from '../../src/store';
import MessageReportsStore from '../../src/store/MessageReportsStore';
import * as usersService from '../../src/api/usersService';
import { createDirectMessage } from '../../src/handlers/directMessages';
import { reportDirectMessage, reportForumMessage } from '../../src/handlers/messageReports';

const MESSAGE_ID = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const FORUM_ID = '7a2d3b4c-5e6f-4a71-9b8c-0d1e2f3a4b5c';
const REPORTER_ID = '11111111-2222-4333-8444-555555555555';
const SENDER_ID = '99999999-8888-4777-8666-555555555555';

const headers = { 'x-userid': REPORTER_ID, 'x-localecode': 'en-us', 'x-brand-variation': 'therr' };

const run = async (handler: any, req: any) => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    await handler({ headers, body: {}, ...req }, res, () => undefined);
    return res;
};

describe('Message reports', () => {
    let create: sinon.SinonStub;
    let notify: sinon.SinonStub;

    beforeEach(() => {
        create = sinon.stub(Store.messageReports, 'create').resolves(true);
        notify = sinon.stub(usersService, 'notifyContentReported').resolves({} as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    describe('reportDirectMessage', () => {
        const report = (body = {}) => run(reportDirectMessage, { params: { directMessageId: MESSAGE_ID }, body });
        const stubMessage = (fromUserId = SENDER_ID) => sinon.stub(Store.directMessages, 'getParticipantMessage').resolves({
            id: MESSAGE_ID, fromUserId, toUserId: REPORTER_ID, message: 'hi',
        });

        it('saves the report with a copy of the message and tells the admins', async () => {
            const find = stubMessage();
            const res = await report({ reason: 'offensive' });

            expect(find.args[0]).to.deep.equal(['therr', MESSAGE_ID, REPORTER_ID]);
            expect(create.args[0][0]).to.deep.equal({
                kind: 'direct', messageId: MESSAGE_ID, reportedUserId: SENDER_ID, reportedByUserId: REPORTER_ID, reason: 'offensive', messageText: 'hi',
            });
            expect(notify.args[0][1]).to.deep.equal({
                contentType: 'direct-message', contentId: MESSAGE_ID, reportedUserId: SENDER_ID, reason: 'offensive',
            });
            expect(res.status.args[0][0]).to.equal(200);
        });

        it('answers 404 to someone outside the conversation', async () => {
            sinon.stub(Store.directMessages, 'getParticipantMessage').resolves(undefined);
            const res = await report();

            expect(res.status.args[0][0]).to.equal(404);
            expect(create.called).to.equal(false);
        });

        it('refuses a report on your own message', async () => {
            stubMessage(REPORTER_ID);
            const res = await report();

            expect(res.status.args[0][0]).to.equal(400);
            expect(create.called).to.equal(false);
        });

        it('does not tell the admins twice about a repeat', async () => {
            stubMessage();
            create.resolves(false);
            const res = await report();

            expect(res.status.args[0][0]).to.equal(200);
            expect(notify.called).to.equal(false);
        });

        it('still succeeds, and logs, when the admins cannot be told', async () => {
            stubMessage();
            notify.rejects(new Error('users-service unavailable'));
            const log = sinon.stub(logSpanModule, 'default');
            const res = await report();

            expect(res.status.args[0][0]).to.equal(200);
            expect(log.calledOnce).to.equal(true);
        });
    });

    describe('reportForumMessage', () => {
        const report = () => run(reportForumMessage, { params: { forumMessageId: MESSAGE_ID } });

        beforeEach(() => {
            sinon.stub(Store.forumMessages, 'getMessage').resolves({
                id: MESSAGE_ID, forumId: FORUM_ID, fromUserId: SENDER_ID, message: 'hi',
            });
        });

        it('saves a report from someone who can read the group', async () => {
            sinon.stub(Store.forums, 'getForum').resolves([{ id: FORUM_ID, isPublic: true, authorId: SENDER_ID }]);
            sinon.stub(usersService, 'getUserForums').resolves({ data: { userGroups: [] } } as any);
            const res = await report();

            expect(res.status.args[0][0]).to.equal(200);
            expect(create.args[0][0].kind).to.equal('forum');
        });

        it('answers 404 for a private group the caller is not in', async () => {
            sinon.stub(Store.forums, 'getForum').resolves([{ id: FORUM_ID, isPublic: false, authorId: SENDER_ID }]);
            sinon.stub(usersService, 'getUserForums').resolves({ data: { userGroups: [] } } as any);
            const res = await report();

            expect(res.status.args[0][0]).to.equal(404);
            expect(create.called).to.equal(false);
        });
    });

    it('stores a direct message with objectionable words masked, and returns the stored text', async () => {
        const store = sinon.stub(Store.directMessages, 'createDirectMessage').resolves([{ id: MESSAGE_ID }]);
        const res = await run(createDirectMessage, { body: { message: 'oh shit', toUserId: SENDER_ID, isUnread: true } });

        expect((store.args[0][1] as any).message).to.equal('oh ****');
        expect(res.send.args[0][0].message).to.equal('oh ****');
    });

    it('binds the message text rather than writing it into the SQL', async () => {
        sinon.restore();
        const query = sinon.stub().resolves({ rows: [], rowCount: 1 });
        const store = new MessageReportsStore({ read: { query }, write: { query } } as any);
        const isNew = await store.create({
            kind: 'direct', messageId: MESSAGE_ID, reportedUserId: SENDER_ID, reportedByUserId: REPORTER_ID, messageText: "it's ? $1",
        });

        expect(isNew).to.equal(true);
        expect(query.args[0][0]).to.contain('insert into "main"."messageReports"');
        expect(query.args[0][0]).to.contain('on conflict ("messageId", "reportedByUserId") do nothing');
        expect(query.args[0][1]).to.include("it's ? $1");
    });
});
