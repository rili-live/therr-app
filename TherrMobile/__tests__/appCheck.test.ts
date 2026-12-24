jest.mock('@react-native-firebase/app', () => ({ getApp: jest.fn(() => ({ name: '[DEFAULT]' })) }));

let getToken: jest.Mock;
let initializeAppCheck: jest.Mock;

// A fresh registry per test, so the memoized App Check instance never leaks between cases. The
// native-module mock is re-required from the same registry the module's lazy `require` will use.
const loadAppCheck = (os: 'android' | 'ios' = 'android'): typeof import('../main/utilities/appCheck') => {
    jest.resetModules();
    require('react-native').Platform.OS = os;
    ({ getToken, initializeAppCheck } = require('@react-native-firebase/app-check'));
    return require('../main/utilities/appCheck');
};

describe('appCheck', () => {

    describe('needsAppCheckToken', () => {
        const { needsAppCheckToken } = loadAppCheck();

        it('matches only the routes that send a verification text', () => {
            expect(needsAppCheckToken('/phone/register/start')).toBe(true);
            expect(needsAppCheckToken('/phone/auth/start')).toBe(true);
            expect(needsAppCheckToken('/phone/verify')).toBe(true);
            expect(needsAppCheckToken('https://api.therr.com/v1/phone/auth/start?x=1')).toBe(true);
        });

        it('does not sweep in code verification or unrelated routes', () => {
            expect(needsAppCheckToken('/phone/auth/verify')).toBe(false);
            expect(needsAppCheckToken('/phone/register/verify')).toBe(false);
            expect(needsAppCheckToken('/phone/validate-code')).toBe(false);
            expect(needsAppCheckToken('/users-service/auth')).toBe(false);
            expect(needsAppCheckToken(undefined)).toBe(false);
        });
    });

    describe('getAppCheckHeaders', () => {
        it('returns the token on Android, initializing App Check once with auto-refresh off', async () => {
            const { getAppCheckHeaders } = loadAppCheck();

            expect(await getAppCheckHeaders()).toEqual({ 'x-firebase-appcheck': 'mockAppCheckToken' });
            expect(await getAppCheckHeaders()).toEqual({ 'x-firebase-appcheck': 'mockAppCheckToken' });
            expect(initializeAppCheck).toHaveBeenCalledTimes(1);
            expect(initializeAppCheck.mock.calls[0][1]).toMatchObject({ isTokenAutoRefreshEnabled: false });
        });

        it('sends no token on iOS until App Attest is configured', async () => {
            const { getAppCheckHeaders } = loadAppCheck('ios');

            expect(await getAppCheckHeaders()).toEqual({});
            expect(initializeAppCheck).not.toHaveBeenCalled();
        });

        it('reports a token failure instead of throwing, so sign-in falls back to the strict lane', async () => {
            const { getAppCheckHeaders } = loadAppCheck();
            getToken.mockRejectedValueOnce(Object.assign(new Error('Play Integrity unavailable'), { code: 'appCheck/token-error' }));

            expect(await getAppCheckHeaders()).toEqual({ 'x-appcheck-error': 'appCheck/token-error: Play Integrity unavailable' });
        });

        it('keeps the reason to one short line of ASCII, which is all a header may hold', async () => {
            const { getAppCheckHeaders } = loadAppCheck();
            getToken.mockRejectedValueOnce(new Error(`Échec\nréseau ${'x'.repeat(500)}`));

            const reason = (await getAppCheckHeaders())['x-appcheck-error'];
            expect(reason).toMatch(/^[\x20-\x7E]{1,200}$/);
        });

        it('retries initialization after it fails once', async () => {
            const { getAppCheckHeaders } = loadAppCheck();
            initializeAppCheck.mockRejectedValueOnce(new Error('not configured'));

            expect(await getAppCheckHeaders()).toEqual({ 'x-appcheck-error': 'not configured' });
            expect(await getAppCheckHeaders()).toEqual({ 'x-firebase-appcheck': 'mockAppCheckToken' });
        });

        it('gives up after the timeout rather than holding the request', async () => {
            jest.useFakeTimers();
            const { getAppCheckHeaders } = loadAppCheck();
            getToken.mockReturnValueOnce(new Promise(() => {}));

            const pending = getAppCheckHeaders();
            await jest.advanceTimersByTimeAsync(5000);

            expect(await pending).toEqual({ 'x-appcheck-error': 'timeout' });
            jest.useRealTimers();
        });
    });
});
