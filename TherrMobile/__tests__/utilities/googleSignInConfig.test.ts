import { readFileSync } from 'fs';
import { resolve } from 'path';
import { GoogleSignin } from '@react-native-google-signin/google-signin';

jest.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: { configure: jest.fn() } }));
jest.mock('therr-react/redux/actions', () => ({ UsersActions: class {} }));
jest.mock('../../main/utilities/SecureStorage', () => ({}));
jest.mock('../../main/socket-io-middleware', () => ({ socketIO: {} }));

const envConfig = require('../../env-config');
const serverConfig = require('../../../global-config');

const read = (path: string) => readFileSync(resolve(__dirname, '../..', path), 'utf8');

/**
 * A mismatch between these only shows when someone tries to sign in with Google on an iPhone (#3216).
 */
describe('Google sign-in client ids', () => {
    it.each(['development', 'production'])('agree between the app and the server in %s', (env) => {
        expect(envConfig[env].googleOAuth2IosClientId).toBeTruthy();
        expect(envConfig[env].googleOAuth2IosClientId).toBe(serverConfig[env].googleOAuth2IosClientId);
        expect(envConfig[env].googleOAuth2WebClientId).toBe(serverConfig[env].googleOAuth2WebClientId);
    });

    it.each(['development', 'production'])('register the iOS redirect scheme used in %s', (env) => {
        const reversedClientId = envConfig[env].googleOAuth2IosClientId.split('.').reverse().join('.');

        expect(read('ios/Therr/Info.plist')).toContain(`<string>${reversedClientId}</string>`);
    });

    it('pass the web client and the iOS client as separate values', () => {
        require('../../main/redux/actions/UsersActions');

        expect(GoogleSignin.configure).toHaveBeenCalledWith({
            webClientId: envConfig.development.googleOAuth2WebClientId,
            iosClientId: envConfig.development.googleOAuth2IosClientId,
        });
    });
});

describe('iOS entitlements', () => {
    it.each(['Debug', 'Release'])('are signed into the %s build, with sign-in, push and both link hosts', (configuration) => {
        expect(read('ios/Therr.xcodeproj/project.pbxproj')).toContain(`CODE_SIGN_ENTITLEMENTS = Therr/Therr${configuration}.entitlements;`);

        const entitlements = read(`ios/Therr/Therr${configuration}.entitlements`);
        expect(entitlements).toContain('<key>aps-environment</key>');
        expect(entitlements).toContain('<key>com.apple.developer.applesignin</key>');
        expect(entitlements).toContain('<string>applinks:therr.com</string>');
        expect(entitlements).toContain('<string>applinks:www.therr.com</string>');
    });
});
