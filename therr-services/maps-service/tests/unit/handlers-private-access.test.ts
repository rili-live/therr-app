import { expect } from 'chai';
import sinon from 'sinon';
import * as internalRest from 'therr-js-utilities/internal-rest-request';
import Store from '../../src/store';
import { getEventDetails, searchGroupEvents } from '../../src/handlers/events';
import { getMomentDetails } from '../../src/handlers/moments';
import getUserGroup, { getReadableGroupIds } from '../../src/utilities/getUserGroup';

const run = async (handler: any, req: any) => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    await handler({ query: {}, body: {}, ...req }, res);
    return { status: res.status.args[0][0], body: res.send.args[0][0] };
};

// `id` is the membership's own id, which is never the group's
const memberships = [
    { id: 'row-1', groupId: 'joined', status: 'approved' },
    { id: 'row-2', groupId: 'invited', status: 'pending' },
    { id: 'row-3', groupId: 'removed-from', status: 'denied' },
];

describe('access to private events and drafts', () => {
    let request: sinon.SinonStub;
    const nodeEnv = process.env.NODE_ENV;

    beforeEach(() => {
        process.env.NODE_ENV = 'development';
        request = sinon.stub(internalRest, 'internalRestRequest')
            .resolves({ data: { userGroups: memberships, metrics: { viewCount: 0 } } } as any);
    });

    afterEach(() => {
        if (nodeEnv === undefined) {
            delete process.env.NODE_ENV;
        } else {
            process.env.NODE_ENV = nodeEnv;
        }
        sinon.restore();
    });

    it('counts someone as in a group when they joined it or are invited to it', async () => {
        const headers: any = { 'x-userid': 'user-1' };

        expect(await getReadableGroupIds(headers)).to.deep.equal(['joined', 'invited']);
        expect(await getUserGroup('joined', headers)).to.equal(true);
        expect(await getUserGroup('row-1', headers)).to.equal(false);
        expect(await getUserGroup('removed-from', headers)).to.equal(false);
    });

    describe('events on a group page', () => {
        const search = async (headers: any) => {
            const find = sinon.stub(Store.events, 'findGroupEvents').resolves({ events: [], media: {} } as any);
            const { status } = await run(searchGroupEvents, { headers, body: { groupIds: ['joined'] } });
            expect(status).to.equal(200);
            return find.args[0][2] as any;
        };

        it('looks up no groups for a signed-out visitor', async () => {
            expect((await search({})).readableGroupIds).to.deep.equal([]);
            expect(request.called).to.equal(false);
        });

        it('passes the groups the caller is in', async () => {
            expect(await search({ 'x-userid': 'user-1' })).to.include({ userId: 'user-1' })
                .and.to.deep.include({ readableGroupIds: ['joined', 'invited'] });
        });

        it('shows public events only when the groups cannot be looked up', async () => {
            request.rejects(new Error('users-service is down'));
            expect((await search({ 'x-userid': 'user-1' })).readableGroupIds).to.deep.equal([]);
        });
    });

    it('opens a group\'s private event for its members, and for nobody else', async () => {
        const openEvent = async (groupId: string) => {
            sinon.stub(Store.events, 'findEvents').resolves({
                events: [{
                    id: 'event-1', fromUserId: 'author', isDraft: false, isPublic: false, groupId,
                }],
                media: {},
                users: [],
            } as any);
            const { status } = await run(getEventDetails, { headers: { 'x-userid': 'user-1' }, params: { eventId: 'event-1' } });
            (Store.events.findEvents as sinon.SinonStub).restore();
            return status;
        };

        expect(await openEvent('joined')).to.equal(200);
        expect(await openEvent('someone-elses')).to.equal(400);
        expect(await openEvent('removed-from')).to.equal(400);
    });

    describe('opening a draft by its id', () => {
        const draft = {
            id: 'draft-1', fromUserId: 'author', isDraft: true, isPublic: true,
        };

        [{}, { 'x-userid': 'user-1' }].forEach((headers) => {
            it(`answers 404 to ${Object.keys(headers).length ? 'another person' : 'a signed-out visitor'}`, async () => {
                sinon.stub(Store.events, 'findEvents').resolves({ events: [draft], media: {}, users: [] } as any);
                sinon.stub(Store.moments, 'findMoments').resolves({ moments: [draft], media: {}, users: [] } as any);

                expect((await run(getEventDetails, { headers, params: { eventId: 'draft-1' } })).status).to.equal(404);
                expect((await run(getMomentDetails, { headers, params: { momentId: 'draft-1' } })).status).to.equal(404);
            });
        });

        it('still opens for its author', async () => {
            const headers = { 'x-userid': 'author' };
            sinon.stub(Store.events, 'findEvents').resolves({ events: [{ ...draft }], media: {}, users: [] } as any);
            sinon.stub(Store.moments, 'findMoments').resolves({ moments: [{ ...draft }], media: {}, users: [] } as any);

            expect((await run(getEventDetails, { headers, params: { eventId: 'draft-1' } })).status).to.equal(200);
            expect((await run(getMomentDetails, { headers, params: { momentId: 'draft-1' } })).status).to.equal(200);
        });
    });
});
