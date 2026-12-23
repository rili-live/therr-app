/**
 * "Log out everywhere" (`scope: 'all'`) must end every session, not just the one on this device (#3378).
 *
 * The gateway deleted its Redis refresh-token keys on logout, but refresh never read them, so a
 * copied refresh token kept rotating into new ones after the user signed out. A `scope: 'all'`
 * logout now bumps the user's tokenVersion, the mechanism a password change already uses, and
 * refresh refuses anything minted below it.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { logout, refreshToken } from '../../src/handlers/auth';
import { createRefreshToken } from '../../src/utilities/userHelpers';

const USER_ID = '6f1c2a54-2b5a-4d3c-9a0e-3d5e8f6a7b10';

const makeRes = () => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    return res;
};

const dbUser = (overrides: Record<string, any> = {}) => ({
    id: USER_ID,
    userName: 'tester',
    email: 'tester@example.com',
    accessLevels: [AccessLevels.EMAIL_VERIFIED],
    isBlocked: false,
    tokenVersion: 0,
    ...overrides,
});

const logoutWith = async (body: Record<string, any>, headers: Record<string, any> = { 'x-userid': USER_ID }) => {
    const res = makeRes();
    await (logout as any)({ body, headers }, res, () => {});
    return res;
};

describe('logout everywhere revokes sessions', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('bumps the caller\'s tokenVersion on scope=all and answers with the new version', async () => {
        sinon.stub(Store.users, 'getByIdSimple').resolves([{ id: USER_ID }]);
        const revoke = sinon.stub(Store.users, 'revokeAllSessions').resolves([{ id: USER_ID, tokenVersion: 1 }]);

        const res = await logoutWith({ userName: 'tester', scope: 'all' });

        expect(revoke.calledOnceWith(USER_ID)).to.equal(true);
        expect(res.status.firstCall.args[0]).to.equal(200);
        expect(res.send.firstCall.args[0]).to.deep.equal({ userId: USER_ID, tokenVersion: 1 });
    });

    it('revokes the authenticated user, never the userName in the body', async () => {
        const lookUp = sinon.stub(Store.users, 'getByIdSimple').resolves([{ id: USER_ID }]);
        const revoke = sinon.stub(Store.users, 'revokeAllSessions').resolves([{ id: USER_ID, tokenVersion: 1 }]);

        await logoutWith({ userName: 'victim', scope: 'all' });

        expect(lookUp.calledOnceWith(USER_ID)).to.equal(true);
        expect(revoke.calledOnceWith(USER_ID)).to.equal(true);
    });

    it('leaves tokenVersion alone on a default (per-device) logout', async () => {
        sinon.stub(Store.users, 'getByIdSimple').resolves([{ id: USER_ID }]);
        const revoke = sinon.stub(Store.users, 'revokeAllSessions').resolves([]);

        const res = await logoutWith({ userName: 'tester' });

        expect(revoke.called).to.equal(false);
        expect(res.status.firstCall.args[0]).to.equal(204);
    });

    // Regression (#3378): the lookup went by the body's userName, so an SSO sign-up that had not picked one
    // yet could not log out at all.
    it('logs out someone who has no userName yet, on this device or everywhere', async () => {
        sinon.stub(Store.users, 'getByIdSimple').resolves([{ id: USER_ID }]);
        const revoke = sinon.stub(Store.users, 'revokeAllSessions').resolves([{ id: USER_ID, tokenVersion: 1 }]);

        const thisDevice = await logoutWith({});
        expect(thisDevice.status.firstCall.args[0]).to.equal(204);
        expect(revoke.called).to.equal(false);

        const everywhere = await logoutWith({ userName: null, scope: 'all' });
        expect(everywhere.status.firstCall.args[0]).to.equal(200);
        expect(revoke.calledOnceWith(USER_ID)).to.equal(true);
    });

    it('answers 404 without a user id, or when the account is gone', async () => {
        const lookUp = sinon.stub(Store.users, 'getByIdSimple').resolves([]);

        expect((await logoutWith({ userName: 'tester' }, {})).status.firstCall.args[0]).to.equal(404);
        expect(lookUp.called).to.equal(false);
        expect((await logoutWith({ userName: 'tester' })).status.firstCall.args[0]).to.equal(404);
    });

    it('fails the logout rather than reporting success when the bump fails', async () => {
        sinon.stub(Store.users, 'getByIdSimple').resolves([{ id: USER_ID }]);
        sinon.stub(Store.users, 'revokeAllSessions').rejects(new Error('connection refused'));

        const res = await logoutWith({ userName: 'tester', scope: 'all' });

        expect(res.status.firstCall.args[0]).to.equal(500);
    });

    it('a refresh token minted before the logout answers 401 afterwards', async () => {
        const copied = createRefreshToken(USER_ID, true, 'habits', 0).token;
        sinon.stub(Store.users, 'getUsers').resolves([dbUser({ tokenVersion: 1 })]);
        sinon.stub(Store.userOrganizations, 'get').resolves([]);
        const res = makeRes();

        await refreshToken({ body: { refreshToken: copied }, headers: {} } as any, res, () => {});

        expect(res.status.firstCall.args[0]).to.equal(401);
    });
});
