/**
 * Who may read and fill the shared copy of a moment, event or space. maps-service decides what a
 * caller may see and adds the caller's own reaction, so an answer given to one signed-in person must
 * never reach anyone else. Only Redis and the call to maps-service are replaced.
 */
import { expect } from 'chai';
import express from 'express';
import jwt from 'jsonwebtoken';
import * as sinon from 'sinon';
import request from 'supertest';
import unauthenticatedPaths from '../../../../src/config/unauthenticatedPaths';
import authenticate from '../../../../src/middleware/authenticate';
import mapsServiceRouter from '../../../../src/services/maps/router';
import redisClient, { redisEphemeralClient } from '../../../../src/store/redisClient';
import * as restRequestModule from '../../../../src/utilities/restRequest';

const AREA_ID = '0b0c9a3e-3f0c-4b0e-9d0a-6a4c1d1f2a3b';
const FULL_BODY = { withMedia: true, withUser: true };

describe('maps details routes: shared cache', () => {
    let sandbox: sinon.SinonSandbox;
    let upstream: sinon.SinonStub;
    let cached: Map<string, string>;
    let app: express.Express;

    before(() => {
        app = express();
        app.use(express.json());
        app.use((authenticate as any).unless({ path: unauthenticatedPaths }));
        app.use('/v1/maps-service', mapsServiceRouter);
    });

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        cached = new Map();
        sandbox.stub(redisClient, 'mget').resolves([null, null]);
        sandbox.stub(redisEphemeralClient, 'get').callsFake((async (key: string) => cached.get(key) || null) as any);
        sandbox.stub(redisEphemeralClient, 'setex').callsFake((async (key: string, ttl: number, value: string) => {
            cached.set(key, value);
            return 'OK';
        }) as any);
        upstream = sandbox.stub(restRequestModule, 'default');
    });

    afterEach(() => {
        sandbox.restore();
    });

    const bearer = (id: string) => ({ authorization: `Bearer ${jwt.sign({ id, userName: id }, process.env.JWT_SECRET as string)}` });
    const details = (area: string, headers: Record<string, string> = {}, body: any = FULL_BODY) => request(app)
        .post(`/v1/maps-service/${area}/${AREA_ID}/details`)
        .set(headers)
        .send(body);
    const refusal = () => Object.assign(new Error('refused'), {
        response: { status: 400, data: { statusCode: 400, message: 'refused' } },
    });

    [['moments', 'moment'], ['events', 'event'], ['spaces', 'space']].forEach(([area, key]) => {
        describe(area, () => {
            it('does not hand what a signed-in person was shown to a signed-out caller', async () => {
                upstream.onFirstCall().resolves({ data: { [key]: { id: AREA_ID, message: 'private' } } });
                upstream.onSecondCall().rejects(refusal());

                const owner = await details(area, bearer('owner'));
                const stranger = await details(area);

                expect(owner.body[key].message).to.equal('private');
                expect(stranger.status).to.equal(400);
                expect(JSON.stringify(stranger.body)).to.not.include('private');
            });

            it('does not show one person\'s reaction to another', async () => {
                upstream.onFirstCall().resolves({ data: { [key]: { id: AREA_ID, reaction: { userHasLiked: true } } } });
                upstream.onSecondCall().resolves({ data: { [key]: { id: AREA_ID } } });

                await details(area, bearer('first'));
                const second = await details(area, bearer('second'));

                expect(upstream.callCount).to.equal(2);
                expect(second.body[key]).to.not.have.property('reaction');
            });

            it('answers a signed-in person from maps-service, not from the signed-out copy', async () => {
                upstream.onFirstCall().resolves({ data: { [key]: { id: AREA_ID }, accessRestricted: true } });
                upstream.onSecondCall().resolves({ data: { [key]: { id: AREA_ID, message: 'for members' } } });

                await details(area);
                const member = await details(area, bearer('member'));

                expect(member.body[key].message).to.equal('for members');
                expect(member.body).to.not.have.property('accessRestricted');
            });

            it('still answers repeat signed-out views from the cache', async () => {
                upstream.resolves({ data: { [key]: { id: AREA_ID, message: 'public' } } });

                await details(area);
                const repeat = await details(area);

                expect(upstream.callCount).to.equal(1);
                expect(repeat.body.cached).to.equal(true);
                expect(repeat.body[key].message).to.equal('public');
            });
        });
    });
});
