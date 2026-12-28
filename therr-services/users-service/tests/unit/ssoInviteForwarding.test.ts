import { expect } from 'chai';
import sinon from 'sinon';
import { OAuth2Client } from 'google-auth-library';
import { awsSES } from '../../src/api/aws';
import { validateCredentials } from '../../src/handlers/helpers/user';
import * as usernameReferral from '../../src/handlers/helpers/usernameReferral';
import Store from '../../src/store';
import UsersStore from '../../src/store/UsersStore';
import UserAchievementsStore from '../../src/store/UserAchievementsStore';
import VerificationCodesStore from '../../src/store/VerificationCodesStore';

/**
 * #3259: a first-time Google/Apple sign-in is a sign-up, and it used to drop the invite. An invitee
 * who tapped "Continue with Google" instead of the e-mail form was never connected to the friend
 * who invited them and earned neither side the referral reward.
 */
describe('validateCredentials — first-time SSO carries the invite (#3259)', () => {
    const headers: any = {
        'x-platform': 'mobile',
        'x-brand-variation': 'habits',
        'x-localecode': 'en-us',
    };
    const INVITE_TOKEN = '8f14e45f-ceea-4e7b-9a6b-0c6f3b2a1d11';

    let getInviteByToken: sinon.SinonStub;
    let reward: sinon.SinonStub;
    let connect: sinon.SinonStub;
    let findInviter: sinon.SinonStub;

    let findUser: sinon.SinonStub;

    const ssoBody = (extra: Record<string, any> = {}): any => ({
        isSSO: true,
        ssoProvider: 'google',
        idToken: 'id-token',
        password: '',
        userPhoneNumber: '',
        userEmail: 'new.person@example.com',
        userFirstName: 'New',
        userLastName: 'Person',
        ...extra,
    });

    beforeEach(() => {
        sinon.stub(OAuth2Client.prototype, 'verifyIdToken').resolves({
            getPayload: () => ({ email_verified: true, email: 'new.person@example.com' }),
        } as any);
        const query = () => Promise.resolve({ rows: [{ id: 'new-user-1', isUnclaimed: false }] });
        sinon.stub(Store, 'users').value(new UsersStore({ read: { query }, write: { query } } as any));
        findUser = sinon.stub(Store.users, 'getUserByConditions').resolves([]);
        sinon.stub(Store, 'verificationCodes').value(new VerificationCodesStore({ write: { query: () => Promise.resolve({}) } } as any));
        sinon.stub(Store, 'userAchievements').value(new UserAchievementsStore({
            read: { query: () => Promise.resolve({ rows: [] }) },
            write: { query: () => Promise.resolve({ rows: [] }) },
        } as any));
        sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([] as any);
        sinon.stub(awsSES, 'sendEmail').resolves({} as any);
        getInviteByToken = sinon.stub(Store.invites, 'getInviteByToken').resolves(undefined);
        findInviter = sinon.stub(usernameReferral, 'findReferralInviterId').resolves('inviter-1');
        reward = sinon.stub(usernameReferral, 'rewardReferralInviter');
        connect = sinon.stub(usernameReferral, 'connectReferralInviter');
    });

    afterEach(() => sinon.restore());

    it('connects and rewards the inviter named by a username invite code', async () => {
        const [isValid, user] = await validateCredentials(headers, [], { locale: 'en-us', reqBody: ssoBody({ inviteCode: 'alice' }) }, {});

        expect(isValid).to.equal(true);
        expect(user.id).to.equal('new-user-1');
        expect(findInviter.calledWith('alice')).to.equal(true);
        expect(reward.calledWith(sinon.match.any, 'inviter-1')).to.equal(true);
        expect(connect.calledWith('inviter-1', 'new-user-1')).to.equal(true);
    });

    it('resolves the invite-link token', async () => {
        await validateCredentials(headers, [], { locale: 'en-us', reqBody: ssoBody({ inviteToken: INVITE_TOKEN }) }, {});

        expect(getInviteByToken.calledWith(INVITE_TOKEN)).to.equal(true);
    });

    it('rewards nobody for a username that does not exist', async () => {
        findInviter.resolves(undefined);

        await validateCredentials(headers, [], { locale: 'en-us', reqBody: ssoBody({ inviteCode: 'nobody' }) }, {});

        expect(reward.called).to.equal(false);
        expect(connect.called).to.equal(false);
    });

    it('treats a PACT-XXXX code as not a referral', async () => {
        await validateCredentials(headers, [], { locale: 'en-us', reqBody: ssoBody({ inviteCode: 'PACT-AB12' }) }, {});

        expect(findInviter.called).to.equal(false);
    });

    it('ignores the invite on a returning SSO login', async () => {
        findUser.resolves([{ id: 'existing-1', accessLevels: [] }]);

        await validateCredentials(headers, [], {
            locale: 'en-us', reqBody: ssoBody({ inviteCode: 'alice' }),
        }, {});

        expect(findInviter.called).to.equal(false);
    });
});
