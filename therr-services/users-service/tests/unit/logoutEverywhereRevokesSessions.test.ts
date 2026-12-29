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
import { logout, redeemHandoff, refreshToken } from '../../src/handlers/auth';
import { updateUser } from '../../src/handlers/users';
import * as handoffStore from '../../src/store/redisClient';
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

// #3880: a deactivated person kept using the apps on refreshed tokens while their reminders had stopped.
describe('a deactivated account has no sessions', () => {
    afterEach(() => {
        sinon.restore();
    });

    const refreshAs = async (user: any) => {
        sinon.stub(Store.users, 'getUsers').resolves([user]);
        sinon.stub(Store.userOrganizations, 'get').resolves([]);
        sinon.stub(Store.users, 'upsertBrandVariation').resolves();
        const updateRow = sinon.stub(Store.users, 'updateUser').resolves([]);
        const res = makeRes();
        await refreshToken({
            body: { refreshToken: createRefreshToken(USER_ID, true, 'habits', user.tokenVersion).token },
            headers: {},
        } as any, res, () => {});
        return { status: res.status.firstCall.args[0], updateRow };
    };

    it('refuses its refresh token, even a current one, and does not reactivate it', async () => {
        const { status, updateRow } = await refreshAs(dbUser({ settingsIsAccountSoftDeleted: true }));

        expect(status).to.equal(401);
        expect(updateRow.called).to.equal(false);
    });

    [false, null].forEach((value) => {
        it(`still refreshes when the column is ${value}`, async () => {
            const { status } = await refreshAs(dbUser({ settingsIsAccountSoftDeleted: value }));

            expect(status).to.equal(200);
        });
    });

    it('refuses a handoff code minted before the deactivation', async () => {
        sinon.stub(handoffStore, 'redeemHandoffCode').resolves({ userId: USER_ID, sourceBrand: 'therr', targetBrand: 'habits' } as any);
        sinon.stub(Store.users, 'getUserByConditions').resolves([dbUser({ settingsIsAccountSoftDeleted: true })]);
        const res = makeRes();

        await redeemHandoff({
            body: { code: 'code', brand: 'habits' }, headers: { 'x-brand-variation': 'habits' },
        } as any, res, () => {});

        expect(res.status.firstCall.args[0]).to.equal(403);
    });

    // The gateway's recordDeactivationRevocation reads these three fields; a rename would fail silently there.
    it('answers the deactivation with what the gateway needs to refuse the old access tokens', async () => {
        sinon.stub(Store.users, 'getUserById').resolves([dbUser({ settingsIsAccountSoftDeleted: false })]);
        const update = sinon.stub(Store.users, 'updateUser').resolves([dbUser({ settingsIsAccountSoftDeleted: true, tokenVersion: 1 })]);
        sinon.stub(Store.userOrganizations, 'get').resolves([]);
        const res = makeRes();

        await updateUser({
            headers: { 'x-userid': USER_ID, 'x-brand-variation': 'habits', 'x-localecode': 'en-us' },
            params: { id: USER_ID },
            body: { settingsIsAccountSoftDeleted: true },
        }, res);

        expect(update.firstCall.args[0].settingsIsAccountSoftDeleted).to.equal(true);
        expect(res.status.firstCall.args[0]).to.equal(202);
        expect(res.send.firstCall.args[0]).to.include({ id: USER_ID, settingsIsAccountSoftDeleted: true, tokenVersion: 1 });
        expect(res.send.firstCall.args[0]).to.not.have.property('refreshToken');
    });
});
