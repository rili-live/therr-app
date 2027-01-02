/**
 * A number we will not text, driven through the real phone router.
 *
 * The refusal used to come after the rate limiter, so it cost one of the two attempts per 5 minutes:
 * someone who then corrected the number read "Too many attempts". Only Redis, Twilio (tests/setup.ts)
 * and the call to users-service are replaced.
 */
import http from 'http';
import { AddressInfo } from 'net';
import { expect } from 'chai';
import express from 'express';
import * as sinon from 'sinon';
import request from 'supertest';
import RedisStore from 'rate-limit-redis';
import { ErrorCodes } from 'therr-js-utilities/constants';
import * as restRequestModule from '../../../../src/utilities/restRequest';
import { APP_CHECK_ERROR_HEADER, readAppCheckHeaders } from '../../../../src/services/phone/appAttestation';

const US_NUMBER = '+13175551234';
// Allowed by the policy, but only with a valid App Check token.
const UK_NUMBER = '+447400123456';
// Not in the policy at all.
const BOLIVIA_NUMBER = '+59171234567';

/** Loads the router with production limits: development raises them to 10, and they are read at import. */
const loadProductionRouter = () => {
    const paths = ['router', 'limitation/phone'].map((file) => require.resolve(`../../../../src/services/phone/${file}`));
    const cached = paths.map((path) => require.cache[path]);
    const originalEnv = process.env.NODE_ENV;

    paths.forEach((path) => delete require.cache[path]);
    process.env.NODE_ENV = 'production';
    try {
        // eslint-disable-next-line global-require, import/no-dynamic-require, @typescript-eslint/no-var-requires
        return require(paths[0]).default;
    } finally {
        process.env.NODE_ENV = originalEnv;
        paths.forEach((path, index) => {
            if (cached[index]) {
                require.cache[path] = cached[index];
            } else {
                delete require.cache[path];
            }
        });
    }
};

describe('refuseUntextableRegion', () => {
    let sandbox: sinon.SinonSandbox;
    let app: express.Express;
    let hits: Record<string, number>;
    let upstream: sinon.SinonStub;
    let originalMode: string | undefined;

    before(() => {
        app = express();
        app.use(express.json());
        app.use(loadProductionRouter());
    });

    beforeEach(() => {
        originalMode = process.env.SMS_APP_CHECK_MODE;
        delete process.env.SMS_APP_CHECK_MODE;
        sandbox = sinon.createSandbox();
        hits = {};
        sandbox.stub(RedisStore.prototype, 'increment').callsFake(async function increment(this: any, key: string) {
            hits[key] = (hits[key] || 0) + 1;
            return { totalHits: hits[key], resetTime: new Date(Date.now() + this.windowMs) };
        });
        sandbox.stub(RedisStore.prototype, 'decrement').callsFake(async (key: string) => {
            hits[key] -= 1;
        });
        // An account limit refusal, so a request that gets past the limiter stops before Redis and Twilio.
        upstream = sandbox.stub(restRequestModule, 'default').rejects({
            response: { data: { statusCode: 400, errorCode: ErrorCodes.TOO_MANY_ACCOUNTS } },
        });
    });

    afterEach(() => {
        sandbox.restore();
        if (originalMode === undefined) {
            delete process.env.SMS_APP_CHECK_MODE;
        } else {
            process.env.SMS_APP_CHECK_MODE = originalMode;
        }
    });

    const send = (path: string, phoneNumber: string) => request(app).post(path).send({ phoneNumber });
    const attemptsSpent = () => Object.values(hits).reduce((sum, count) => sum + count, 0);

    ['/verify', '/register/start'].forEach((path) => {
        [BOLIVIA_NUMBER, UK_NUMBER].forEach((phoneNumber) => {
            it(`${path} keeps giving the real reason for ${phoneNumber}, and spends no attempt`, async () => {
                for (let i = 0; i < 6; i += 1) {
                    // eslint-disable-next-line no-await-in-loop
                    const response = await send(path, phoneNumber);
                    expect(response.status).to.equal(405);
                    expect(response.body.errorCode).to.equal(ErrorCodes.INVALID_REGION);
                }

                expect(attemptsSpent()).to.equal(0);
            });

            // The answer is not rate limited, so it must not say whether the number has an account.
            it(`${path} refuses ${phoneNumber} without looking up its accounts`, async () => {
                await send(path, phoneNumber);

                expect(upstream.called).to.equal(false);
            });
        });
    });

    it('still limits numbers we do text', async () => {
        expect((await send('/verify', US_NUMBER)).status).to.equal(400);
        expect((await send('/verify', US_NUMBER)).status).to.equal(400);
        expect((await send('/verify', US_NUMBER)).status).to.equal(429);
    });

    [
        { name: 'answers with a server error', error: { response: { status: 500, data: { statusCode: 500 } } } },
        { name: 'does not answer', error: new Error('connect ECONNREFUSED') },
    ].forEach(({ name, error }) => it(`asks to try again, and sends no code, when the number lookup ${name} (#3955)`, async () => {
        const refusal = { response: { data: { statusCode: 400, errorCode: ErrorCodes.TOO_MANY_ACCOUNTS } } };
        upstream.rejects(error);
        for (let i = 0; i < 4; i += 1) {
            // eslint-disable-next-line no-await-in-loop
            const response = await send('/verify', US_NUMBER);
            expect(response.status).to.equal(503);
            expect(response.body.message).to.contain('try again');
        }

        // None of those cost an attempt, and the limit is there again afterwards
        upstream.rejects(refusal);
        expect((await send('/verify', US_NUMBER)).status).to.equal(400);
        expect((await send('/verify', US_NUMBER)).status).to.equal(400);
        expect((await send('/verify', US_NUMBER)).status).to.equal(429);
    }));

    it('keeps the attempt spent when the client hangs up before the answer', async () => {
        const server = app.listen(0);
        const hangUpDuringLookup = () => new Promise<void>((resolve) => {
            const client = http.request({
                port: (server.address() as AddressInfo).port,
                path: '/verify',
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
            });
            client.on('error', () => undefined);
            upstream.callsFake(async () => {
                client.destroy();
                // Long enough for the server to see the connection close
                await new Promise((done) => { setTimeout(done, 50); });
                setTimeout(resolve, 10);
                throw Object.assign(new Error('refused'), {
                    response: { data: { statusCode: 400, errorCode: ErrorCodes.TOO_MANY_ACCOUNTS } },
                });
            });
            client.end(JSON.stringify({ phoneNumber: US_NUMBER }));
        });

        try {
            await hangUpDuringLookup();
            await hangUpDuringLookup();
        } finally {
            server.close();
        }

        expect(attemptsSpent()).to.equal(2);
    });

    it('lets someone correct the number after refusals', async () => {
        await send('/verify', BOLIVIA_NUMBER);
        await send('/verify', BOLIVIA_NUMBER);

        const corrected = await send('/verify', US_NUMBER);
        expect(corrected.body.errorCode).to.equal(ErrorCodes.USER_EXISTS);
    });

    it('passes a number it cannot read on to the route, at the cost of an attempt', async () => {
        expect((await send('/register/start', 'not-a-number')).status).to.equal(400);
        expect(attemptsSpent()).to.equal(1);
    });

    it('asks for no token when App Check is off, and leaves the refusal to the route in enforce mode', async () => {
        process.env.SMS_APP_CHECK_MODE = 'off';
        expect((await send('/verify', UK_NUMBER)).status).to.equal(400);
        process.env.SMS_APP_CHECK_MODE = 'enforce';
        expect((await send('/verify', UK_NUMBER)).status).to.equal(400);
        expect((await send('/verify', BOLIVIA_NUMBER)).status).to.equal(405);
    });

    it('reads the reason the app gives for having no token, capped in length', () => {
        expect(readAppCheckHeaders({ [APP_CHECK_ERROR_HEADER]: 'timeout' }).clientError).to.equal('timeout');
        expect(readAppCheckHeaders({ [APP_CHECK_ERROR_HEADER]: 'x'.repeat(500) }).clientError).to.have.lengthOf(200);
        expect(readAppCheckHeaders({}).clientError).to.equal(undefined);
    });
});
