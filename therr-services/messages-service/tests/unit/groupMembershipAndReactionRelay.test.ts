import { expect } from 'chai';
import sinon from 'sinon';
import { GroupRequestStatuses } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as usersService from '../../src/api/usersService';
import { createForumMessage } from '../../src/handlers/forumMessages';
import { getDirectMessageReactions } from '../../src/handlers/directMessages';

const CALLER_ID = '11111111-2222-4333-8444-555555555555';
const OTHER_ID = '99999999-8888-4777-8666-555555555555';
const FORUM_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const DM_ID = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';

const headers = {
    'x-userid': CALLER_ID,
    'x-localecode': 'en-us',
    'x-brand-variation': 'habits',
};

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

const membership = (status: string) => ({ data: { userGroups: [{ groupId: FORUM_ID, userId: CALLER_ID, status }] } });

describe('Group posting is members-only (#3356)', () => {
    afterEach(() => {
        sinon.restore();
    });

    const post = () => run(createForumMessage, {
        headers,
        body: { forumId: FORUM_ID, message: 'hi', isAnnouncement: false },
    });

    it('stores a message from an approved member', async () => {
        sinon.stub(Store.forums, 'getForum').resolves([{ id: FORUM_ID }] as any);
        sinon.stub(usersService, 'getUserForums').resolves(membership(GroupRequestStatuses.APPROVED) as any);
        const create = sinon.stub(Store.forumMessages, 'createForumMessage').resolves([{ id: 'msg-1' }] as any);

        const res = await post();

        expect(create.calledOnce).to.be.eq(true);
        expect(create.args[0][0]).to.equal('habits');
        expect(create.args[0][1].fromUserId).to.equal(CALLER_ID);
        expect(res.status.calledWith(201)).to.be.eq(true);
    });

    it('rejects a caller with no membership with 403 and stores nothing', async () => {
        sinon.stub(Store.forums, 'getForum').resolves([{ id: FORUM_ID }] as any);
        sinon.stub(usersService, 'getUserForums').resolves({ data: { userGroups: [] } } as any);
        const create = sinon.stub(Store.forumMessages, 'createForumMessage').resolves([] as any);

        const res = await post();

        expect(create.called).to.be.eq(false);
        expect(res.status.calledWith(403)).to.be.eq(true);
    });

    it('rejects a pending request (not yet approved) with 403', async () => {
        sinon.stub(Store.forums, 'getForum').resolves([{ id: FORUM_ID }] as any);
        sinon.stub(usersService, 'getUserForums').resolves(membership(GroupRequestStatuses.PENDING) as any);
        const create = sinon.stub(Store.forumMessages, 'createForumMessage').resolves([] as any);

        const res = await post();

        expect(create.called).to.be.eq(false);
        expect(res.status.calledWith(403)).to.be.eq(true);
    });

    it('rejects when the group is not in the request\'s brand, even for a member', async () => {
        const getForum = sinon.stub(Store.forums, 'getForum').resolves([] as any);
        sinon.stub(usersService, 'getUserForums').resolves(membership(GroupRequestStatuses.APPROVED) as any);
        const create = sinon.stub(Store.forumMessages, 'createForumMessage').resolves([] as any);

        const res = await post();

        expect(getForum.args[0]).to.deep.equal(['habits', FORUM_ID]);
        expect(create.called).to.be.eq(false);
        expect(res.status.calledWith(403)).to.be.eq(true);
    });

    it('stores a member\'s join announcement', async () => {
        sinon.stub(Store.forums, 'getForum').resolves([{ id: FORUM_ID }] as any);
        sinon.stub(usersService, 'getUserForums').resolves(membership(GroupRequestStatuses.APPROVED) as any);
        const create = sinon.stub(Store.forumMessages, 'createForumMessage').resolves([{ id: 'msg-2' }] as any);

        const res = await run(createForumMessage, {
            headers,
            body: { forumId: FORUM_ID, message: 'caller joined the room, Walkers', isAnnouncement: true },
        });

        expect(create.args[0][1].isAnnouncement).to.be.eq(true);
        expect(res.status.calledWith(201)).to.be.eq(true);
    });
});

describe('DM reaction read for the live relay (#3352)', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('returns the stored reactions and both participants to a participant', async () => {
        const participant = sinon.stub(Store.directMessages, 'getParticipantMessage')
            .resolves({ id: DM_ID, fromUserId: OTHER_ID, toUserId: CALLER_ID });
        sinon.stub(Store.directMessageReactions, 'getByMessageIdFromPrimary')
            .resolves([{ directMessageId: DM_ID, userId: CALLER_ID, emoji: '🔥' }] as any);

        const res = await run(getDirectMessageReactions, { headers, params: { directMessageId: DM_ID } });

        expect(participant.args[0]).to.deep.equal(['habits', DM_ID, CALLER_ID]);
        expect(res.status.calledWith(200)).to.be.eq(true);
        expect(res.send.args[0][0]).to.deep.equal({
            directMessageId: DM_ID,
            fromUserId: OTHER_ID,
            toUserId: CALLER_ID,
            reactions: [{ userId: CALLER_ID, emoji: '🔥' }],
        });
    });

    it('404s for a caller outside the thread and reads no reactions', async () => {
        sinon.stub(Store.directMessages, 'getParticipantMessage').resolves(undefined);
        const reactions = sinon.stub(Store.directMessageReactions, 'getByMessageIdFromPrimary').resolves([] as any);

        const res = await run(getDirectMessageReactions, { headers, params: { directMessageId: DM_ID } });

        expect(reactions.called).to.be.eq(false);
        expect(res.status.calledWith(404)).to.be.eq(true);
    });
});
