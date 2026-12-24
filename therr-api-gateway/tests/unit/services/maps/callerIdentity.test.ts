/**
 * Whose data the maps search routes answer with, driven through the real path list, `authenticate`
 * and maps router. Only Redis and the call to maps-service are replaced.
 */
import { expect } from 'chai';
import express from 'express';
import jwt from 'jsonwebtoken';
import * as sinon from 'sinon';
import request from 'supertest';
import unauthenticatedPaths from '../../../../src/config/unauthenticatedPaths';
import authenticate from '../../../../src/middleware/authenticate';
import mapsServiceRouter from '../../../../src/services/maps/router';
import redisClient from '../../../../src/store/redisClient';
import * as restRequestModule from '../../../../src/utilities/restRequest';

const CLIENT_HEADERS = {
    'x-userid': 'some-other-user',
    'x-user-access-levels': '["user.super.admin"]',
    'x-organizations': '{"some-org":["admin"]}',
};
const ANONYMOUS = {
    'x-userid': '', 'x-username': '', 'x-user-access-levels': '', 'x-organizations': '',
};
const SEARCH = '?query=drafts-only&itemsPerPage=20&pageNumber=1&longitude=-83&latitude=42';

describe('maps search routes: caller identity', () => {
    let sandbox: sinon.SinonSandbox;
    let upstream: sinon.SinonStub;
    let app: express.Express;

    before(() => {
        app = express();
        app.use(express.json());
        app.use((authenticate as any).unless({ path: unauthenticatedPaths }));
        app.use('/v1/maps-service', mapsServiceRouter);
    });

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        sandbox.stub(redisClient, 'mget').resolves([null, null]);
        upstream = sandbox.stub(restRequestModule, 'default').resolves({ data: { results: [] } } as any);
    });

    afterEach(() => {
        sandbox.restore();
    });

    const search = (path: string, headers: Record<string, string> = {}) => request(app)
        .post(`/v1/maps-service/${path}${SEARCH}`)
        .set({ ...CLIENT_HEADERS, ...headers })
        .send({});
    const bearer = () => ({ authorization: `Bearer ${jwt.sign({ id: 'caller', userName: 'me' }, process.env.JWT_SECRET as string)}` });

    ['events', 'moments', 'spaces'].forEach((area) => {
        it(`refuses ${area}/search/me without a token`, async () => {
            const res = await search(`${area}/search/me`);

            expect(res.status).to.equal(401);
            expect(upstream.called).to.equal(false);
        });

        it(`answers ${area}/search/me for the user in the token`, async () => {
            const res = await search(`${area}/search/me`, bearer());

            expect(res.status).to.equal(200);
            expect(upstream.firstCall.args[0].headers['x-userid']).to.equal('caller');
            expect(upstream.firstCall.args[0].headers['x-user-access-levels']).to.equal('[]');
        });

        it(`answers the public ${area}/search as anonymous without a token`, async () => {
            const res = await search(`${area}/search`);

            expect(res.status).to.equal(200);
            expect(upstream.firstCall.args[0].headers).to.include(ANONYMOUS);
        });
    });

    it('keeps the searches behind public space pages open, as anonymous', async () => {
        const statuses = [
            (await search('events/search/for-space-ids')).status,
            (await search('moments/search/for-space-ids')).status,
            (await search('spaces/list')).status,
        ];

        expect(statuses).to.deep.equal([200, 200, 200]);
        upstream.getCalls().forEach((call) => expect(call.args[0].headers).to.include(ANONYMOUS));
    });
});
