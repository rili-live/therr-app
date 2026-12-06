import { expect } from 'chai';
import sinon from 'sinon';
import { GroupRequestStatuses } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as usersService from '../../src/api/usersService';
import { createDirectMessage } from '../../src/handlers/directMessages';
import { createForumMessage } from '../../src/handlers/forumMessages';

// #3349: the sender of a DM or group message is the authenticated caller (`x-userid`), never a
// `fromUserId` the client put in the body.
const CALLER_ID = '11111111-2222-4333-8444-555555555555';
const VICTIM_ID = '99999999-8888-4777-8666-555555555555';

const buildMockRes = () => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    return res;
};

const run = (handler: any, req: any) => {
    const res = buildMockRes();
    return Promise.resolve(handler(req, res, () => {})).then(() => res);
};

const headers = {
    'x-userid': CALLER_ID,
    'x-localecode': 'en-us',
    'x-brand-variation': 'therr',
};

describe('Message sender identity (#3349)', () => {
    afterEach(() => {
        sinon.restore();
    });

    describe('createDirectMessage', () => {
        it('stores the caller as sender and ignores a forged body fromUserId', async () => {
            const createStub = sinon.stub(Store.directMessages, 'createDirectMessage').resolves([{ id: 'dm-1' }] as any);

            const res = await run(createDirectMessage, {
                headers,
                body: {
                    message: 'hi', toUserId: 'recipient', fromUserId: VICTIM_ID, isUnread: true,
                },
            });

            expect(createStub.calledOnce).to.be.eq(true);
            expect(createStub.args[0][1].fromUserId).to.equal(CALLER_ID);
            expect(res.status.calledWith(201)).to.be.eq(true);
        });

        it('still accepts a body with no fromUserId (clients that stop sending it)', async () => {
            const createStub = sinon.stub(Store.directMessages, 'createDirectMessage').resolves([{ id: 'dm-1' }] as any);

            await run(createDirectMessage, {
                headers,
                body: { message: 'hi', toUserId: 'recipient', isUnread: false },
            });

            expect(createStub.args[0][1].fromUserId).to.equal(CALLER_ID);
        });

        it('rejects with 401 and writes nothing when there is no authenticated caller', async () => {
            const createStub = sinon.stub(Store.directMessages, 'createDirectMessage').resolves([] as any);

            const res = await run(createDirectMessage, {
                headers: { 'x-localecode': 'en-us', 'x-brand-variation': 'therr' },
                body: {
                    message: 'hi', toUserId: 'recipient', fromUserId: VICTIM_ID, isUnread: true,
                },
            });

            expect(createStub.called).to.be.eq(false);
            expect(res.status.calledWith(401)).to.be.eq(true);
        });
    });

    describe('createForumMessage', () => {
        it('stores the caller as sender and ignores a forged body fromUserId', async () => {
            // The caller is an approved member (#3356 refuses everyone else).
            sinon.stub(Store.forums, 'getForum').resolves([{ id: 'forum-1' }] as any);
            sinon.stub(usersService, 'getUserForums').resolves({
                data: { userGroups: [{ groupId: 'forum-1', status: GroupRequestStatuses.APPROVED }] },
            } as any);
            const createStub = sinon.stub(Store.forumMessages, 'createForumMessage').resolves([{ id: 'fm-1' }] as any);

            const res = await run(createForumMessage, {
                headers,
                body: { forumId: 'forum-1', message: 'hello group', fromUserId: VICTIM_ID },
            });

            expect(createStub.calledOnce).to.be.eq(true);
            expect(createStub.args[0][1].fromUserId).to.equal(CALLER_ID);
            expect(res.status.calledWith(201)).to.be.eq(true);
        });

        it('rejects with 401 and writes nothing when there is no authenticated caller', async () => {
            const createStub = sinon.stub(Store.forumMessages, 'createForumMessage').resolves([] as any);

            const res = await run(createForumMessage, {
                headers: { 'x-localecode': 'en-us', 'x-brand-variation': 'therr' },
                body: { forumId: 'forum-1', message: 'hello group', fromUserId: VICTIM_ID },
            });

            expect(createStub.called).to.be.eq(false);
            expect(res.status.calledWith(401)).to.be.eq(true);
        });
    });
});
