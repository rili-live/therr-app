/**
 * An account can carry an e-mail that nobody has proven: a password sign-up that never used its link, or a
 * phone-first sign-up, which is let in on the strength of the phone. When a sign-in provider then vouches
 * for that e-mail, its owner gets the account, and whatever else could open it stops working.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import { OAuth2Client } from 'google-auth-library';
import { AccessLevels } from 'therr-js-utilities/constants';
import * as oauth2 from '../../src/api/oauth2';
import { awsSES } from '../../src/api/aws';
import TherrEventEmitter from '../../src/api/TherrEventEmitter';
import { login } from '../../src/handlers/auth';
import * as inviteAcceptance from '../../src/handlers/helpers/inviteAcceptance';
import Store from '../../src/store';
import * as recordFunnelMetricModule from '../../src/utilities/recordFunnelMetric';
import * as userHelpers from '../../src/utilities/userHelpers';

const EMAIL = 'owner@example.com';
const UNUSED_CODE = { email: { code: 'abc' } };
const USED_CODE = { email: {} };

describe('SSO sign-in to an account whose e-mail nobody had proven', () => {
    let row: any;
    let res: any;
    let reset: sinon.SinonStub;
    let updateUser: sinon.SinonStub;
    let createUser: sinon.SinonStub;
    let removeDevices: sinon.SinonStub;
    let revokeKeys: sinon.SinonStub;
    let refreshToken: sinon.SinonStub;

    const given = (overrides: any) => {
        row = {
            id: 'account',
            email: EMAIL,
            userName: 'owner',
            password: 'old-hash',
            phoneNumber: '+13175551234',
            tokenVersion: 0,
            loginCount: 3,
            accessLevels: [AccessLevels.DEFAULT],
            verificationCodes: UNUSED_CODE,
            ...overrides,
        };
    };
    const signIn = (body: any = {}, headers: any = {}) => login({
        headers: { 'x-localecode': 'en-us', 'x-brand-variation': 'habits', ...headers },
        body: {
            isSSO: true, ssoProvider: 'google', idToken: 'id-token', ...body,
        },
    } as any, res, (() => undefined) as any);
    const google = (email: string) => sinon.stub(OAuth2Client.prototype, 'verifyIdToken')
        .resolves({ getPayload: () => ({ email, email_verified: true }) } as any);

    beforeEach(() => {
        row = undefined;
        res = { status: sinon.stub().returnsThis(), send: sinon.stub().returnsThis() };
        sinon.stub(Store.users, 'getUserByConditions').callsFake((condition: any) => Promise.resolve(
            row && Object.keys(condition).every((key) => row[key] === condition[key]) ? [row] : [],
        ));
        // What the query does to the row (its SQL is covered in users.integration.test.ts).
        reset = sinon.stub(Store.users, 'resetUnprovenCredentials').callsFake((_id: string, password: string) => {
            row = {
                ...row,
                password,
                phoneNumber: null,
                tokenVersion: row.tokenVersion + 1,
                accessLevels: row.accessLevels.filter((level: string) => level !== AccessLevels.MOBILE_VERIFIED),
                verificationCodes: USED_CODE,
            };
            return Promise.resolve([row]);
        });
        updateUser = sinon.stub(Store.users, 'updateUser').callsFake((params: any) => {
            row = { ...row, ...(params.accessLevels ? { accessLevels: JSON.parse(params.accessLevels) } : {}) };
            return Promise.resolve([{ ...row }]) as any;
        });
        createUser = sinon.stub(Store.users, 'createUser').callsFake((params: any) => Promise.resolve([{ ...params, id: 'created' }]) as any);
        sinon.stub(Store.users, 'upsertBrandVariation').resolves([] as any);
        removeDevices = sinon.stub(Store.userDeviceTokens, 'deleteAllForUserAcrossBrands').resolves(1);
        revokeKeys = sinon.stub(Store.apiKeys, 'invalidateAllForUser').resolves([]);
        sinon.stub(Store.userOrganizations, 'get').resolves([] as any);
        sinon.stub(Store.verificationCodes, 'createCode').resolves([] as any);
        sinon.stub(Store.userAchievements, 'create').resolves([] as any);
        sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([] as any);
        sinon.stub(awsSES, 'sendEmail').resolves({} as any);
        sinon.stub(TherrEventEmitter, 'runThoughtDistributorAlgorithm').resolves({} as any);
        sinon.stub(userHelpers, 'createUserToken').returns('id-token' as any);
        refreshToken = sinon.stub(userHelpers, 'createRefreshToken').returns({ token: 'refresh-token' } as any);
        sinon.stub(inviteAcceptance, 'acceptInvitesOnFirstLogin').resolves();
        sinon.stub(recordFunnelMetricModule, 'default').resolves();
    });

    afterEach(() => sinon.restore());

    [
        { name: 'a password sign-up that never used its link', accessLevels: [AccessLevels.DEFAULT] },
        {
            name: 'a phone-first sign-up',
            accessLevels: [AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED, AccessLevels.MOBILE_VERIFIED],
        },
        {
            name: 'a phone-first sign-up without a username yet',
            accessLevels: [AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES, AccessLevels.MOBILE_VERIFIED],
        },
    ].forEach(({ name, accessLevels }) => {
        it(`resets every other way in, and signs the owner in: ${name}`, async () => {
            given({ accessLevels });
            google(EMAIL);
            await signIn();

            expect(res.status.lastCall.args[0]).to.equal(201);
            expect(reset.calledOnce).to.equal(true);
            expect(reset.firstCall.args[0]).to.equal('account');
            // A real hash of something new, not a value anyone knows.
            expect(reset.firstCall.args[1]).to.match(/^\$2[aby]\$/);
            expect(removeDevices.calledOnceWith('account')).to.equal(true);
            expect(revokeKeys.calledOnceWith('account')).to.equal(true);
            // The new session is minted at the new version: at the old one it would be refused itself.
            expect(refreshToken.firstCall.args[3]).to.equal(1);

            const saved = JSON.parse(updateUser.firstCall.args[0].accessLevels);
            expect(saved).to.include(AccessLevels.EMAIL_VERIFIED);
            expect(saved).to.not.include(AccessLevels.MOBILE_VERIFIED);
        });
    });

    it('does it once: the next sign-in leaves the account alone', async () => {
        given({ accessLevels: [AccessLevels.EMAIL_VERIFIED, AccessLevels.MOBILE_VERIFIED] });
        google(EMAIL);
        await signIn();
        await signIn();

        expect(reset.calledOnce).to.equal(true);
        expect(refreshToken.lastCall.args[3]).to.equal(1);
    });

    it('leaves an account alone whose owner used the link in the e-mail', async () => {
        given({ accessLevels: [AccessLevels.EMAIL_VERIFIED, AccessLevels.MOBILE_VERIFIED], verificationCodes: USED_CODE });
        google(EMAIL);
        await signIn();

        expect(res.status.lastCall.args[0]).to.equal(201);
        expect(reset.called).to.equal(false);
        expect(removeDevices.called).to.equal(false);
        expect(revokeKeys.called).to.equal(false);
        expect(JSON.parse(updateUser.firstCall.args[0].accessLevels)).to.include(AccessLevels.MOBILE_VERIFIED);
    });

    it('records the e-mail of a new SSO account as proven', async () => {
        google('new.person@example.com');
        await signIn();

        expect(createUser.calledOnce).to.equal(true);
        expect(JSON.parse(createUser.firstCall.args[0].verificationCodes)).to.deep.equal(USED_CODE);
        expect(reset.called).to.equal(false);
    });

    it('proves nothing when someone signed in links a provider with another e-mail', async () => {
        given({ accessLevels: [AccessLevels.EMAIL_VERIFIED, AccessLevels.MOBILE_VERIFIED] });
        google('other@example.com');
        await signIn({}, { 'x-userid': 'account', authorization: 'Bearer token' });

        expect(res.status.lastCall.args[0]).to.equal(201);
        expect(reset.called).to.equal(false);
    });

    it('leaves the account alone when Facebook is linked, which reads no e-mail', async () => {
        given({ accessLevels: [AccessLevels.EMAIL_VERIFIED] });
        sinon.stub(oauth2, 'oAuthFacebook').resolves({ access_token: 'fb-token', expires_in: 60 });
        await signIn({ ssoProvider: 'facebook-instagram', isDashboard: true }, { 'x-userid': 'account', authorization: 'Bearer token' });

        expect(res.status.lastCall.args[0]).to.equal(201);
        expect(reset.called).to.equal(false);
    });

    [
        { step: 'the account', fail: () => reset.rejects(new Error('db')) },
        { step: 'its devices', fail: () => removeDevices.rejects(new Error('db')) },
        { step: 'its API keys', fail: () => revokeKeys.rejects(new Error('db')) },
    ].forEach(({ step, fail }) => {
        it(`signs nobody in when resetting ${step} fails, and leaves it to be done again`, async () => {
            given({ accessLevels: [AccessLevels.EMAIL_VERIFIED] });
            google(EMAIL);
            fail();
            await signIn();

            expect(res.status.lastCall.args[0]).to.be.at.least(500);
            expect(refreshToken.called).to.equal(false);
            expect(row.verificationCodes).to.deep.equal(UNUSED_CODE);
        });
    });
});
