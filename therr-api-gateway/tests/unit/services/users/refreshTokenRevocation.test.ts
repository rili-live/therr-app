/**
 * Per-device logout (#3378).
 *
 * users-service stamps every refresh token `trk` and puts its `jti` on the paired id token as `rjti`
 * (`userHelpers.ts`). The gateway records each stamped token in Redis on every route that mints one,
 * logout deletes the logged-out device's key, and the refresh route treats a stamped token with no
 * key as revoked. Refusing it is behind REFRESH_TOKEN_REVOCATION_ENFORCED until Redis is persistent.
 */
import { expect } from 'chai';
import jwt from 'jsonwebtoken';
import * as sinon from 'sinon';
import redisClient, { retireRotatedRefreshToken, ROTATED_REFRESH_TOKEN_GRACE_SECONDS } from '../../../../src/store/redisClient';
import usersServiceRouter, {
    isTrackedRefreshTokenRevoked,
    refuseRevokedRefreshToken,
    trackIssuedRefreshToken,
} from '../../../../src/services/users/router';

// The tracker does not await the Redis write (it must never delay a sign-in), so let it land.
const flush = () => new Promise((resolve) => { setImmediate(resolve); });

const SECRET = 'test-secret';
const refreshTokenFor = (claims: Record<string, any>) => jwt.sign({ type: 'refresh', ...claims }, SECRET, { expiresIn: '30d' });

describe('refresh token revocation (#3378)', () => {
    let sandbox: sinon.SinonSandbox;
    let store: Map<string, string>;
    let expireStub: sinon.SinonStub;
    const originalFlag = process.env.REFRESH_TOKEN_REVOCATION_ENFORCED;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        store = new Map();
        // A minimal in-memory Redis, so what one step writes is what the next reads back
        sandbox.stub(redisClient, 'set').callsFake(async (key: any, value: any) => {
            store.set(String(key), String(value));
            return 'OK' as any;
        });
        sandbox.stub(redisClient, 'get').callsFake(async (key: any) => store.get(String(key)) ?? null);
        sandbox.stub(redisClient, 'del').callsFake(async (...keys: any[]) => {
            keys.flat().forEach((key) => store.delete(String(key)));
            return keys.length as any;
        });
        expireStub = sandbox.stub(redisClient, 'expire').resolves(1 as any);
        sandbox.stub(redisClient, 'scan').resolves(['0', []] as any);
    });

    afterEach(() => {
        sandbox.restore();
        if (originalFlag === undefined) {
            delete process.env.REFRESH_TOKEN_REVOCATION_ENFORCED;
        } else {
            process.env.REFRESH_TOKEN_REVOCATION_ENFORCED = originalFlag;
        }
    });

    // The step that runs just before /auth/logout is proxied to users-service
    const logOut = async (accessClaims: Record<string, any>) => {
        const { route } = (usersServiceRouter as any).stack.find((layer: any) => layer.route?.path === '/auth/logout');
        const revocationStep = route.stack[route.stack.length - 2].handle;
        const token = jwt.sign({
            jti: 'access-jti', id: 'user-1', brand: 'habits', ...accessClaims,
        }, SECRET, { expiresIn: '1d' });
        await revocationStep({ headers: { authorization: `Bearer ${token}` }, body: { userName: 'tester' } }, {}, sandbox.stub());
    };

    it('a recorded token is live, and logging out that device revokes it and only it', async () => {
        const phone = refreshTokenFor({
            jti: 'phone', id: 'user-1', brand: 'habits', trk: 1,
        });
        const laptop = refreshTokenFor({
            jti: 'laptop', id: 'user-1', brand: 'habits', trk: 1,
        });
        trackIssuedRefreshToken({ refreshToken: phone });
        trackIssuedRefreshToken({ refreshToken: laptop });
        await flush();

        expect(await isTrackedRefreshTokenRevoked(phone)).to.be.eq(false);

        await logOut({ rjti: 'phone' });

        expect(await isTrackedRefreshTokenRevoked(phone)).to.be.eq(true);
        expect(await isTrackedRefreshTokenRevoked(laptop)).to.be.eq(false);
    });

    it('never treats an unstamped token as revoked, since it may never have been recorded', async () => {
        const legacy = refreshTokenFor({ jti: 'legacy', id: 'user-1', brand: 'habits' });

        expect(await isTrackedRefreshTokenRevoked(legacy)).to.be.eq(false);
        expect(await isTrackedRefreshTokenRevoked(undefined)).to.be.eq(false);
        expect(await isTrackedRefreshTokenRevoked('not-a-jwt')).to.be.eq(false);
    });

    it('finds a recorded token that has no brand claim under the key it was stored with', async () => {
        const brandless = refreshTokenFor({ jti: 'brandless', id: 'user-1', trk: 1 });
        trackIssuedRefreshToken({ refreshToken: brandless });
        await flush();

        expect(await isTrackedRefreshTokenRevoked(brandless)).to.be.eq(false);
    });

    it('fails open when Redis errors', async () => {
        (redisClient.get as sinon.SinonStub).rejects(new Error('redis down'));
        const phone = refreshTokenFor({
            jti: 'phone', id: 'user-1', brand: 'habits', trk: 1,
        });

        expect(await isTrackedRefreshTokenRevoked(phone)).to.be.eq(false);
    });

    it('rotation shortens the old key to the grace window instead of deleting it', async () => {
        await retireRotatedRefreshToken('old', { brand: 'habits', userId: 'user-1' });

        expect(expireStub.calledOnce).to.be.eq(true);
        const [key, seconds] = expireStub.firstCall.args;
        expect(key).to.match(/refresh-token:habits:user-1:old$/);
        expect(seconds).to.be.eq(ROTATED_REFRESH_TOKEN_GRACE_SECONDS);
    });

    describe('refuseRevokedRefreshToken', () => {
        const revoked = () => refreshTokenFor({
            jti: 'gone', id: 'user-1', brand: 'habits', trk: 1,
        });
        const run = async () => {
            const next = sandbox.stub();
            const send = sandbox.stub();
            const res = { status: sandbox.stub().returns({ send }) };
            await refuseRevokedRefreshToken({ body: { refreshToken: revoked() } }, res, next);
            return { next, res };
        };

        it('lets a revoked token through while enforcement is off', async () => {
            delete process.env.REFRESH_TOKEN_REVOCATION_ENFORCED;
            const { next, res } = await run();

            expect(next.calledOnce).to.be.eq(true);
            expect(res.status.called).to.be.eq(false);
        });

        it('answers 401 for a revoked token once enforcement is on', async () => {
            process.env.REFRESH_TOKEN_REVOCATION_ENFORCED = 'true';
            const { next, res } = await run();

            expect(next.called).to.be.eq(false);
            expect(res.status.calledOnceWithExactly(401)).to.be.eq(true);
        });
    });
});
