/**
 * The gateway half of "log out everywhere" (#3414).
 *
 * A `scope=all` logout bumps the user's token version in users-service, which answers
 * `{ userId, tokenVersion }` (`handlers/auth.ts`, `logout`). `recordLogoutEverywhereRevocation`
 * turns that answer into a minimum token version in Redis, so `authenticate` refuses the user's
 * older access tokens straight away. If either field is renamed in users-service, nothing errors:
 * the hook silently records nothing and old access tokens live until they expire. These tests pin
 * that contract on this side; `users-service/tests/unit/logoutEverywhereRevokesSessions.test.ts`
 * pins it on the other.
 */
import fs from 'fs';
import path from 'path';
import { expect } from 'chai';
import jwt from 'jsonwebtoken';
import * as sinon from 'sinon';
import redisClient, { isTokenRevoked } from '../../../../src/store/redisClient';
import usersServiceRouter, {
    recordDeactivationRevocation, recordLogoutEverywhereRevocation, recordNewSession,
} from '../../../../src/services/users/router';

// The hook does not await the Redis write (it must never delay the logout response), so let it land.
const flush = () => new Promise((resolve) => { setImmediate(resolve); });

describe('recordLogoutEverywhereRevocation', () => {
    let sandbox: sinon.SinonSandbox;
    let store: Map<string, string>;
    let evalStub: sinon.SinonStub;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        store = new Map();
        // A minimal in-memory Redis, so what the hook writes is what isTokenRevoked reads back
        evalStub = sandbox.stub(redisClient, 'eval').callsFake(async (_script: any, _numKeys: any, key: any, value: any) => {
            if (Number(value) < Number(store.get(String(key)) || 0)) return 0;
            store.set(String(key), String(value));
            return 1;
        });
        sandbox.stub(redisClient, 'mget').callsFake(async (...keys: any[]) => keys.flat().map((key) => store.get(String(key)) ?? null) as any);
    });

    afterEach(() => {
        sandbox.restore();
    });

    it('records the version from a { userId, tokenVersion } response for that user', async () => {
        recordLogoutEverywhereRevocation({ userId: 'user-1', tokenVersion: 3 });
        await flush();

        expect(evalStub.callCount).to.be.eq(1);
        const [script, , key, value, ttl] = evalStub.firstCall.args;
        expect(key).to.match(/token-version:user-1$/);
        expect(value).to.be.eq('3');
        expect(script).to.contain("'EX', ARGV[2]");
        // Must outlive the longest access token (7 days with rememberMe)
        expect(Number(ttl)).to.be.at.least(7 * 24 * 60 * 60);
    });

    it('records nothing for a default (per-device) logout, which answers 204 with no body', async () => {
        recordLogoutEverywhereRevocation(undefined);
        recordLogoutEverywhereRevocation('');
        recordLogoutEverywhereRevocation({});
        await flush();

        expect(evalStub.called).to.be.eq(false);
    });

    it('records nothing when the response has no positive token version', async () => {
        recordLogoutEverywhereRevocation({ userId: 'user-1', tokenVersion: 0 });
        recordLogoutEverywhereRevocation({ userId: 'user-1' });
        recordLogoutEverywhereRevocation({ tokenVersion: 2 });
        await flush();

        expect(evalStub.called).to.be.eq(false);
    });

    it('after a recorded version, refuses a token minted below it and accepts one minted at it', async () => {
        recordLogoutEverywhereRevocation({ userId: 'user-1', tokenVersion: 2 });
        await flush();

        expect(await isTokenRevoked({ jti: 'old-device', id: 'user-1', tv: 1 })).to.be.eq(true);
        // Tokens minted before versioning existed carry no `tv` claim
        expect(await isTokenRevoked({ jti: 'legacy-device', id: 'user-1' })).to.be.eq(true);
        expect(await isTokenRevoked({ jti: 'next-login', id: 'user-1', tv: 2 })).to.be.eq(false);
        // Another user's tokens are untouched
        expect(await isTokenRevoked({ jti: 'other-user', id: 'user-2', tv: 0 })).to.be.eq(false);
    });

    it('does not throw when the Redis write fails', async () => {
        evalStub.rejects(new Error('redis down'));

        expect(() => recordLogoutEverywhereRevocation({ userId: 'user-1', tokenVersion: 2 })).to.not.throw();
        await flush();
    });

    it('refuses access tokens older than the ones a sign-in answers with', async () => {
        // An SSO sign-in that resets an account ends its earlier sessions and mints at the new version.
        recordNewSession({ idToken: jwt.sign({ id: 'user-1', tv: 3 }, 'secret') });
        await flush();

        expect(await isTokenRevoked({ jti: 'old', id: 'user-1', tv: 2 })).to.equal(true);
        expect(await isTokenRevoked({ jti: 'new', id: 'user-1', tv: 3 })).to.equal(false);
        expect(await isTokenRevoked({ jti: 'other', id: 'user-2', tv: 0 })).to.equal(false);
    });

    it('keeps a password change in force when a sign-in that began before it finishes after it', async () => {
        recordNewSession({ idToken: jwt.sign({ id: 'user-1', tv: 3 }, 'secret') });
        await flush();
        recordNewSession({ idToken: jwt.sign({ id: 'user-1', tv: 2 }, 'secret') });
        await flush();

        expect(await isTokenRevoked({ jti: 'stolen', id: 'user-1', tv: 2 })).to.equal(true);
        expect(await isTokenRevoked({ jti: 'current', id: 'user-1', tv: 3 })).to.equal(false);
    });

    it('records no version for a sign-in to an account whose sessions were never ended', async () => {
        recordNewSession({ idToken: jwt.sign({ id: 'user-1', tv: 0 }, 'secret') });
        await flush();

        expect(evalStub.called).to.equal(false);
    });

    it('refuses every older access token once the account is deactivated (#3880)', async () => {
        recordDeactivationRevocation({ id: 'user-1', settingsIsAccountSoftDeleted: true, tokenVersion: 4 });
        await flush();

        expect(await isTokenRevoked({ jti: 'other-app', id: 'user-1', tv: 3 })).to.equal(true);
        expect(await isTokenRevoked({ jti: 'signed-in-again', id: 'user-1', tv: 4 })).to.equal(false);
    });

    it('records nothing for a profile save on an active account', async () => {
        [false, null, undefined].forEach((settingsIsAccountSoftDeleted) => {
            recordDeactivationRevocation({ id: 'user-1', settingsIsAccountSoftDeleted, tokenVersion: 4 });
        });
        recordDeactivationRevocation(undefined);
        await flush();

        expect(evalStub.called).to.equal(false);
    });

    it('records deactivations on the profile route', () => {
        const source = fs.readFileSync(path.join(__dirname, '../../../../src/services/users/router.ts'), 'utf8');
        const updateRoute = source.slice(source.indexOf("usersServiceRouter.put('/users/:id', "));
        expect(updateRoute.slice(0, updateRoute.indexOf('}));'))).to.contain('recordDeactivationRevocation(responseData)');
    });

    it('runs on the sign-in route', () => {
        const source = fs.readFileSync(path.join(__dirname, '../../../../src/services/users/router.ts'), 'utf8');
        const signInRoute = source.slice(source.indexOf("usersServiceRouter.post('/auth', "));
        expect(signInRoute.slice(0, signInRoute.indexOf(';'))).to.contain('recordNewSession');
    });
});

describe('POST /auth/logout, before users-service answers', () => {
    let sandbox: sinon.SinonSandbox;
    let blacklistedKeys: string[];

    // The step that runs just before the request is proxied to users-service
    const runRevocationStep = async (body: Record<string, any>) => {
        const { route } = (usersServiceRouter as any).stack.find((layer: any) => layer.route?.path === '/auth/logout');
        const revocationStep = route.stack[route.stack.length - 2].handle;
        const token = jwt.sign({ jti: 'this-device', id: 'user-1', brand: 'therr' }, 'test-secret', { expiresIn: '1d' });
        const next = sandbox.stub();

        await revocationStep({ headers: { authorization: `Bearer ${token}` }, body }, {}, next);

        expect(next.calledOnceWithExactly()).to.be.eq(true);
    };

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        blacklistedKeys = [];
        sandbox.stub(redisClient, 'set').callsFake(async (key: any) => {
            blacklistedKeys.push(String(key));
            return 'OK' as any;
        });
        sandbox.stub(redisClient, 'scan').resolves(['0', []] as any);
    });

    afterEach(() => {
        sandbox.restore();
    });

    it('refuses this access token from now on for a default (per-device) logout', async () => {
        await runRevocationStep({ userName: 'tester' });

        expect(blacklistedKeys).to.have.lengthOf(1);
        expect(blacklistedKeys[0]).to.match(/token-blacklist:this-device$/);
    });

    // Regression: the token was blacklisted first, so when users-service failed the app said "try again"
    // and every retry was refused with a 401.
    it('keeps this access token usable for scope=all, so a failed request can be retried', async () => {
        await runRevocationStep({ userName: 'tester', scope: 'all' });

        expect(blacklistedKeys).to.deep.eq([]);
    });

    // Regression (#3378): the route required a string userName, so an SSO sign-up that had not picked one
    // yet got a 400 before this step ran, and the tokens stayed live.
    it('revokes the token of someone who has no username, through every step before the proxy', async () => {
        const { route } = (usersServiceRouter as any).stack.find((layer: any) => layer.route?.path === '/auth/logout');
        const token = jwt.sign({ jti: 'no-username', id: 'user-2', brand: 'habits' }, 'test-secret', { expiresIn: '1d' });

        // eslint-disable-next-line no-restricted-syntax
        for (const body of [{}, { userName: null }]) {
            blacklistedKeys = [];
            const req = { headers: { authorization: `Bearer ${token}` }, body };
            const res: any = { status: sandbox.stub().returnsThis(), send: sandbox.stub().returnsThis() };
            // eslint-disable-next-line no-restricted-syntax
            for (const layer of route.stack.slice(0, -1)) {
                const next = sandbox.stub();
                // eslint-disable-next-line no-await-in-loop
                await layer.handle(req, res, next);
                expect(next.calledOnceWithExactly(), 'a step refused the logout').to.be.eq(true);
            }

            expect(blacklistedKeys.some((key) => /token-blacklist:no-username$/.test(key))).to.be.eq(true);
        }
    });
});
