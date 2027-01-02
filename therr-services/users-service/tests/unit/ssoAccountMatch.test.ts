/**
 * Which account an SSO sign-in opens. It has to be the one that belongs to the e-mail in the provider's
 * verified token. The e-mail and username in the request are the client's word: they can name anyone.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import { OAuth2Client } from 'google-auth-library';
import appleSignin from 'apple-signin-auth';
import { AccessLevels, ErrorCodes } from 'therr-js-utilities/constants';
import * as oauth2 from '../../src/api/oauth2';
import * as facebook from '../../src/api/facebook/user';
import { awsSES } from '../../src/api/aws';
import TherrEventEmitter from '../../src/api/TherrEventEmitter';
import { login } from '../../src/handlers/auth';
import * as inviteAcceptance from '../../src/handlers/helpers/inviteAcceptance';
import Store from '../../src/store';
import * as recordFunnelMetricModule from '../../src/utilities/recordFunnelMetric';
import * as userHelpers from '../../src/utilities/userHelpers';

const account = (id: string, email: string) => ({
    id, email, userName: id, accessLevels: [AccessLevels.EMAIL_VERIFIED], loginCount: 5,
});

const VICTIM = account('victim', 'victim@example.com');
const OWNER = account('owner', 'owner@example.com');

describe('SSO sign-in opens the account the provider vouches for', () => {
    let accounts: any[];
    let res: any;
    let updateUser: sinon.SinonStub;
    let createUser: sinon.SinonStub;
    let acceptInvites: sinon.SinonStub;
    let sendEmail: sinon.SinonStub;

    const signIn = async (body: any, headers: any = {}) => {
        await login({
            headers: { 'x-localecode': 'en-us', 'x-brand-variation': 'habits', ...headers },
            body: { isSSO: true, idToken: 'id-token', ...body },
        } as any, res, (() => undefined) as any);
        return updateUser.lastCall?.args[1]?.id;
    };
    const google = (payload: any) => sinon.stub(OAuth2Client.prototype, 'verifyIdToken').resolves({ getPayload: () => payload } as any);
    const apple = (payload: any) => sinon.stub(appleSignin, 'verifyIdToken').resolves(payload);
    const facebookMe = (data: any) => {
        sinon.stub(oauth2, 'oAuthFacebook').resolves({ access_token: 'fb-token', expires_in: 60 });
        return sinon.stub(facebook, 'getMe').resolves({ data } as any);
    };

    beforeEach(() => {
        accounts = [VICTIM, OWNER];
        res = { status: sinon.stub().returnsThis(), send: sinon.stub().returnsThis() };
        // Answers like the real query: any one of the conditions matches.
        sinon.stub(Store.users, 'getUserByConditions').callsFake((...conditions: any[]) => Promise.resolve(
            accounts.filter((row) => conditions.slice(0, 3).some((condition) => condition
                && Object.keys(condition).every((key) => row[key] === condition[key]))).slice(0, 1),
        ));
        updateUser = sinon.stub(Store.users, 'updateUser').callsFake((_params: any, { id }: any) => Promise.resolve([{ id }]) as any);
        createUser = sinon.stub(Store.users, 'createUser').callsFake((params: any) => Promise.resolve([{ ...params, id: 'created' }]) as any);
        sinon.stub(Store.users, 'upsertBrandVariation').resolves([] as any);
        sinon.stub(Store.userOrganizations, 'get').resolves([] as any);
        sinon.stub(Store.verificationCodes, 'createCode').resolves([] as any);
        sinon.stub(Store.userAchievements, 'create').resolves([] as any);
        sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([] as any);
        sinon.stub(Store.userAcquisition, 'createAcquisition').resolves([] as any);
        sendEmail = sinon.stub(awsSES, 'sendEmail').resolves({} as any);
        sinon.stub(TherrEventEmitter, 'runThoughtDistributorAlgorithm').resolves({} as any);
        sinon.stub(userHelpers, 'createUserToken').returns('id-token' as any);
        sinon.stub(userHelpers, 'createRefreshToken').returns({ token: 'refresh-token' } as any);
        acceptInvites = sinon.stub(inviteAcceptance, 'acceptInvitesOnFirstLogin').resolves();
        sinon.stub(recordFunnelMetricModule, 'default').resolves();
    });

    afterEach(() => sinon.restore());

    [
        { claim: 'e-mail', body: { userEmail: VICTIM.email } },
        { claim: 'username', body: { userName: VICTIM.userName, userEmail: OWNER.email } },
        { claim: 'e-mail field', body: { email: VICTIM.email } },
    ].forEach(({ claim, body }) => {
        it(`Google: ignores someone else's ${claim} in the request`, async () => {
            google({ email: OWNER.email, email_verified: true });
            expect(await signIn({ ssoProvider: 'google', ...body })).to.equal('owner');
        });

        it(`Apple: ignores someone else's ${claim} in the request`, async () => {
            apple({ email: OWNER.email, email_verified: 'true' });
            expect(await signIn({ ssoProvider: 'apple', ...body })).to.equal('owner');
        });

        it(`Facebook: ignores someone else's ${claim} in the request`, async () => {
            facebookMe({ email: OWNER.email });
            expect(await signIn({ ssoProvider: 'facebook-instagram', isDashboard: true, ...body })).to.equal('owner');
        });
    });

    it('creates a new account with the provider\'s e-mail, not the one in the request', async () => {
        google({ email: 'new.person@gmail.com', email_verified: true });

        expect(await signIn({ ssoProvider: 'google', userEmail: 'someone.else@example.com' })).to.equal('created');

        // As the gateway rewrites a Gmail address.
        expect(createUser.firstCall.args[0].email).to.equal('newperson@gmail.com');
    });

    it('sends the welcome e-mail to the provider\'s address, dots included where they matter', async () => {
        google({ email: 'first.last@live.com', email_verified: true });
        await signIn({ ssoProvider: 'google', userEmail: 'first.last@live.com' });
        await new Promise((resolve) => { setTimeout(resolve, 50); });

        const recipients = JSON.stringify(sendEmail.args);
        expect(recipients).to.contain('first.last@live.com');
        expect(recipients).to.not.contain('firstlast@live.com');
    });

    it('signs in when the request carries no e-mail, as Apple sends none to the app after the first time', async () => {
        apple({ email: OWNER.email, email_verified: true });

        expect(await signIn({ ssoProvider: 'apple', userEmail: '' })).to.equal('owner');
        expect(createUser.called).to.equal(false);
    });

    [
        { name: 'dots in a Gmail address', token: 'First.Last@gmail.com', stored: 'firstlast@gmail.com' },
        { name: 'a tag the gateway removes', token: 'me+therr@icloud.com', stored: 'me@icloud.com' },
        { name: 'a tag kept by a Facebook sign-up', token: 'me+therr@icloud.com', stored: 'me+therr@icloud.com' },
        { name: 'capital letters', token: 'Person@Company.com', stored: 'person@company.com' },
    ].forEach(({ name, token, stored }) => {
        it(`finds the existing account despite ${name}`, async () => {
            accounts = [account('existing', stored)];
            google({ email: token, email_verified: true });

            expect(await signIn({ ssoProvider: 'google', userEmail: token })).to.equal('existing');
            expect(createUser.called).to.equal(false);
        });
    });

    [
        { name: 'Google has not verified the e-mail', provider: 'google', stub: () => google({ email: OWNER.email, email_verified: false }) },
        { name: 'the Google token has no e-mail', provider: 'google', stub: () => google({ email_verified: true }) },
        { name: 'Apple has not verified the e-mail', provider: 'apple', stub: () => apple({ email: OWNER.email, email_verified: 'false' }) },
        { name: 'the Apple token has no e-mail', provider: 'apple', stub: () => apple({ email_verified: true }) },
        { name: 'Facebook gives no e-mail', provider: 'facebook-instagram', stub: () => facebookMe({ id: '1' }) },
    ].forEach(({ name, provider, stub }) => {
        it(`refuses when ${name}, whatever the request says`, async () => {
            stub();
            await signIn({ ssoProvider: provider, userEmail: VICTIM.email });

            expect(res.status.firstCall.args[0]).to.equal(401);
            // Clients choose their own text by this code
            expect(res.send.firstCall.args[0].errorCode).to.equal(ErrorCodes.SSO_EMAIL_MISSING);
            expect(updateUser.called).to.equal(false);
            expect(createUser.called).to.equal(false);
        });
    });

    [
        { locale: 'en-us', text: 'Facebook didn\'t share a verified e-mail address. Sign in another way.' },
        { locale: 'es', text: 'Facebook no compartió un correo electrónico verificado. Inicia sesión de otra forma.' },
        { locale: 'fr-ca', text: 'Facebook n\'a pas fourni d\'adresse courriel vérifiée. Connecte-toi autrement.' },
    ].forEach(({ locale, text }) => {
        it(`says the e-mail is missing, not that a password is wrong (${locale})`, async () => {
            facebookMe({ id: '1' });
            await signIn({ ssoProvider: 'facebook-instagram', isDashboard: true }, { 'x-localecode': locale });

            expect(res.send.firstCall.args[0].message).to.equal(text);
        });
    });

    [
        { name: 'answers with an error', errors: { message: 'Service temporarily unavailable', code: 2 } },
        { name: 'does not answer', errors: undefined },
    ].forEach(({ name, errors }) => {
        it(`answers a server error when Facebook's profile request ${name}`, async () => {
            facebookMe({ errors });
            await signIn({ ssoProvider: 'facebook-instagram', isDashboard: true });

            expect(res.status.firstCall.args[0]).to.equal(500);
            expect(updateUser.called).to.equal(false);
            expect(createUser.called).to.equal(false);
        });
    });

    it('links Facebook to the account that is signed in, even with another e-mail', async () => {
        const getMe = facebookMe({ email: 'other@example.com' });

        expect(await signIn(
            { ssoProvider: 'facebook-instagram', isDashboard: true },
            { 'x-userid': 'owner', authorization: 'Bearer token' },
        )).to.equal('owner');
        expect(getMe.called).to.equal(false);
        expect(createUser.called).to.equal(false);
    });

    it('does not run the first-login steps again for a returning account', async () => {
        google({ email: OWNER.email, email_verified: true });
        await signIn({ ssoProvider: 'google', userEmail: OWNER.email });

        expect(acceptInvites.called).to.equal(false);
    });
});
