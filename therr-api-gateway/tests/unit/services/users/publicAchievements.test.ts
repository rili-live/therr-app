/**
 * GET /users/achievements/:userId/public through the real gate and users router (#3965).
 *
 * The route is open to signed-out callers, so `authenticate` never runs. users-service shows more to a
 * connection than to a stranger, so the caller's id has to come from optional auth, never from the client's header.
 */
import { expect } from 'chai';
import express from 'express';
import jwt from 'jsonwebtoken';
import * as sinon from 'sinon';
import request from 'supertest';
import unauthenticatedPaths from '../../../../src/config/unauthenticatedPaths';
import authenticate from '../../../../src/middleware/authenticate';
import usersServiceRouter from '../../../../src/services/users/router';
import redisClient from '../../../../src/store/redisClient';
import * as restRequestModule from '../../../../src/utilities/restRequest';

const TARGET_ID = '6f1d1c1e-2b1a-4f5e-8c3d-000000000001';
const PATH = `/v1/users-service/users/achievements/${TARGET_ID}/public`;

describe('public achievements route', () => {
    let sandbox: sinon.SinonSandbox;
    let app: express.Express;
    let upstream: sinon.SinonStub;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        sandbox.stub(redisClient, 'mget').resolves([null, null]);
        upstream = sandbox.stub(restRequestModule, 'default').resolves({ data: [] } as any);
        app = express();
        app.use(authenticate.unless({ path: unauthenticatedPaths as any }));
        app.use('/v1/users-service', usersServiceRouter);
    });

    afterEach(() => {
        sandbox.restore();
    });

    it('tells users-service who a signed-in caller is', async () => {
        const token = jwt.sign({ id: 'viewer-id' }, process.env.JWT_SECRET as string, { expiresIn: '1d' });

        const res = await request(app).get(PATH).set('authorization', `Bearer ${token}`);

        expect(res.status).to.equal(200);
        expect(upstream.firstCall.args[0].headers['x-userid']).to.equal('viewer-id');
    });

    it('lets a signed-out caller through as nobody, whatever id they send', async () => {
        const res = await request(app).get(PATH).set('x-userid', TARGET_ID);

        expect(res.status).to.equal(200);
        expect(upstream.firstCall.args[0].headers['x-userid']).to.equal('');
    });
});
