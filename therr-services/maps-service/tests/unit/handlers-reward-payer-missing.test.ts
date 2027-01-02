import { expect } from 'chai';
import sinon from 'sinon';
import * as internalRest from 'therr-js-utilities/internal-rest-request';
import {
    ErrorCodes, IncentiveRequirementKeys, IncentiveRewardKeys, MetricNames,
} from 'therr-js-utilities/constants';
import areaMetricsService from '../../src/api/areaMetricsService';
import Store from '../../src/store';
import { createEvent } from '../../src/handlers/events';
import { createMoment } from '../../src/handlers/moments';
import { createSpaceMetric } from '../../src/handlers/spaceMetrics';

// users-service refuses a transfer when the space owner has no account (#3941). The app only offers
// to post without the reward when it reads "insufficient funds", so that is what it must be told.
// A check-in has no such offer, so the visit is saved without a reward.
describe('a reward from a space owner who has no account', () => {
    const nodeEnv = process.env.NODE_ENV;
    let request: sinon.SinonStub;

    const run = async (handler: any, req: any) => {
        const res: any = {};
        res.status = sinon.stub().returns(res);
        res.send = sinon.stub().returns(res);
        await handler({
            headers: { 'x-userid': 'visitor', 'x-localecode': 'en-us' }, query: {}, params: {}, path: '', ...req,
        }, res);
        return { status: res.status.args[0][0], body: res.send.args[0][0] };
    };
    const incentive = (incentiveKey: string) => ({
        id: 'incentive', incentiveKey, incentiveRewardKey: IncentiveRewardKeys.THERR_COIN_REWARD, incentiveRewardValue: 1, maxUseCount: 1,
    });
    const expectRefused = ({ status, body }: any) => {
        expect([status, body.errorCode]).to.deep.equal([400, ErrorCodes.INSUFFICIENT_THERR_COIN_FUNDS]);
    };

    beforeEach(() => {
        process.env.NODE_ENV = 'development';
        request = sinon.stub(internalRest, 'internalRestRequest')
            .rejects({ response: { status: 404, data: { statusCode: 404, errorCode: ErrorCodes.NOT_FOUND } } });
        sinon.stub(Store.spaceIncentiveCoupons, 'get').resolves([]);
    });

    afterEach(() => {
        if (nodeEnv === undefined) {
            delete process.env.NODE_ENV;
        } else {
            process.env.NODE_ENV = nodeEnv;
        }
        sinon.restore();
    });

    it('is refused as insufficient funds for a moment', async () => {
        sinon.stub(Store.moments, 'get').resolves([]);
        sinon.stub(Store.spaces, 'getById').resolves([{ fromUserId: 'owner', incentives: [incentive(IncentiveRequirementKeys.SHARE_A_MOMENT)] }]);
        const create = sinon.stub(Store.moments, 'createMoment');

        expectRefused(await run(createMoment, { body: { spaceId: 'space', latitude: 1, longitude: 1 } }));
        expect(request.callCount).to.equal(1);
        expect(create.called).to.equal(false);
    });

    it('is refused as insufficient funds for an event', async () => {
        sinon.stub(Store.events, 'get').resolves([]);
        sinon.stub(Store.spaces, 'getById')
            .resolves([{ id: 'space', fromUserId: 'owner', incentives: [incentive(IncentiveRequirementKeys.HOST_AN_EVENT)] }]);
        const create = sinon.stub(Store.events, 'createEvent');

        const body = {
            spaceId: 'space', latitude: 1, longitude: 1, userLatitude: 1, userLongitude: 1,
        };
        expectRefused(await run(createEvent, { body }));
        expect(create.called).to.equal(false);
    });

    it('still records a check-in, and pays nothing for it', async () => {
        sinon.stub(Store.spaces, 'getById').resolves([{ id: 'space', fromUserId: 'owner', interestsKeys: [] }]);
        sinon.stub(Store.spaces, 'isWithinCheckinDistance').resolves(true);
        const upload = sinon.stub(areaMetricsService, 'uploadMetrics').resolves([]);

        const { status, body } = await run(createSpaceMetric, {
            path: '/check-in',
            body: {
                name: MetricNames.SPACE_USER_CHECK_IN, spaceId: 'space', latitude: 1, longitude: 1,
            },
        });
        expect([status, body.therrCoinRewarded]).to.deep.equal([201, 0]);
        expect(upload.callCount).to.equal(1);
    });
});
