/**
 * @jest-environment jsdom
 */

jest.mock('../socket-io-middleware', () => ({
    __esModule: true,
    default: () => (next: any) => (action: any) => next(action),
    updateSocketToken: jest.fn(),
}));

const signedInUser = { id: 'user-1', idToken: 'token', accessLevels: ['user.default'] };

// The store reads window and localStorage when it is first imported
const loadStore = () => {
    let loaded: any;
    jest.isolateModules(() => {
        loaded = require('../store'); // eslint-disable-line global-require
    });
    return loaded;
};

describe('store serverState', () => {
    afterEach(() => {
        localStorage.clear();
        delete (window as any).__PRELOADED_STATE__; // eslint-disable-line no-underscore-dangle
    });

    // React hydrates with serverState. If the signed-in user leaks into it, the first client render differs
    // from the server's and the server-rendered page is thrown away (#3556).
    it('keeps the server\'s signed-out user apart from the signed-in one in the store', () => {
        const user = { details: {}, settings: { locale: 'en-us' } };
        (window as any).__PRELOADED_STATE__ = { user }; // eslint-disable-line no-underscore-dangle
        localStorage.setItem('therrUser', JSON.stringify(signedInUser));

        const { default: store, serverState } = loadStore();

        expect(serverState.user).toEqual({ details: {}, settings: { locale: 'en-us' } });
        expect(store.getState().user.isAuthenticated).toBe(true);
        expect(store.getState().user.details.id).toBe('user-1');
    });

    it('is undefined when the page has no server state, so hydration falls back to the store', () => {
        expect(loadStore().serverState).toBeUndefined();
    });
});
