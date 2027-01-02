/**
 * The gateway takes the caller from the token, so a route must not also ask for the `x-userid` header the
 * client sends. Some requests arrive without it (mostly from Google Play's test devices), and every feed
 * answered them with a 400. API keys were refused the same way.
 * Driven through the real path list, `authenticate` and routers; only Redis and the services are replaced.
 */
import crypto from 'crypto';
import { expect } from 'chai';
import express from 'express';
import jwt from 'jsonwebtoken';
import * as sinon from 'sinon';
import request from 'supertest';
import unauthenticatedPaths from '../../../../src/config/unauthenticatedPaths';
import authenticate from '../../../../src/middleware/authenticate';
import restrictApiKeyAccess from '../../../../src/middleware/restrictApiKeyAccess';
import mapsServiceRouter from '../../../../src/services/maps/router';
import reactionsServiceRouter from '../../../../src/services/reactions/router';
import usersServiceRouter from '../../../../src/services/users/router';
import * as redisClientModule from '../../../../src/store/redisClient';
import * as restRequestModule from '../../../../src/utilities/restRequest';

const ID = '568bf5d2-8595-4fd6-95da-32cc318618d3';
const FEED = { offset: 0, blockedUsers: [], shouldHideMatureContent: true };
const LIST = { name: 'Coffee' };

const ROUTES: [string, string, object?][] = [
    ...['events', 'moments', 'spaces', 'thoughts'].flatMap((type): [string, string, object?][] => [
        ['post', `/v1/reactions-service/${type}/active/search`, FEED],
        ['post', `/v1/reactions-service/${type}/bookmarked/search`, FEED],
    ]),
    ...['events', 'moments', 'spaces'].map((type): [string, string, object?] => (
        ['post', `/v1/reactions-service/${type}/active/search/ids`, { ...FEED, momentIds: [ID] }])),
    ...['event', 'moment', 'space', 'thought'].flatMap((type): [string, string, object?][] => [
        ['get', `/v1/reactions-service/${type}-reactions`],
        ['get', `/v1/reactions-service/${type}-reactions/${ID}`],
        ['post', `/v1/reactions-service/${type}-reactions/${ID}`, { userHasLiked: true }],
        ['post', `/v1/reactions-service/${type}-reactions/find/dynamic`, { [`${type}Ids`]: [ID] }],
    ]),
    ['get', '/v1/reactions-service/user-lists'],
    ['post', '/v1/reactions-service/user-lists', LIST],
    ['get', `/v1/reactions-service/user-lists/${ID}`],
    ['patch', `/v1/reactions-service/user-lists/${ID}`, LIST],
    ['delete', `/v1/reactions-service/user-lists/${ID}`],
    ['get', `/v1/reactions-service/user-lists/for-space/${ID}`],
    ['post', `/v1/reactions-service/user-lists/${ID}/spaces`, { spaceId: ID }],
    ['delete', `/v1/reactions-service/user-lists/${ID}/spaces/${ID}`],
    ['get', `/v1/maps-service/spaces/${ID}/corrections/summary`],
    ['post', '/v1/maps-service/moments/integrated', { platform: 'instagram', accessToken: 'token', mediaId: '1' }],
    ['post', '/v1/maps-service/moments/integrated/dynamic', { platform: 'instagram', media: {}, userId: ID }],
    ['post', `/v1/users-service/thoughts/${ID}/details`, {}],
];

describe('signed-in routes: caller identity', () => {
    let sandbox: sinon.SinonSandbox;
    let upstream: sinon.SinonStub;
    let app: express.Express;

    before(() => {
        app = express();
        app.use(express.json());
        app.use((authenticate as any).unless({ path: unauthenticatedPaths }));
        app.use(restrictApiKeyAccess);
        app.use('/v1/reactions-service', reactionsServiceRouter);
        app.use('/v1/maps-service', mapsServiceRouter);
        app.use('/v1/users-service', usersServiceRouter);
    });

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        sandbox.stub(redisClientModule.default, 'mget').resolves([null, null]);
        upstream = sandbox.stub(restRequestModule, 'default').resolves({ data: {} } as any);
    });

    afterEach(() => {
        sandbox.restore();
    });

    const token = () => jwt.sign({ id: 'caller', userName: 'me' }, process.env.JWT_SECRET as string);

    ROUTES.forEach(([method, path, body]) => {
        it(`${method.toUpperCase()} ${path} needs only a token`, async () => {
            const res = await request(app)[method](path).set('authorization', `Bearer ${token()}`).send(body);

            expect(res.status, JSON.stringify(res.body)).to.equal(200);
            expect(upstream.firstCall.args[0].headers['x-userid']).to.equal('caller');
        });

        it(`${method.toUpperCase()} ${path} refuses an x-userid without a token`, async () => {
            const res = await request(app)[method](path).set('x-userid', 'caller').send(body);

            expect(res.status).to.equal(401);
            expect(upstream.called).to.equal(false);
        });
    });

    describe('with only an API key', () => {
        const API_KEY = `therr_sk_0123abcd_${'a'.repeat(32)}`;

        beforeEach(() => {
            sandbox.stub(redisClientModule.default, 'get').resolves(JSON.stringify({
                userId: 'key-owner',
                userName: 'bot',
                accessLevels: [],
                organizations: {},
                keyPrefix: '0123abcd',
                keyHash: crypto.createHash('sha256').update(API_KEY).digest('hex'),
            }));
        });

        const allowed: [string, string, object?][] = [
            ['get', `/v1/reactions-service/moment-reactions/${ID}`],
            ['get', '/v1/reactions-service/user-lists'],
            ['post', `/v1/reactions-service/thought-reactions/${ID}`, { userHasLiked: true }],
            ['get', `/v1/maps-service/spaces/${ID}/corrections/summary`],
        ];
        allowed.forEach(([method, path, body]) => {
            it(`answers ${method.toUpperCase()} ${path} for the key's owner`, async () => {
                const res = await request(app)[method](path).set('x-api-key', API_KEY).send(body);

                expect(res.status, JSON.stringify(res.body)).to.equal(200);
                expect(upstream.firstCall.args[0].headers['x-userid']).to.equal('key-owner');
            });
        });

        it('still refuses the reaction writes a key may not make', async () => {
            const res = await request(app).post(`/v1/reactions-service/moment-reactions/${ID}`)
                .set('x-api-key', API_KEY).send({ userHasLiked: true });

            expect(res.status).to.equal(403);
            expect(upstream.called).to.equal(false);
        });
    });
});
