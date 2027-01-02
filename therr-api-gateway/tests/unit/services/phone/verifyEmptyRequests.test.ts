/**
 * `/verify` and `/validate-code` with nothing in the request, driven through the real router (#3955).
 *
 * A missing number used to answer 500, and a blank one said the region isn't supported. Only Redis,
 * Twilio (tests/setup.ts) and the call to users-service are replaced.
 */
import { expect } from 'chai';
import express from 'express';
import * as sinon from 'sinon';
import request from 'supertest';
import RedisStore from 'rate-limit-redis';
import { ErrorCodes } from 'therr-js-utilities/constants';
import * as restRequestModule from '../../../../src/utilities/restRequest';
import redisClient from '../../../../src/store/redisClient';
import phoneRouter from '../../../../src/services/phone/router';

const CODE = '123456';

const EMPTY_VALUES: [string, any][] = [
    ['missing', undefined],
    ['null', null],
    ['blank', ''],
    ['only spaces', '   '],
    ['a number, not text', 3175551234],
    ['a list', ['+13175551234']],
    ['an object', { a: 1 }],
];

describe('phone verification — requests with nothing to verify (#3955)', () => {
    let sandbox: sinon.SinonSandbox;
    let upstream: sinon.SinonStub;
    let increment: sinon.SinonStub;
    let cacheRead: sinon.SinonStub;
    const app = express();
    app.use(express.json());
    app.use(phoneRouter);

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        increment = sandbox.stub(RedisStore.prototype, 'increment')
            .resolves({ totalHits: 1, resetTime: new Date(Date.now() + 60000) });
        cacheRead = sandbox.stub(redisClient, 'get').resolves(CODE);
        sandbox.stub(redisClient, 'del').resolves(1);
        // An account limit refusal, so a request that reaches the lookup stops before the text is sent.
        upstream = sandbox.stub(restRequestModule, 'default').rejects({
            response: { data: { statusCode: 400, errorCode: ErrorCodes.TOO_MANY_ACCOUNTS } },
        });
    });

    afterEach(() => sandbox.restore());

    EMPTY_VALUES.forEach(([name, value]) => {
        it(`/verify answers 400 when the number is ${name}, without a lookup or an attempt spent`, async () => {
            const response = await request(app).post('/verify').send({ phoneNumber: value });

            expect(response.status).to.equal(400);
            expect(response.body.parameters).to.deep.equal(['phoneNumber']);
            expect(response.body.errorCode).to.not.equal(ErrorCodes.INVALID_REGION);
            expect(upstream.called).to.equal(false);
            expect(increment.called).to.equal(false);
        });

        it(`/validate-code answers 400 when the code is ${name}, without reading the stored one`, async () => {
            const response = await request(app).post('/validate-code').send({ verificationCode: value });

            expect(response.status).to.equal(400);
            expect(response.body.parameters).to.deep.equal(['verificationCode']);
            expect(cacheRead.called).to.equal(false);
            expect(increment.called).to.equal(false);
        });
    });

    // The second value is what the existing normalizer makes of the first.
    [
        ['3175551234', '1 (317) 555-1234'],
        ['(317) 555-1234', '1 (317) 555-1234'],
        ['+1 317-555-1234', '+1 317-555-1234'],
        ['+13175551234', '+1 317-555-1234'],
        // Not a number at all: it stays in its own path segment.
        ['?', '?'],
    ].forEach(([phoneNumber, lookedUp]) => {
        it(`/verify still looks up ${phoneNumber}`, async () => {
            const response = await request(app).post('/verify').send({ phoneNumber });

            expect(response.body.errorCode).to.equal(ErrorCodes.USER_EXISTS);
            // Read back the way users-service does.
            const { pathname } = new URL(upstream.firstCall.args[0].url);
            expect(decodeURIComponent(pathname.split('/by-phone/')[1])).to.equal(lookedUp);
            expect(increment.calledOnce).to.equal(true);
        });
    });

    it('/validate-code still accepts the right code, and spends an attempt on a wrong one', async () => {
        upstream.resolves({ data: {} });
        expect((await request(app).post('/validate-code').send({ verificationCode: CODE })).status).to.equal(201);
        expect(upstream.calledOnce).to.equal(true);

        const wrong = await request(app).post('/validate-code').send({ verificationCode: '12' });
        expect(wrong.status).to.equal(400);
        expect(wrong.body.message).to.equal('Invalid verification code');
        expect(increment.calledTwice).to.equal(true);
    });
});
