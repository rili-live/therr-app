import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { getPactStreaks } from '../../src/handlers/streaks';
import { createActivity, getActivitiesByPactId } from '../../src/handlers/pactActivities';

/**
 * Pact endpoints that authorized on `pacts.creatorUserId` / `partnerUserId` alone. Those columns
 * outlive membership, so a partner who was removed still got in and a group member never did.
 */
const CREATOR = 'aaaaaaaa-0000-4000-8000-00000000000a';
const FIRST_PARTNER = 'bbbbbbbb-0000-4000-8000-00000000000b';
const GROUP_MEMBER = 'cccccccc-0000-4000-8000-00000000000c';
const PACT_ID = 'eeeeeeee-0000-4000-8000-00000000000e';

const call = async (handler: any, userId: string) => {
    let statusCode: number | undefined;
    const res: any = {
        status: (code: number) => {
            statusCode = code;
            return { send: (payload: any) => payload };
        },
    };
    await handler({
        headers: { 'x-userid': userId, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
        params: { pactId: PACT_ID },
        query: {},
        body: { activityType: 'pact_note' },
    } as any, res, (() => undefined) as any);
    return statusCode;
};

describe('pact streaks and activities — who may read them', () => {
    let getMember: sinon.SinonStub;

    beforeEach(() => {
        sinon.stub(Store.pacts, 'getById').resolves({ id: PACT_ID, creatorUserId: CREATOR, partnerUserId: FIRST_PARTNER } as any);
        getMember = sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves(undefined);
        sinon.stub(Store.streaks, 'getByPactId').resolves([]);
        sinon.stub(Store.users, 'getTimeZonesByIds').resolves({});
        sinon.stub(Store.pactActivities, 'getByPactId').resolves([]);
        sinon.stub(Store.pactActivities, 'create').resolves({} as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    [
        { name: 'getPactStreaks', handler: getPactStreaks, ok: 200 },
        { name: 'getActivitiesByPactId', handler: getActivitiesByPactId, ok: 200 },
        { name: 'createActivity', handler: createActivity, ok: 201 },
    ].forEach(({ name, handler, ok }) => {
        it(`${name} goes by the member row, and by the columns only without one`, async () => {
            expect(await call(handler, FIRST_PARTNER), 'no member row').to.equal(ok);

            getMember.resolves({ status: 'removed' } as any);
            expect(await call(handler, FIRST_PARTNER), 'removed').to.equal(403);

            getMember.resolves({ status: 'active' } as any);
            expect(await call(handler, GROUP_MEMBER), 'group member').to.equal(ok);
        });
    });
});
