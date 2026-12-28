/**
 * A password change must end every other session.
 *
 * Before this, sessions were stateless JWTs that nothing on the password path could reach: a stolen
 * refresh token kept rotating into new 30/90-day tokens after the victim changed their password.
 * Now each token carries the user's `tokenVersion` (`tv` claim), a change bumps it, and refresh
 * refuses anything minted below it. The device that made the change gets new tokens.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import jwt from 'jsonwebtoken';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as sendEmailModule from '../../src/api/email/sendEmail';
import { refreshToken } from '../../src/handlers/auth';
import { updateUserPassword } from '../../src/handlers/users';
import { canClientAdoptSessionTokens, INVALID_NEW_PASSWORD, updatePassword } from '../../src/utilities/passwordUtils';
import {
    createRefreshToken, createUserToken, getTokenVersion, hashPassword,
} from '../../src/utilities/userHelpers';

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

describe('password change revokes sessions', () => {
    afterEach(() => {
        sinon.restore();
    });

    describe('token minting', () => {
        it('stamps both tokens with the row\'s tokenVersion', () => {
            const idToken = jwt.decode(createUserToken(dbUser({ tokenVersion: 3 }), [])) as any;
            const refresh = jwt.decode(createRefreshToken(USER_ID, false, undefined, 3).token) as any;

            expect(idToken.tv).to.equal(3);
            expect(refresh.tv).to.equal(3);
        });

        it('counts a missing version as 0, as it does for tokens minted before the column existed', () => {
            const refresh = jwt.decode(createRefreshToken(USER_ID).token) as any;

            expect(refresh.tv).to.equal(0);
            expect(getTokenVersion(undefined)).to.equal(0);
            expect(getTokenVersion(null)).to.equal(0);
            expect(getTokenVersion('2')).to.equal(2);
        });
    });

    describe('refresh', () => {
        const refreshWith = async (token: string, user: any) => {
            sinon.stub(Store.users, 'getUsers').resolves([user]);
            sinon.stub(Store.userOrganizations, 'get').resolves([]);
            const res = makeRes();
            await refreshToken({ body: { refreshToken: token }, headers: {} } as any, res, () => {});
            return res;
        };

        it('refuses a refresh token minted before the password change, with a 401', async () => {
            const stolen = createRefreshToken(USER_ID, true, 'therr', 0).token;

            const res = await refreshWith(stolen, dbUser({ tokenVersion: 1 }));

            expect(res.status.firstCall.args[0]).to.equal(401);
        });

        it('refuses a legacy refresh token with no tv claim once the password has changed', async () => {
            const legacy = jwt.sign({ id: USER_ID, type: 'refresh' }, process.env.JWT_SECRET as string, { expiresIn: '30d' });

            const res = await refreshWith(legacy, dbUser({ tokenVersion: 1 }));

            expect(res.status.firstCall.args[0]).to.equal(401);
        });

        it('keeps legacy refresh tokens working for users who never changed their password', async () => {
            const legacy = jwt.sign({ id: USER_ID, type: 'refresh' }, process.env.JWT_SECRET as string, { expiresIn: '30d' });

            const res = await refreshWith(legacy, dbUser({ tokenVersion: 0 }));

            expect(res.status.firstCall.args[0]).to.equal(200);
        });

        it('rotates a current refresh token into tokens at the same version', async () => {
            const current = createRefreshToken(USER_ID, false, 'therr', 2).token;

            const res = await refreshWith(current, dbUser({ tokenVersion: 2 }));

            expect(res.status.firstCall.args[0]).to.equal(200);
            const body = res.send.firstCall.args[0];
            expect((jwt.decode(body.idToken) as any).tv).to.equal(2);
            expect((jwt.decode(body.refreshToken) as any).tv).to.equal(2);
        });
    });

    describe('updatePassword', () => {
        let currentHash: string;

        before(async () => {
            currentHash = await hashPassword('old-password-1');
        });

        const args = (overrides: Record<string, any> = {}) => ({
            hashedPassword: currentHash,
            inputPassword: 'old-password-1',
            locale: 'en-us',
            newPassword: 'New-password-2',
            res: makeRes(),
            emailArgs: { email: 'tester@example.com', userName: 'tester' },
            userId: USER_ID,
            whiteLabelOrigin: '',
            brandVariation: 'therr',
            ...overrides,
        });

        it('bumps the token version through the store and resolves with the updated row', async () => {
            const revoke = sinon.stub(Store.users, 'updatePasswordAndRevokeSessions').resolves([dbUser({ tokenVersion: 1 })]);
            sinon.stub(sendEmailModule, 'default').resolves({} as any);

            const updated = await updatePassword(args());

            expect(revoke.calledOnce).to.equal(true);
            expect(revoke.firstCall.args[0]).to.equal(USER_ID);
            expect(revoke.firstCall.args[1]).to.be.a('string').and.not.equal('New-password-2');
            expect(updated.tokenVersion).to.equal(1);
        });

        it('does not fail the change when the confirmation email fails', async () => {
            sinon.stub(Store.users, 'updatePasswordAndRevokeSessions').resolves([dbUser({ tokenVersion: 1 })]);
            sinon.stub(sendEmailModule, 'default').rejects(new Error('SES down'));

            const updated = await updatePassword(args());

            expect(updated.tokenVersion).to.equal(1);
        });

        it('changes nothing when the current password is wrong', async () => {
            const revoke = sinon.stub(Store.users, 'updatePasswordAndRevokeSessions');

            let rejected = false;
            await updatePassword(args({ inputPassword: 'not-the-password' })).catch(() => { rejected = true; });

            expect(rejected).to.equal(true);
            expect(revoke.called).to.equal(false);
        });

        it('refuses a new password that sign-up would refuse, but only to someone who knows the current one', async () => {
            const revoke = sinon.stub(Store.users, 'updatePasswordAndRevokeSessions');
            const reasonFor = (overrides: any) => updatePassword(args({ newPassword: 'a', ...overrides }))
                .then(() => 'accepted', (err) => err.message);

            expect(await reasonFor({})).to.equal(INVALID_NEW_PASSWORD);
            expect(await reasonFor({ inputPassword: 'not-the-password' })).to.not.equal(INVALID_NEW_PASSWORD);
            expect(revoke.called).to.equal(false);
        });
    });

    describe('PUT /users/change-password', () => {
        it('says what the new password needs when it is too weak', async () => {
            sinon.stub(Store.users, 'findUser').resolves([dbUser({ password: await hashPassword('old-password-1') })]);
            const revoke = sinon.stub(Store.users, 'updatePasswordAndRevokeSessions');
            const res = makeRes();

            await updateUserPassword({
                headers: { 'x-userid': USER_ID, 'x-brand-variation': 'therr', 'x-localecode': 'en-us' },
                body: {
                    oldPassword: 'old-password-1', newPassword: 'a', email: 'tester@example.com', userName: 'tester',
                },
            }, res);

            expect(res.status.firstCall.args[0]).to.equal(400);
            expect(res.send.firstCall.args[0].message).to.contain('at least 8 characters');
            expect(revoke.called).to.equal(false);
        });

        it('answers with new tokens at the bumped version for the device that made the change', async () => {
            const currentHash = await hashPassword('old-password-1');
            sinon.stub(Store.users, 'findUser').resolves([dbUser({ password: currentHash, tokenVersion: 0 })]);
            sinon.stub(Store.users, 'updatePasswordAndRevokeSessions').resolves([dbUser({ tokenVersion: 1 })]);
            sinon.stub(Store.userOrganizations, 'get').resolves([]);
            sinon.stub(sendEmailModule, 'default').resolves({} as any);
            const res = makeRes();

            await updateUserPassword({
                headers: { 'x-userid': USER_ID, 'x-brand-variation': 'therr' },
                body: {
                    oldPassword: 'old-password-1', newPassword: 'New-password-2', email: 'tester@example.com', userName: 'tester',
                },
            }, res);

            expect(res.status.firstCall.args[0]).to.equal(200);
            const body = res.send.firstCall.args[0];
            expect((jwt.decode(body.idToken) as any).tv).to.equal(1);
            expect((jwt.decode(body.refreshToken) as any).tv).to.equal(1);
            expect(body).to.not.have.property('password');
        });
    });

    // #3389: builds that predate token adoption would persist a refresh token inside `therrUser`.
    describe('canClientAdoptSessionTokens (PUT /users/:id)', () => {
        it('always answers web with tokens', () => {
            expect(canClientAdoptSessionTokens({ 'x-platform': 'desktop' }, 'therr')).to.equal(true);
            expect(canClientAdoptSessionTokens({}, 'habits')).to.equal(true);
        });

        it('withholds tokens from mobile builds below the brand\'s adoption version', () => {
            expect(canClientAdoptSessionTokens({ 'x-platform': 'android', 'x-app-version': '3.18.8' }, 'therr')).to.equal(false);
            expect(canClientAdoptSessionTokens({ 'x-platform': 'android', 'x-app-version': '1.39.1' }, 'habits')).to.equal(false);
            expect(canClientAdoptSessionTokens({ 'x-platform': 'mobile', 'x-app-version': '1.2.0' }, 'therr')).to.equal(false);
        });

        it('answers mobile builds at or above the adoption version', () => {
            expect(canClientAdoptSessionTokens({ 'x-platform': 'android', 'x-app-version': '3.18.9' }, 'therr')).to.equal(true);
            expect(canClientAdoptSessionTokens({ 'x-platform': 'ios', 'x-app-version': '1.40.0' }, 'habits')).to.equal(true);
        });

        it('withholds tokens from a mobile build with no usable version, or a brand with no cutoff', () => {
            expect(canClientAdoptSessionTokens({ 'x-platform': 'android' }, 'therr')).to.equal(false);
            expect(canClientAdoptSessionTokens({ 'x-app-os': 'android', 'x-app-version': 'garbage' }, 'therr')).to.equal(false);
            expect(canClientAdoptSessionTokens({ 'x-platform': 'android', 'x-app-version': '9.0.0' }, 'teem')).to.equal(false);
        });
    });
});
