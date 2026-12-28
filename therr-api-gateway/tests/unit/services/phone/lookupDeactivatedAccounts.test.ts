/**
 * Signing in by text message reactivates a deactivated account (#3849), so the two sign-in routes ask
 * users-service for those accounts too. Sign-up must not: a deactivated account would block a new one.
 * Only Redis and the call to users-service are replaced.
 */
import { expect } from 'chai';
import express from 'express';
import * as sinon from 'sinon';
import request from 'supertest';
import RedisStore from 'rate-limit-redis';
import * as restRequestModule from '../../../../src/utilities/restRequest';
import redisClient from '../../../../src/store/redisClient';
import phoneRouter from '../../../../src/services/phone/router';

const PHONE = '+13175551234';
const CODE = '123456';

describe('phone account lookup — deactivated accounts (#3849)', () => {
    let sandbox: sinon.SinonSandbox;
    let upstream: sinon.SinonStub;
    const app = express();
    app.use(express.json());
    app.use(phoneRouter);

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        sandbox.stub(RedisStore.prototype, 'increment').resolves({ totalHits: 1, resetTime: new Date(Date.now() + 60000) });
        sandbox.stub(redisClient, 'get').resolves(CODE);
        sandbox.stub(redisClient, 'del').resolves(1);
        // No accounts for sign-in; for /register/start a failure, so nothing goes on to send a text.
        upstream = sandbox.stub(restRequestModule, 'default').resolves({ data: { accountCount: 0, accounts: [] } } as any);
    });

    afterEach(() => sandbox.restore());

    const lookup = async (path: string, body: any = {}) => {
        await request(app).post(path).send({ phoneNumber: PHONE, ...body });
        // /auth/start answers before it looks the number up.
        await new Promise((resolve) => { setTimeout(resolve, 20); });
        return upstream.getCalls().map((call) => call.args[0]).find((config) => config.url.endsWith('/auth/phone/lookup'))?.data;
    };

    it('includes them when signing in', async () => {
        expect(await lookup('/auth/start')).to.deep.include({ isSignIn: true });
        upstream.resetHistory();
        expect(await lookup('/auth/verify', { verificationCode: CODE })).to.deep.include({ isSignIn: true });
    });

    it('leaves them out when signing up', async () => {
        expect(await lookup('/register/verify', { verificationCode: CODE })).to.deep.include({ isSignIn: false });
        upstream.resetHistory();
        upstream.rejects(new Error('users-service unavailable'));
        expect(await lookup('/register/start')).to.deep.include({ isSignIn: false });
    });
});
