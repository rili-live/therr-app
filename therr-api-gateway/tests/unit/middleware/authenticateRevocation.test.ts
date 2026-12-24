/**
 * Session revocation in the real `authenticate` / `authenticateOptional` middleware.
 *
 * A password change bumps the user's token version; the gateway learns the new version from the
 * change-password response and must then refuse every access token minted below it, while still
 * accepting the new token handed to the device that made the change.
 */
import { expect } from 'chai';
import * as sinon from 'sinon';
import jwt from 'jsonwebtoken';
import redisClient, { isTokenRevoked } from '../../../src/store/redisClient';
import authenticate from '../../../src/middleware/authenticate';
import authenticateOptional from '../../../src/middleware/authenticateOptional';

const sign = (payload: Record<string, any>) => jwt.sign(payload, process.env.JWT_SECRET as string, { expiresIn: '1d' });

const makeReq = (token: string) => ({
    headers: { authorization: `Bearer ${token}` },
    path: '/users-service/users/me',
    ip: '127.0.0.1',
} as any);

const makeRes = () => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    return res;
};

describe('session revocation (password change)', () => {
    let sandbox: sinon.SinonSandbox;
    let mgetStub: sinon.SinonStub;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        mgetStub = sandbox.stub(redisClient, 'mget');
    });

    afterEach(() => {
        sandbox.restore();
    });

    describe('isTokenRevoked', () => {
        it('reads the blacklist and the token version in one round trip', async () => {
            mgetStub.resolves([null, null]);

            await isTokenRevoked({ jti: 'jti-1', id: 'user-1', tv: 0 });

            expect(mgetStub.calledOnce).to.be.eq(true);
            expect(mgetStub.firstCall.args).to.deep.eq(['token-blacklist:jti-1', 'token-version:user-1']);
        });

        it('revokes a blacklisted (logged out) token', async () => {
            mgetStub.resolves(['1', null]);

            expect(await isTokenRevoked({ jti: 'jti-1', id: 'user-1' })).to.be.eq(true);
        });

        it('revokes a token minted below the version recorded at the password change', async () => {
            mgetStub.resolves([null, '2']);

            expect(await isTokenRevoked({ jti: 'jti-1', id: 'user-1', tv: 1 })).to.be.eq(true);
        });

        it('revokes a legacy token with no tv claim once the user has changed their password', async () => {
            mgetStub.resolves([null, '1']);

            expect(await isTokenRevoked({ jti: 'jti-1', id: 'user-1' })).to.be.eq(true);
        });

        it('keeps the token minted at the new version (the device that made the change)', async () => {
            mgetStub.resolves([null, '2']);

            expect(await isTokenRevoked({ jti: 'jti-1', id: 'user-1', tv: 2 })).to.be.eq(false);
        });

        it('keeps every token for a user who has never changed their password', async () => {
            mgetStub.resolves([null, null]);

            expect(await isTokenRevoked({ jti: 'jti-1', id: 'user-1' })).to.be.eq(false);
        });

        it('fails open when Redis errors, like the blacklist check it replaces', async () => {
            mgetStub.rejects(new Error('connection lost'));

            expect(await isTokenRevoked({ jti: 'jti-1', id: 'user-1', tv: 0 })).to.be.eq(false);
        });
    });

    describe('authenticate', () => {
        it('answers 401 for an access token minted before the password change', async () => {
            mgetStub.resolves([null, '1']);
            const res = makeRes();
            const next = sinon.stub();

            await authenticate(makeReq(sign({ jti: 'old', id: 'user-1', tv: 0 })), res, next);

            expect(next.called).to.be.eq(false);
            expect(res.status.firstCall.args[0]).to.be.eq(401);
        });

        it('lets the new token through', async () => {
            mgetStub.resolves([null, '1']);
            const req = makeReq(sign({ jti: 'new', id: 'user-1', tv: 1 }));
            const next = sinon.stub();

            await authenticate(req, makeRes(), next);

            expect(next.calledOnce).to.be.eq(true);
            expect(req['x-userid']).to.be.eq('user-1');
        });
    });

    describe('authenticateOptional', () => {
        it('treats a revoked token as anonymous instead of failing the request', async () => {
            mgetStub.resolves([null, '1']);
            const req = makeReq(sign({ jti: 'old', id: 'user-1', tv: 0 }));
            const next = sinon.stub();

            await authenticateOptional(req, makeRes(), next);

            expect(next.calledOnce).to.be.eq(true);
            expect(req['x-userid']).to.be.eq(undefined);
        });

        it('does not forward a revoked token, so sign-in looks up the typed username', async () => {
            // users-service's login treats "authorization header present" as "already signed in"
            // and reads the account from x-userid, which the client sends itself.
            mgetStub.resolves([null, '1']);
            const req = makeReq(sign({ jti: 'old', id: 'user-1', tv: 0 }));

            await authenticateOptional(req, makeRes(), sinon.stub());

            expect(req.headers.authorization).to.be.eq(undefined);
        });

        it('forwards a current token untouched', async () => {
            mgetStub.resolves([null, null]);
            const token = sign({ jti: 'new', id: 'user-1', tv: 0 });
            const req = makeReq(token);

            await authenticateOptional(req, makeRes(), sinon.stub());

            expect(req.headers.authorization).to.be.eq(`Bearer ${token}`);
        });

        it('identifies the user from a current token', async () => {
            mgetStub.resolves([null, null]);
            const req = makeReq(sign({ jti: 'new', id: 'user-1', tv: 0 }));
            const next = sinon.stub();

            await authenticateOptional(req, makeRes(), next);

            expect(next.calledOnce).to.be.eq(true);
            expect(req['x-userid']).to.be.eq('user-1');
        });
    });

    describe('an authorization header that is not a token', () => {
        it('is not forwarded, because services read any header as signed in', async () => {
            const req: any = { headers: { authorization: 'x' }, path: '/users-service/users/by-username/maya', ip: '127.0.0.1' };
            const next = sandbox.stub();

            await authenticateOptional(req, makeRes(), next);

            expect(next.calledOnce).to.be.eq(true);
            expect(req.headers.authorization).to.be.eq(undefined);
            expect(req['x-userid']).to.be.eq(undefined);
        });
    });
});
