import { expect } from 'chai';
import sinon from 'sinon';
import appleSignin from 'apple-signin-auth';
import { validateCredentials } from '../../src/handlers/helpers/user';

/**
 * #3221: Apple issues the token to the bundle id of the app that asked for it. Friends with Habits has
 * its own iOS app, and with only Therr's id accepted every Habits sign-in with Apple was refused.
 */
describe('validateCredentials — Apple token audience', () => {
    afterEach(() => sinon.restore());

    it('accepts a token issued to either iOS app, and to nothing else', async () => {
        const verifyIdToken = sinon.stub(appleSignin, 'verifyIdToken').resolves({ email_verified: true } as any);

        await validateCredentials({} as any, [{ id: 'user-1', accessLevels: [] }], {
            locale: 'en-us',
            reqBody: {
                isSSO: true, ssoProvider: 'apple', ssoPlatform: 'ios', idToken: 'id-token', nonce: 'nonce', userEmail: 'person@example.com',
            } as any,
        }, {});

        // The library types these options as `{}`.
        const options = verifyIdToken.args[0][1] as any;
        expect(options.audience).to.deep.equal(['com.therr.mobile.Therr', 'com.therr.habits']);
        expect(options.nonce).to.equal('nonce');
    });
});
