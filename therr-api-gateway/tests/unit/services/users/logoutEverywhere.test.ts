/**
 * The gateway half of "log out everywhere" (#3410, #3414).
 *
 * users-service answers a `scope=all` logout with `{ userId, tokenVersion }`. The `/auth/logout`
 * response hook records that version so `authenticate` refuses the user's older access tokens straight
 * away. If the hook stops recording (for example after a field rename in users-service), nothing errors:
 * the other devices just keep working until their access tokens expire. These tests pin the contract.
 */
import { expect } from 'chai';
import * as sinon from 'sinon';
import redisClient, { isTokenRevoked } from '../../../../src/store/redisClient';
import { recordLogoutEverywhereRevocation } from '../../../../src/services/users/router';

describe('recordLogoutEverywhereRevocation', () => {
    let sandbox: sinon.SinonSandbox;
    let setStub: sinon.SinonStub;
    let mgetStub: sinon.SinonStub;
    const store: Record<string, string> = {};

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        Object.keys(store).forEach((key) => { delete store[key]; });
        setStub = sandbox.stub(redisClient, 'set').callsFake(async (key: any, value: any) => {
            store[key] = value;
            return 'OK';
        });
        mgetStub = sandbox.stub(redisClient, 'mget').callsFake(async (...keys: any[]) => keys.map((key) => store[key] ?? null));
    });

    afterEach(() => {
        sandbox.restore();
    });

    it('records the token version from a { userId, tokenVersion } response for that user', () => {
        recordLogoutEverywhereRevocation({ userId: 'user-1', tokenVersion: 3 });

        expect(setStub.calledOnce).to.be.eq(true);
        expect(setStub.firstCall.args[0]).to.be.eq('token-version:user-1');
        expect(setStub.firstCall.args[1]).to.be.eq('3');
    });

    it('records nothing for a default (per-device) logout, which answers with no body', () => {
        recordLogoutEverywhereRevocation(undefined);
        recordLogoutEverywhereRevocation('');
        recordLogoutEverywhereRevocation({});

        expect(setStub.called).to.be.eq(false);
    });

    it('records nothing for a version that is not positive', () => {
        recordLogoutEverywhereRevocation({ userId: 'user-1', tokenVersion: 0 });

        expect(setStub.called).to.be.eq(false);
    });

    it('then revokes access tokens minted below the recorded version, and keeps ones minted at it', async () => {
        recordLogoutEverywhereRevocation({ userId: 'user-1', tokenVersion: 3 });

        expect(await isTokenRevoked({ jti: 'old-device', id: 'user-1', tv: 2 })).to.be.eq(true);
        expect(await isTokenRevoked({ jti: 'legacy-device', id: 'user-1' })).to.be.eq(true);
        expect(await isTokenRevoked({ jti: 'next-login', id: 'user-1', tv: 3 })).to.be.eq(false);
        expect(await isTokenRevoked({ jti: 'other-user', id: 'user-2', tv: 0 })).to.be.eq(false);
        expect(mgetStub.called).to.be.eq(true);
    });
});
