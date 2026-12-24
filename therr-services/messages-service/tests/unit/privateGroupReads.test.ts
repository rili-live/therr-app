import { expect } from 'chai';
import sinon from 'sinon';
import { GroupRequestStatuses } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as usersService from '../../src/api/usersService';
import { createForumMessage, searchForumMessages } from '../../src/handlers/forumMessages';
import { createForum } from '../../src/handlers/forums';

const CALLER_ID = '11111111-2222-4333-8444-555555555555';
const AUTHOR_ID = '99999999-8888-4777-8666-555555555555';
const FORUM_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

const headers = { 'x-userid': CALLER_ID, 'x-localecode': 'en-us', 'x-brand-variation': 'habits' };

const run = async (handler: any, req: any) => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    await handler({ headers, ...req }, res, () => {});
    return { status: res.status.args[0][0], body: res.send.args[0][0] };
};

const stubAccess = (forum: any, membershipStatus?: string) => {
    sinon.stub(Store.forums, 'getForum').resolves(forum ? [{ id: FORUM_ID, authorId: AUTHOR_ID, ...forum }] : []);
    sinon.stub(usersService, 'getUserForums').resolves({
        data: { userGroups: membershipStatus ? [{ groupId: FORUM_ID, status: membershipStatus }] : [] },
    } as any);
};

describe('Reading a group\'s messages', () => {
    afterEach(() => {
        sinon.restore();
    });

    const read = async (forum: any, membershipStatus?: string) => {
        stubAccess(forum, membershipStatus);
        sinon.stub(usersService, 'findUsers').resolves({ data: [] } as any);
        sinon.stub(Store.forumMessages, 'countRecords').resolves([{ count: '1' }]);
        const search = sinon.stub(Store.forumMessages, 'searchForumMessages')
            .resolves([{
                id: 'msg-1', message: 'hi', fromUserId: AUTHOR_ID, createdAt: new Date(),
            }]);
        const result = await run(searchForumMessages, { params: { forumId: FORUM_ID }, query: { itemsPerPage: 20, pageNumber: 1 } });
        return { ...result, search };
    };

    it('refuses someone outside a private group, before reading any message', async () => {
        const { status, search } = await read({ isPublic: false });
        expect(status).to.equal(403);
        expect(search.called).to.be.eq(false);
    });

    it('refuses someone removed from a private group', async () => {
        expect((await read({ isPublic: false }, GroupRequestStatuses.REMOVED)).status).to.equal(403);
    });

    it('serves members, invited people and the creator of a private group', async () => {
        const cases: [any, string?][] = [
            [{ isPublic: false }, GroupRequestStatuses.APPROVED],
            [{ isPublic: false }, GroupRequestStatuses.PENDING],
            [{ isPublic: false, authorId: CALLER_ID }],
        ];
        for (const [forum, membershipStatus] of cases) { // eslint-disable-line no-restricted-syntax
            const { status, body } = await read(forum, membershipStatus); // eslint-disable-line no-await-in-loop
            expect(status).to.equal(200);
            expect(body.results[0].id).to.equal('msg-1');
            sinon.restore();
        }
    });

    it('serves anyone signed in for a public group', async () => {
        expect((await read({ isPublic: true })).status).to.equal(200);
    });

    it('answers 404 for a group that is not in the request\'s brand', async () => {
        const { status, search } = await read(undefined);
        expect(status).to.equal(404);
        expect(search.called).to.be.eq(false);
    });

    it('tells websocket-service whether a non-member who cannot post may still read', async () => {
        const post = () => run(createForumMessage, { body: { forumId: FORUM_ID, message: 'joined', isAnnouncement: true } });

        stubAccess({ isPublic: false });
        const privateGroup = await post();
        expect(privateGroup.status).to.equal(403);
        expect(privateGroup.body.canRead).to.be.eq(false);
        sinon.restore();

        stubAccess({ isPublic: true });
        const publicGroup = await post();
        expect(publicGroup.status).to.equal(403);
        expect(publicGroup.body.canRead).to.be.eq(true);
    });
});

describe('createForum visibility', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('keeps a group private when asked to, and is public by default', async () => {
        sinon.stub(Store.forums, 'getForums').resolves([]);
        sinon.stub(usersService, 'createUserForum').resolves({ data: {} } as any);
        const create = sinon.stub(Store.forums, 'createForum').resolves([{ id: FORUM_ID }]);
        const body = { title: 'Walkers', subtitle: 'Walkers', description: 'We walk' };

        await run(createForum, { body: { ...body, isPublic: false } });
        await run(createForum, { body });

        expect(create.args[0][1].isPublic).to.be.eq(false);
        expect(create.args[1][1].isPublic).to.be.eq(true);
    });
});
