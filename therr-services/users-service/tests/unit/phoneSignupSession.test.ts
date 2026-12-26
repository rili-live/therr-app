/**
 * Phone-first sign-up signs straight in (#3012, B7): `POST /users` answers with a session when it
 * carries a valid register-scoped phone token and asks for one. An e-mail sign-up never gets one —
 * it has to verify its address first (B8, declined 2026-12-22).
 */
import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import { createPhoneVerificationToken } from 'therr-js-utilities/phone-verification-token';
import { createUser } from '../../src/handlers/users';
import Store from '../../src/store';
import TherrEventEmitter from '../../src/api/TherrEventEmitter';
import * as userHelpers from '../../src/utilities/userHelpers';
import * as authUserHelpers from '../../src/handlers/helpers/user';
import * as inviteAcceptance from '../../src/handlers/helpers/inviteAcceptance';
import * as usernameReferral from '../../src/handlers/helpers/usernameReferral';
import * as recordFunnelMetricModule from '../../src/utilities/recordFunnelMetric';

const PHONE = '+13175551234';
const NEW_USER = {
    id: 'new-user',
    email: 'new@test.com',
    phoneNumber: PHONE,
    accessLevels: [AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES, AccessLevels.MOBILE_VERIFIED],
    hasAgreedToTerms: true,
    loginCount: 0,
};

describe('createUser — session for a phone-first sign-up', () => {
    const originalSecret = process.env.JWT_SECRET;
    let res: any;
    let updateUserStub: sinon.SinonStub;
    let refreshTokenStub: sinon.SinonStub;
    let userTokenStub: sinon.SinonStub;
    let acceptInvitesStub: sinon.SinonStub;

    const register = async (body: any) => {
        await createUser({
            headers: { 'x-localecode': 'en-us', 'x-brand-variation': 'habits', 'x-platform': 'mobile' },
            body: { email: 'new@test.com', ...body },
        } as any, res, (() => undefined) as any);

        return res.send.firstCall.args[0];
    };

    beforeEach(() => {
        process.env.JWT_SECRET = 'test-secret';
        res = {
            status: sinon.stub().returnsThis(),
            send: sinon.stub().returnsThis(),
        };
        sinon.stub(Store.users, 'findUser').resolves([]);
        sinon.stub(Store.users, 'getAllByPhoneNumber').resolves([]);
        sinon.stub(Store.userOrganizations, 'get').resolves([] as any);
        updateUserStub = sinon.stub(Store.users, 'updateUser').resolves([{ ...NEW_USER, loginCount: 1 }]);
        sinon.stub(Store.users, 'upsertBrandVariation').resolves([] as any);
        sinon.stub(authUserHelpers, 'createUserHelper').resolves({ ...NEW_USER });
        userTokenStub = sinon.stub(userHelpers, 'createUserToken').returns('id-token' as any);
        refreshTokenStub = sinon.stub(userHelpers, 'createRefreshToken').returns({ token: 'refresh-token', jti: 'jti' } as any);
        acceptInvitesStub = sinon.stub(inviteAcceptance, 'acceptInvitesOnFirstLogin').resolves();
        sinon.stub(recordFunnelMetricModule, 'default').resolves();
        sinon.stub(TherrEventEmitter, 'runThoughtDistributorAlgorithm').resolves({} as any);
    });

    afterEach(() => {
        sinon.restore();
        if (originalSecret === undefined) {
            delete process.env.JWT_SECRET;
        } else {
            process.env.JWT_SECRET = originalSecret;
        }
    });

    describe('the inviter\'s reward', () => {
        let findInviter: sinon.SinonStub;
        let reward: sinon.SinonStub;

        beforeEach(() => {
            findInviter = sinon.stub(usernameReferral, 'findReferralInviterId').resolves('inviter-1');
            sinon.stub(usernameReferral, 'connectReferralInviter');
            reward = sinon.stub(usernameReferral, 'rewardReferralInviter');
        });

        it('is paid once the account exists', async () => {
            await register({ inviteCode: 'sam' });

            expect(reward.callCount).to.equal(1);
            expect(reward.args[0][1]).to.equal('inviter-1');
        });

        it('is not paid to someone who enters their own new username', async () => {
            findInviter.resolves(NEW_USER.id);

            await register({ inviteCode: 'new-username' });
            await new Promise((resolve) => { setImmediate(resolve); });

            expect(reward.called).to.equal(false);
        });

        it('is not paid when the sign-up is refused', async () => {
            (authUserHelpers.createUserHelper as sinon.SinonStub).rejects(new Error('invalid-password'));

            await register({ inviteCode: 'sam' });
            await new Promise((resolve) => { setImmediate(resolve); });

            expect(reward.called).to.equal(false);
        });
    });

    it('answers with tokens for the new account and runs the first-login steps', async () => {
        const body = await register({
            phoneVerificationToken: createPhoneVerificationToken(PHONE, 'register'),
            shouldStartSession: true,
            rememberMe: true,
        });

        expect(res.status.firstCall.args[0]).to.equal(201);
        expect(res.send.calledOnce).to.equal(true);
        expect(body.id).to.equal('new-user');
        expect(body.idToken).to.equal('id-token');
        expect(body.refreshToken).to.equal('refresh-token');
        expect(refreshTokenStub.firstCall.args.slice(0, 3)).to.deep.equal(['new-user', true, 'habits']);
        expect(updateUserStub.firstCall.args[0].loginCount).to.equal(1);
        expect(acceptInvitesStub.calledOnce).to.equal(true);
    });

    it('gives no session to an e-mail sign-up, whatever it asks for', async () => {
        const body = await register({ password: 'Passw0rd!!', shouldStartSession: true });

        expect(res.status.firstCall.args[0]).to.equal(201);
        expect(body.idToken).to.equal(undefined);
        expect(userTokenStub.called).to.equal(false);
    });

    it('gives no session for a forged token or one minted for signing in', async () => {
        const forged = createPhoneVerificationToken(PHONE, 'register', 'other-secret');
        const loginScoped = createPhoneVerificationToken(PHONE, 'login');

        await register({ phoneVerificationToken: forged, shouldStartSession: true });
        await register({ phoneVerificationToken: loginScoped, shouldStartSession: true });

        expect(res.send.callCount).to.equal(2);
        expect(userTokenStub.called).to.equal(false);
    });

    it('starts no session for an app that did not ask for one', async () => {
        const body = await register({ phoneVerificationToken: createPhoneVerificationToken(PHONE, 'register') });

        expect(body.id).to.equal('new-user');
        expect(body.idToken).to.equal(undefined);
        expect(updateUserStub.called).to.equal(false);
    });

    it('does not let the sign-up body set the SSO flag or the billing e-mail', async () => {
        await register({
            phoneVerificationToken: createPhoneVerificationToken(PHONE, 'register'),
            shouldStartSession: true,
            isSSO: true,
            billingEmail: 'someone-else@test.com',
        });

        expect(userTokenStub.firstCall.args[0].isSSO).to.equal(false);
        expect(updateUserStub.firstCall.args[0]).to.not.have.property('billingEmail');
    });

    it('still reports the new account when the session cannot be started', async () => {
        updateUserStub.rejects(new Error('db down'));

        const body = await register({
            phoneVerificationToken: createPhoneVerificationToken(PHONE, 'register'),
            shouldStartSession: true,
        });

        expect(res.status.firstCall.args[0]).to.equal(201);
        expect(res.send.calledOnce).to.equal(true);
        expect(body.id).to.equal('new-user');
        expect(body.idToken).to.equal(undefined);
    });
});
