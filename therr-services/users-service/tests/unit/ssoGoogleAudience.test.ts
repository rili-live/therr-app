import { expect } from 'chai';
import sinon from 'sinon';
import { OAuth2Client } from 'google-auth-library';
import { validateCredentials } from '../../src/handlers/helpers/user';
import * as globalConfig from '../../../../global-config';

/**
 * #3216: the iOS app asks Google for a token issued to the web client, like Android does. Builds from
 * before that change send one issued to the iOS client, and both have to keep working.
 */
describe('validateCredentials — Google token audience', () => {
    const config = globalConfig[process.env.NODE_ENV || 'development'];
    let verifyIdToken: sinon.SinonStub;

    const signIn = (ssoPlatform?: string) => validateCredentials({} as any, [{ id: 'user-1', accessLevels: [] }], {
        locale: 'en-us',
        reqBody: {
            isSSO: true, ssoProvider: 'google', ssoPlatform, idToken: 'id-token', userEmail: 'person@example.com',
        } as any,
    }, {});

    beforeEach(() => {
        verifyIdToken = sinon.stub(OAuth2Client.prototype, 'verifyIdToken').resolves({
            getPayload: () => ({ email_verified: true }),
        } as any);
    });

    afterEach(() => sinon.restore());

    it('accepts the web client or the iOS client from iOS', async () => {
        await signIn('ios');

        expect(config.googleOAuth2IosClientId).to.be.a('string');
        expect(verifyIdToken.args[0][0].audience).to.deep.equal([
            config.googleOAuth2WebClientId,
            config.googleOAuth2IosClientId,
        ]);
    });

    it('accepts only the web client from Android and web', async () => {
        await signIn('android');
        await signIn();

        expect(verifyIdToken.args[0][0].audience).to.equal(config.googleOAuth2WebClientId);
        expect(verifyIdToken.args[1][0].audience).to.equal(config.googleOAuth2WebClientId);
    });
});
