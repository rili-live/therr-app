/** GET /users/mention-suggestions through the real users router: validation, routing and its rate limit (#3757). */
import { expect } from 'chai';
import express from 'express';
import * as sinon from 'sinon';
import request from 'supertest';
import RedisStore from 'rate-limit-redis';
import usersServiceRouter from '../../../../src/services/users/router';
import * as restRequestModule from '../../../../src/utilities/restRequest';

const ID = '6f1d1c1e-2b1a-4f5e-8c3d-000000000001';

describe('mention suggestions route', () => {
    let sandbox: sinon.SinonSandbox;
    let app: express.Express;
    let upstream: sinon.SinonStub;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        const hits: Record<string, number> = {};
        sandbox.stub(RedisStore.prototype, 'increment').callsFake(async function increment(this: any, key: string) {
            const storeKey = this.prefixKey(key);
            hits[storeKey] = (hits[storeKey] || 0) + 1;
            return { totalHits: hits[storeKey], resetTime: new Date(Date.now() + this.windowMs) };
        });
        upstream = sandbox.stub(restRequestModule, 'default').resolves({ data: { suggestions: [] } } as any);
        app = express();
        // Stands in for `authenticate`, which sets this from the token
        app.use((req: any, res, next) => {
            req['x-userid'] = req.headers['test-user'];
            next();
        });
        app.use(usersServiceRouter);
    });

    afterEach(() => {
        sandbox.restore();
    });

    const ask = (query: Record<string, string>, userId = 'user-1') => request(app)
        .get('/users/mention-suggestions')
        .set('test-user', userId)
        .query(query);

    it('passes the query on, and accepts an empty one', async () => {
        expect((await ask({ context: 'post', query: '' })).status).to.equal(200);
        expect((await ask({ context: 'post' })).status).to.equal(200);
        expect((await ask({ context: 'group', contextId: ID, query: 'sam' })).status).to.equal(200);
        expect(upstream.lastCall.args[0].url).to.contain(`/users/mention-suggestions?context=group&contextId=${ID}&query=sam`);
    });

    it('refuses a missing or unknown context, a missing id and an overlong query', async () => {
        const refused = await Promise.all([
            ask({}),
            ask({ context: 'nearby' }),
            ask({ context: 'pact' }),
            ask({ context: 'reply', contextId: '12' }),
            ask({ context: 'post', query: 'a'.repeat(51) }),
        ]);
        expect(refused.map((res) => res.status)).to.deep.equal([400, 400, 400, 400, 400]);
        expect(upstream.called).to.equal(false);
    });

    it('leaves room for fast typing, and stops a runaway client without affecting others', async () => {
        const answers = await Promise.all(Array.from({ length: 120 }, () => ask({ context: 'post' })));
        expect(answers.every((res) => res.status === 200)).to.equal(true);
        expect((await ask({ context: 'post' })).status).to.equal(429);
        expect((await ask({ context: 'post' }, 'user-2')).status).to.equal(200);
    });
});
