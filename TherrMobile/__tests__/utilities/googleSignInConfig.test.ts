import { readFileSync } from 'fs';
import { resolve } from 'path';
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { BrandVariations } from 'therr-js-utilities/constants';
import { CURRENT_BRAND_VARIATION } from '../../main/config/brandConfig';

jest.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: { configure: jest.fn() } }));
jest.mock('therr-react/redux/actions', () => ({ UsersActions: class {} }));
jest.mock('../../main/utilities/SecureStorage', () => ({}));
jest.mock('../../main/socket-io-middleware', () => ({ socketIO: {} }));

const envConfig = require('../../env-config');
const serverConfig = require('../../../global-config');

// Brand-relative, so the same suite passes on `general` and on each niche branch.
const LINK_HOSTS: Partial<Record<BrandVariations, string[]>> = {
    [BrandVariations.HABITS]: ['habits.therr.com', 'www.habits.therr.com'],
};
const linkHosts = LINK_HOSTS[CURRENT_BRAND_VARIATION] || ['therr.com', 'www.therr.com'];

// A brand with its own iOS app has its own iOS client. The server needs to know only Therr's, for
// builds from before IOS-07: every other token is issued to the web client, which all brands share.
const hasOwnIosClient = CURRENT_BRAND_VARIATION === BrandVariations.HABITS;

const read = (path: string) => readFileSync(resolve(__dirname, '../..', path), 'utf8');

/**
 * A mismatch between these only shows when someone tries to sign in with Google on an iPhone (#3216).
 */
describe('Google sign-in client ids', () => {
    it.each(['development', 'production'])('agree between the app and the server in %s', (env) => {
        expect(envConfig[env].googleOAuth2IosClientId).toBeTruthy();
        expect(envConfig[env].googleOAuth2IosClientId === serverConfig[env].googleOAuth2IosClientId).toBe(!hasOwnIosClient);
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
    it.each(['Debug', 'Release'])('are signed into the %s build, with sign-in, push and only this brand\'s link hosts', (configuration) => {
        expect(read('ios/Therr.xcodeproj/project.pbxproj')).toContain(`CODE_SIGN_ENTITLEMENTS = Therr/Therr${configuration}.entitlements;`);

        const entitlements = read(`ios/Therr/Therr${configuration}.entitlements`);
        expect(entitlements).toContain('<key>aps-environment</key>');
        expect(entitlements).toContain('<key>com.apple.developer.applesignin</key>');
        expect(entitlements.match(/applinks:[^<]+/g)).toEqual(linkHosts.map((host) => `applinks:${host}`));
    });
});
