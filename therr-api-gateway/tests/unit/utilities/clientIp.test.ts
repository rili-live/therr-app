import { expect } from 'chai';
import express from 'express';
import * as sinon from 'sinon';
import request from 'supertest';
import RedisStore from 'rate-limit-redis';
import { getClientIp, getClientIpKey } from '../../../src/utilities/clientIp';
import { loginAttemptLimiter } from '../../../src/services/users/limitation/auth';
import { phoneAuthStartLimiter } from '../../../src/services/phone/limitation/phone';
import { createMomentLimiter } from '../../../src/services/maps/limitation/map';
import { genericRateLimiter } from '../../../src/middleware/rateLimiters';

const CLOUDFLARE = '104.22.118.31';
const OTHER_CLOUDFLARE = '172.68.70.183';
const VISITOR = '203.0.113.7';

const buildReq = (ip: string | undefined, visitorIp?: string) => ({
    ip,
    headers: visitorIp === undefined ? {} : { 'cf-connecting-ip': visitorIp },
});

describe('getClientIp (#3674)', () => {
    it('takes the visitor address from Cloudflare', () => {
        expect(getClientIp(buildReq(CLOUDFLARE, VISITOR))).to.equal(VISITOR);
        expect(getClientIp(buildReq(`::ffff:${CLOUDFLARE}`, VISITOR))).to.equal(VISITOR);
        expect(getClientIp(buildReq('2606:4700::1', '2001:db8::1'))).to.equal('2001:db8::1');
    });

    it('ignores the header from anyone who is not Cloudflare', () => {
        expect(getClientIp(buildReq('198.51.100.9', VISITOR))).to.equal('198.51.100.9');
        expect(getClientIp(buildReq('10.8.0.4', VISITOR))).to.equal('10.8.0.4');
        expect(getClientIp(buildReq('2001:db8::9', VISITOR))).to.equal('2001:db8::9');
    });

    it('falls back to the connection address when the header is missing or not one address', () => {
        ['', 'unknown', `${VISITOR}, 198.51.100.9`].forEach((value) => {
            expect(getClientIp(buildReq(CLOUDFLARE, value))).to.equal(CLOUDFLARE);
        });
        expect(getClientIp(buildReq(CLOUDFLARE))).to.equal(CLOUDFLARE);
        expect(getClientIp(buildReq(undefined, VISITOR))).to.equal(undefined);
    });

    it('counts an IPv6 subscriber once, however many addresses they use', () => {
        expect(getClientIpKey(buildReq(CLOUDFLARE, '2001:db8:1:2::1')))
            .to.equal(getClientIpKey(buildReq(CLOUDFLARE, '2001:db8:1:2:aaaa::9')));
        expect(getClientIpKey(buildReq(CLOUDFLARE, '2001:db8:1:2::1')))
            .to.not.equal(getClientIpKey(buildReq(CLOUDFLARE, '2001:db8:1:3::1')));
    });
});

describe('what the rate limits count under (#3674)', () => {
    let sandbox: sinon.SinonSandbox;
    let keys: string[];

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        keys = [];
        sandbox.stub(RedisStore.prototype, 'increment').callsFake(async (key: string) => {
            keys.push(key);
            return { totalHits: 1, resetTime: new Date() };
        });
    });

    afterEach(() => {
        sandbox.restore();
    });

    // As in production: the ingress appends the address that connected to it, and `trust proxy` is 1.
    const buildApp = (limiter) => {
        const app = express();
        app.set('trust proxy', 1);
        app.use(limiter, (req, res) => res.sendStatus(200));
        return app;
    };
    const send = (app, connectedFrom: string, visitorIp: string) => request(app)
        .post('/')
        .set({ 'x-forwarded-for': `${visitorIp}, ${connectedFrom}`, 'cf-connecting-ip': visitorIp })
        .expect(200);

    Object.entries({ loginAttemptLimiter, phoneAuthStartLimiter, createMomentLimiter }).forEach(([name, limiter]) => {
        it(`${name}: strangers behind one Cloudflare server are counted apart, and one visitor as one`, async () => {
            const app = buildApp(limiter);
            await send(app, CLOUDFLARE, VISITOR);
            await send(app, CLOUDFLARE, '203.0.113.8');
            await send(app, OTHER_CLOUDFLARE, VISITOR);

            expect(keys[0]).to.not.equal(keys[1]);
            expect(keys[0]).to.equal(keys[2]);
        });

        it(`${name}: a made-up header does not buy a fresh allowance`, async () => {
            const app = buildApp(limiter);
            await send(app, '198.51.100.9', VISITOR);
            await send(app, '198.51.100.9', '203.0.113.8');

            expect(keys[0]).to.equal(keys[1]);
        });
    });

    // therr.com renders pages through this API from one or two addresses, above this limit's allowance.
    it('the general limit still counts by connection, so our own web server is not refused', async () => {
        const app = buildApp(genericRateLimiter);
        await send(app, CLOUDFLARE, VISITOR);
        await send(app, OTHER_CLOUDFLARE, VISITOR);

        expect(keys[0]).to.not.equal(keys[1]);
    });
});
