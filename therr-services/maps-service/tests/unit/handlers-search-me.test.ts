import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import { searchEvents, searchMyEvents } from '../../src/handlers/events';
import { searchMoments, searchMyMoments } from '../../src/handlers/moments';
import { searchSpaces } from '../../src/handlers/spaces';

const buildMockRes = () => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    return res;
};

const buildReq = (headers: any, query = 'me'): any => ({
    path: '/search',
    headers,
    query: {
        filterBy: 'fromUserIds',
        query,
        itemsPerPage: '20',
        pageNumber: '1',
        longitude: '-87.63',
        latitude: '41.88',
    },
    body: {},
});

// Position of `fromUserIds` in each store's arguments
const cases: [string, any, () => sinon.SinonStub, number][] = [
    ['searchMoments', searchMoments, () => sinon.stub(Store.moments, 'searchMoments').resolves([]), 3],
    ['searchEvents', searchEvents, () => sinon.stub(Store.events, 'searchEvents').resolves([]), 3],
    ['searchSpaces', searchSpaces, () => sinon.stub(Store.spaces, 'searchSpaces').resolves([]), 2],
];

describe('searching my own items (query=me)', () => {
    afterEach(() => {
        sinon.restore();
    });

    cases.forEach(([name, handler, stubStore, fromUserIdsIndex]) => {
        it(`${name} answers an empty page, without a query, when nobody is signed in`, async () => {
            const storeStub = stubStore();
            const res = buildMockRes();

            await handler(buildReq({}), res);

            expect(storeStub.called).to.equal(false);
            expect(res.status.args[0][0]).to.equal(200);
            expect(res.send.args[0][0]).to.deep.equal({
                results: [],
                pagination: { totalItems: 0, itemsPerPage: 20, pageNumber: 1 },
            });
        });

        it(`${name} still searches by the signed-in user`, async () => {
            const storeStub = stubStore();
            const res = buildMockRes();

            await handler(buildReq({ authorization: 'Bearer x', 'x-userid': 'user-1' }), res);

            expect(storeStub.calledOnce).to.equal(true);
            expect(storeStub.args[0][fromUserIdsIndex]).to.deep.equal(['user-1']);
            // `includePublicResults`: my own items only
            expect(storeStub.args[0][fromUserIdsIndex + 2]).to.equal(false);
            expect(res.status.args[0][0]).to.equal(200);
        });

        it(`${name} still returns public items to signed-out callers for other searches`, async () => {
            const storeStub = stubStore();
            const res = buildMockRes();

            await handler(buildReq({}, 'connections'), res);

            expect(storeStub.calledOnce).to.equal(true);
            expect(storeStub.args[0][fromUserIdsIndex + 2]).to.equal(true);
            expect(res.status.args[0][0]).to.equal(200);
        });
    });
});

// The app's My QR Codes screen sends no `query`. That threw inside the async handler, and
// maps-service exits on an unhandled rejection.
describe('listing my own items (/search/me)', () => {
    afterEach(() => {
        sinon.restore();
    });

    const myCases: [string, any, () => sinon.SinonStub][] = [
        ['searchMyMoments', searchMyMoments, () => sinon.stub(Store.moments, 'searchMyMoments').resolves({ moments: [], media: {} } as any)],
        ['searchMyEvents', searchMyEvents, () => sinon.stub(Store.events, 'searchMyEvents').resolves({ events: [], media: {} } as any)],
    ];

    const buildMyReq = (query?: string): any => ({
        headers: { 'x-userid': 'user-1' },
        query: { itemsPerPage: '50', pageNumber: '1', ...(query ? { query } : {}) },
        body: {},
    });

    myCases.forEach(([name, handler, stubStore]) => {
        it(`${name} lists everything the user owns when no query is sent`, async () => {
            const storeStub = stubStore();
            const res = buildMockRes();

            await handler(buildMyReq(), res);

            expect(storeStub.args[0][2]).to.deep.equal({ fromUserId: 'user-1' });
            expect(res.status.args[0][0]).to.equal(200);
        });

        it(`${name} still filters to drafts`, async () => {
            const storeStub = stubStore();
            const res = buildMockRes();

            await handler(buildMyReq('drafts-only'), res);

            expect(storeStub.args[0][2]).to.deep.equal({ fromUserId: 'user-1', isDraft: true });
        });
    });
});
