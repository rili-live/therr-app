/**
 * @jest-environment jsdom
 */
jest.mock('../socket-io-middleware', () => ({
    __esModule: true,
    default: () => (next: any) => (action: any) => next(action),
    updateSocketToken: jest.fn(),
}));

const loadSettings = () => {
    let settings: any;
    jest.isolateModules(() => {
        // eslint-disable-next-line global-require, @typescript-eslint/no-var-requires
        settings = require('../store').default.getState().user.settings;
    });
    return settings;
};
const storeSettings = (storage: Storage, settings: any) => storage.setItem('therrUserSettings', JSON.stringify(settings));

// A logout keeps localStorage.therrUserSettings, so the next person's page can find the previous one's (#3708)
describe('dashboard store settings', () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        sessionStorage.setItem('therrUser', JSON.stringify({ id: 'user-1', idToken: 'token' }));
    });

    it('skips settings someone else left, for those of the person signed in', () => {
        storeSettings(localStorage, { id: 'user-2', settingsBio: 'user-2' });
        storeSettings(sessionStorage, { id: 'user-1', settingsBio: 'user-1' });

        expect(loadSettings().settingsBio).toBe('user-1');
    });

    it('falls back to the defaults when only someone else\'s are stored', () => {
        storeSettings(localStorage, { id: 'user-2', settingsBio: 'user-2' });

        expect(loadSettings()).toEqual({ locale: 'en-us', mobileThemeName: 'retro' });
    });

    it.each([['their own', { id: 'user-1' }], ['ones without an id', {}]])('still reads %s from localStorage first', (_name, owner) => {
        storeSettings(localStorage, { ...owner, settingsBio: 'local' });
        storeSettings(sessionStorage, { id: 'user-1', settingsBio: 'tab' });

        expect(loadSettings().settingsBio).toBe('local');
    });
});
