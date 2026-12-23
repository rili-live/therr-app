/**
 * Rate limits on the two contact routes: looking contacts up (#3632) and inviting them (#3633).
 *
 * Runs the real middleware registered on the real routes, minus the proxy step, against an
 * in-memory stand-in for the two Redis commands the limiter store uses.
 */
import { expect } from 'chai';
import express from 'express';
import * as sinon from 'sinon';
import request from 'supertest';
import { AccessLevels } from 'therr-js-utilities/constants';
import redisClient from '../../../../src/store/redisClient';

const FIND_PEOPLE = '/users/connections/find-people';
const MULTI_INVITE = '/users/connections/multi-invite';
const LIMITATION_PATH = require.resolve('../../../../src/services/users/limitation/auth');
const ROUTER_PATH = require.resolve('../../../../src/services/users/router');

describe('contact lookup and invite rate limits', () => {
    let sandbox: sinon.SinonSandbox;
    let hits: Map<string, number>;
    let app: express.Express;
    const cachedModules: Record<string, any> = {};

    before(() => {
        sandbox = sinon.createSandbox();
        hits = new Map();
        sandbox.stub(redisClient as any, 'call').callsFake(async (...args: any[]) => {
            if (args[0] === 'SCRIPT') {
                return 'sha';
            }
            const key = String(args[3]);
            hits.set(key, (hits.get(key) || 0) + 1);
            return [hits.get(key), Number(args[5])];
        });

        // The limiter store loads its script when it is constructed, so the modules have to be
        // loaded again with Redis stubbed. The originals go back afterwards for the other suites.
        [LIMITATION_PATH, ROUTER_PATH].forEach((path) => {
            cachedModules[path] = require.cache[path];
            delete require.cache[path];
        });
        // eslint-disable-next-line global-require, import/no-dynamic-require, @typescript-eslint/no-var-requires
        const router = require(ROUTER_PATH).default;

        app = express();
        app.use((req: any, res, next) => {
            // What `authenticate` sets from the token
            req['x-userid'] = req.headers['test-user'];
            req['x-user-access-levels'] = JSON.stringify(req.headers['test-verified'] ? [AccessLevels.MOBILE_VERIFIED] : []);
            next();
        });
        [FIND_PEOPLE, MULTI_INVITE].forEach((path) => {
            const { route } = router.stack.find((layer: any) => layer.route?.path === path && layer.route.methods.post);
            const beforeProxy = route.stack.slice(0, -1).map((layer: any) => layer.handle);
            app.post(path, ...beforeProxy, (req, res) => res.status(200).send({}));
        });
    });

    beforeEach(() => hits.clear());

    after(() => {
        sandbox.restore();
        Object.entries(cachedModules).forEach(([path, cached]) => {
            if (cached) {
                require.cache[path] = cached;
            } else {
                delete require.cache[path];
            }
        });
    });

    const lookUp = (userId: string) => request(app).post(FIND_PEOPLE).set('test-user', userId).send({ contacts: [] });
    const lookUpMany = async (userId: string, count: number) => (await Promise.all(
        Array.from({ length: count }, () => lookUp(userId)),
    )).map(({ status }) => status);
    const invite = (userId: string, isVerified: boolean) => {
        const pending = request(app).post(MULTI_INVITE).set('test-user', userId);
        return (isVerified ? pending.set('test-verified', '1') : pending).send({ inviteList: [] });
    };

    it('lets a full address book sync through, and a second tap after it', async () => {
        expect(await lookUpMany('user-1', 20)).to.deep.equal(Array(20).fill(200));
        expect(await lookUpMany('user-1', 20)).to.deep.equal(Array(20).fill(200));
    });

    it('still refuses lookups past the cap, for that user only', async () => {
        await lookUpMany('user-1', 60);

        const refused = await lookUp('user-1');
        expect(refused.status).to.equal(429);
        expect(refused.body.statusCode).to.equal(429);
        // Same IP, different person
        expect((await lookUp('user-2')).status).to.equal(200);
    });

    it('does not let a client-supplied x-userid header start a new allowance', async () => {
        await lookUpMany('user-1', 60);

        expect((await lookUp('user-1').set('x-userid', 'someone-else')).status).to.equal(429);
    });

    it('keeps a separate, tighter limit on invites', async () => {
        await lookUpMany('user-1', 60);

        const allowed = await invite('user-1', true);
        expect(allowed.status).to.equal(200);
        // 1 per 5 minutes; the shared builder raises it to 25 in development
        const inviteLimit = Number(allowed.headers['ratelimit-limit']);
        expect(inviteLimit).to.equal(process.env.NODE_ENV !== 'development' ? 1 : 25);
        for (let i = 1; i < inviteLimit; i += 1) {
            // eslint-disable-next-line no-await-in-loop
            await invite('user-1', true);
        }
        expect((await invite('user-1', true)).status).to.equal(429);
    });

    it('does not count an invite refused for an unverified phone', async () => {
        const refused = await invite('user-1', false);
        expect(refused.status).to.equal(403);
        expect(refused.body.statusCode).to.equal(403);
        expect(hits.size).to.equal(0);

        expect((await invite('user-1', true)).status).to.equal(200);
    });
});
