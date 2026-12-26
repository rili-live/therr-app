import { expect } from 'chai';
import sinon from 'sinon';
import * as internalRest from 'therr-js-utilities/internal-rest-request';
import Store from '../../src/store';
import { searchActiveEvents, searchActiveEventsByIds } from '../../src/handlers/events';
import { searchActiveMoments, searchActiveMomentsByIds } from '../../src/handlers/moments';
import { searchActiveSpaces } from '../../src/handlers/spaces';

/**
 * Pages of activated areas are chosen by when the viewer activated them, not by when they were
 * created. Forwarding the client's `lastContentCreatedAt` as a `createdAt <` filter dropped every
 * area newer than the end of the previous page. Installed apps still send it, so it is ignored here.
 */
describe('activated areas paging (#3608)', () => {
    before(() => {
        process.env.NODE_ENV = process.env.NODE_ENV || 'development';
    });

    afterEach(() => {
        sinon.restore();
    });

    const cases: [string, string, any, any][] = [
        ['moments', 'momentId', searchActiveMoments, Store.momentReactions],
        ['events', 'eventId', searchActiveEvents, Store.eventReactions],
        ['spaces', 'spaceId', searchActiveSpaces, Store.spaceReactions],
    ];

    cases.forEach(([areaType, idKey, handler, store]) => {
        it(`looks up a page of ${areaType} by id, without a createdAt cursor`, async () => {
            sinon.stub(store, 'get').resolves([{ [idKey]: 'newer' }, { [idKey]: 'older' }]);
            sinon.stub(store, 'getCounts').resolves([]);
            const requestStub = sinon.stub(internalRest, 'internalRestRequest').resolves({
                data: { [areaType]: [{ id: 'newer', fromUserId: 'a' }, { id: 'older', fromUserId: 'a' }], media: {} },
            } as any);
            const send = sinon.stub();

            await handler({
                headers: { 'x-userid': 'user-1', 'x-localecode': 'en-us', 'x-brand-variation': 'therr' },
                body: {
                    limit: 21, offset: 21, blockedUsers: [], lastContentCreatedAt: '2026-07-01T00:00:00.000Z',
                },
            }, { status: () => ({ send }) });

            const { data } = requestStub.args[0][1] as any;
            expect(data[`${idKey}s`]).to.deep.equal(['newer', 'older']);
            expect(data.lastContentCreatedAt).to.eq(undefined);
            expect(send.args[0][0][areaType].map(({ id }) => id)).to.deep.equal(['newer', 'older']);
        });
    });
});

describe('activated areas looked up by id', () => {
    afterEach(() => {
        sinon.restore();
    });

    const cases: [string, string, any, any][] = [
        ['moments', 'momentIds', searchActiveMomentsByIds, Store.momentReactions],
        ['events', 'eventIds', searchActiveEventsByIds, Store.eventReactions],
    ];

    cases.forEach(([areaType, idsKey, handler, store]) => {
        it(`leaves drafts out of ${areaType}`, async () => {
            sinon.stub(store, 'get').resolves([]);
            const requestStub = sinon.stub(internalRest, 'internalRestRequest')
                .resolves({ data: { [areaType]: [], media: {} } } as any);

            await handler({
                headers: { 'x-userid': 'user-1', 'x-localecode': 'en-us', 'x-brand-variation': 'therr' },
                body: { [idsKey]: ['draft-1'], blockedUsers: [] },
            }, { status: () => ({ send: sinon.stub() }) });

            expect((requestStub.args[0][1] as any).data.isDraft).to.equal(false);
        });
    });
});
