/**
 * Rate limits on the contact, friend-request and group-join routes, driven through the real users router.
 *
 * `find-people` (a lookup) used to share the invite limiter's one request per 5 minutes, while the
 * app sends one request per 500 contacts, all at once. Seven of the ten people who used it in two
 * weeks were refused (#3632). `multi-invite` ran its limiter before `authorize`, so a refusal for an
 * unverified phone used up the invite the person was about to retry (#3633).
 *
 * Only Redis and the call to users-service are replaced. The limiters, their order on the route and
 * their keys are the real ones.
 */
import { expect } from 'chai';
import express from 'express';
import * as sinon from 'sinon';
import request from 'supertest';
import RedisStore from 'rate-limit-redis';
import { AccessLevels } from 'therr-js-utilities/constants';
import * as restRequestModule from '../../../../src/utilities/restRequest';

const FIND_PEOPLE = '/users/connections/find-people';
const CONNECT = '/users/connections';
const JOIN_GROUP = '/users-groups';
const MULTI_INVITE = '/users/connections/multi-invite';

/**
 * Loads the router with production limits. Every limiter reads NODE_ENV once, at import, and
 * development raises the small ones to 25.
 */
const loadProductionRouter = () => {
    const routerPath = require.resolve('../../../../src/services/users/router');
    const limitersPath = require.resolve('../../../../src/services/users/limitation/auth');
    const cached = { [routerPath]: require.cache[routerPath], [limitersPath]: require.cache[limitersPath] };
    const originalEnv = process.env.NODE_ENV;

    delete require.cache[routerPath];
    delete require.cache[limitersPath];
    process.env.NODE_ENV = 'production';
    try {
        // eslint-disable-next-line global-require, import/no-dynamic-require, @typescript-eslint/no-var-requires
        return require(routerPath).default;
    } finally {
        process.env.NODE_ENV = originalEnv;
        Object.entries(cached).forEach(([path, module]) => {
            if (module) {
                require.cache[path] = module;
            } else {
                delete require.cache[path];
            }
        });
    }
};

describe('contact lookup and invite rate limits', () => {
    let sandbox: sinon.SinonSandbox;
    let app: express.Express;
    let upstream: sinon.SinonStub;

    before(() => {
        const router = loadProductionRouter();
        app = express();
        // Stands in for `authenticate`, which sets these from the token rather than from headers.
        app.use((req: any, res, next) => {
            req['x-userid'] = req.headers['test-user'];
            req['x-user-access-levels'] = JSON.stringify(req.headers['test-verified'] ? [AccessLevels.MOBILE_VERIFIED] : []);
            next();
        });
        app.use(router);
    });

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        const hits: Record<string, number> = {};
        sandbox.stub(RedisStore.prototype, 'increment').callsFake(async function increment(this: any, key: string) {
            const storeKey = this.prefixKey(key);
            hits[storeKey] = (hits[storeKey] || 0) + 1;
            return { totalHits: hits[storeKey], resetTime: new Date(Date.now() + this.windowMs) };
        });
        upstream = sandbox.stub(restRequestModule, 'default').resolves({ data: { matchedUsers: [] } } as any);
    });

    afterEach(() => {
        sandbox.restore();
    });

    const lookUp = (userId: string, headers: Record<string, string> = {}) => request(app)
        .post(FIND_PEOPLE)
        .set({ 'test-user': userId, ...headers })
        .send({ contacts: [] });
    const invite = (userId: string, isVerified = true) => request(app)
        .post(MULTI_INVITE)
        .set({ 'test-user': userId, ...(isVerified ? { 'test-verified': 'yes' } : {}) })
        .send({ inviteList: [] });
    const connect = (userId: string) => request(app)
        .post(CONNECT)
        .set({ 'test-user': userId })
        .send({ requestingUserId: userId, acceptingUserId: 'someone' });
    const joinGroup = (userId: string) => request(app)
        .post(JOIN_GROUP)
        .set({ 'test-user': userId })
        .send({ groupId: 'some-group' });
    const statuses = async (requests: PromiseLike<request.Response>[]) => (await Promise.all(requests)).map((res) => res.status);
    const times = <T>(count: number, build: () => T): T[] => Array.from({ length: count }, build);

    it('lets a full contact sync through, and a second tap straight after it', async () => {
        expect(await statuses(times(20, () => lookUp('user-1')))).to.deep.equal(Array(20).fill(200));
        expect(await statuses(times(20, () => lookUp('user-1')))).to.deep.equal(Array(20).fill(200));
    });

    it('still refuses lookups beyond the cap, for that user only', async () => {
        expect(await statuses(times(60, () => lookUp('user-1')))).to.deep.equal(Array(60).fill(200));

        const refused = await lookUp('user-1');
        expect(refused.status).to.equal(429);
        // The mobile interceptor hands callers this body and nothing else, so they read the status here.
        expect(refused.body.statusCode).to.equal(429);
        expect((await lookUp('user-2')).status).to.equal(200);
    });

    it('does not let a client pick its own bucket with an x-userid header', async () => {
        await Promise.all(times(60, () => lookUp('user-1')));

        expect((await lookUp('user-1', { 'x-userid': 'someone-else' })).status).to.equal(429);
    });

    it('keeps a separate limit on invites', async () => {
        await Promise.all(times(60, () => lookUp('user-1')));

        expect(await statuses(times(5, () => invite('user-1')))).to.deep.equal(Array(5).fill(200));
        expect((await invite('user-1')).status).to.equal(429);
    });

    it('does not count a refusal for an unverified phone against the invite limit', async () => {
        const refused = await statuses(times(10, () => invite('user-1', false)));
        expect(refused).to.deep.equal(Array(10).fill(403));
        expect(upstream.called).to.equal(false);

        expect(await statuses(times(5, () => invite('user-1')))).to.deep.equal(Array(5).fill(200));
    });

    // Every request here comes from one IP address, so this also covers people behind a shared one.
    it('lets a new user add many friends in a row, and caps friend requests per user', async () => {
        expect(await statuses(times(30, () => connect('user-1')))).to.deep.equal(Array(30).fill(200));

        const refused = await connect('user-1');
        expect(refused.status).to.equal(429);
        expect(refused.body.statusCode).to.equal(429);
        expect((await connect('user-2')).status).to.equal(200);
    });

    // Joining used the limit meant for creating groups: 3 a day, counted per IP address.
    it('lets someone join many groups in a row, and caps joins per user', async () => {
        expect(await statuses(times(30, () => joinGroup('user-1')))).to.deep.equal(Array(30).fill(200));

        const refused = await joinGroup('user-1');
        expect(refused.status).to.equal(429);
        expect(refused.body.statusCode).to.equal(429);
        expect((await joinGroup('user-2')).status).to.equal(200);
    });
});
