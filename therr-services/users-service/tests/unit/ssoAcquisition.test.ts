import { expect } from 'chai';
import sinon from 'sinon';
import { OAuth2Client } from 'google-auth-library';
import { awsSES } from '../../src/api/aws';
import { validateCredentials } from '../../src/handlers/helpers/user';
import Store from '../../src/store';
import UsersStore from '../../src/store/UsersStore';
import UserAchievementsStore from '../../src/store/UserAchievementsStore';
import VerificationCodesStore from '../../src/store/VerificationCodesStore';

/**
 * #3384: a first-time Google/Apple sign-in creates the account through the login path, which never
 * recorded main."userAcquisition". Every SSO signup was indistinguishable from "attribution broke".
 */
describe('validateCredentials — first-time SSO records acquisition (#3384)', () => {
    const headers: any = {
        'x-platform': 'mobile',
        'x-brand-variation': 'habits',
        'x-localecode': 'en-us',
    };
    const acquisition = { utmSource: 'google-play', utmMedium: 'organic', surface: 'mobile' };

    let createAcquisition: sinon.SinonStub;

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
        createAcquisition = sinon.stub(Store.userAcquisition, 'createAcquisition').resolves([] as any);
    });

    afterEach(() => sinon.restore());

    it('writes the acquisition row for the new account, stamped with the brand', async () => {
        const [isValid] = await validateCredentials(headers, [], {
            locale: 'en-us', reqBody: ssoBody({ userAcquisition: acquisition }),
        }, {});

        expect(isValid).to.equal(true);
        expect(createAcquisition.calledOnce).to.equal(true);
        const row = createAcquisition.args[0][0];
        expect(row.userId).to.equal('new-user-1');
        expect(row.utmSource).to.equal('google-play');
        expect(row.utmMedium).to.equal('organic');
        expect(row.brandVariation).to.equal('habits');
    });

    it('writes nothing when the client captured nothing', async () => {
        await validateCredentials(headers, [], { locale: 'en-us', reqBody: ssoBody() }, {});

        expect(createAcquisition.called).to.equal(false);
    });

    it('writes nothing on a returning SSO login', async () => {
        findUser.resolves([{ id: 'existing-1', accessLevels: [] }]);

        await validateCredentials(headers, [], {
            locale: 'en-us', reqBody: ssoBody({ userAcquisition: acquisition }),
        }, {});

        expect(createAcquisition.called).to.equal(false);
    });
});
