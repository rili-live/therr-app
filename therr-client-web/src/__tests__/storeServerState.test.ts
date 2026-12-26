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

// #3706: redux-persist keeps one copy in localStorage for every tab, written by whichever wrote last
describe('store after someone else signed in from another tab', () => {
    const persist = (id: string) => localStorage.setItem('persist:therr-root', JSON.stringify({
        user: JSON.stringify({ details: { id, idToken: `persisted-${id}` }, isAuthenticated: true, settings: { rememberMe: true } }),
        notifications: JSON.stringify({ messages: [{ id: `for-${id}` }] }),
        _persist: JSON.stringify({ version: 1, rehydrated: true }),
    }));
    const signIn = (storage: Storage, id: string) => {
        storage.setItem('therrUser', JSON.stringify({ id, idToken: `stored-${id}` }));
        storage.setItem('therrUserSettings', JSON.stringify({ id, rememberMe: true }));
        storage.setItem('therrRefreshToken', `refresh-${id}`);
    };
    let persistorOfLastLoad: any;
    const loadRehydrated = async () => {
        const { default: store, persistor } = loadStore();
        persistorOfLastLoad = persistor;
        for (let i = 0; i < 100 && !persistor.getState().bootstrapped; i += 1) {
            // eslint-disable-next-line no-await-in-loop
            await new Promise((resolve) => { setTimeout(resolve, 5); });
        }
        expect(persistor.getState().bootstrapped).toBe(true);
        persistor.pause();
        return store.getState();
    };

    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
    });
    afterEach(() => {
        localStorage.clear();
        sessionStorage.clear();
    });

    it('does not bring back the previous person from the persisted copy', async () => {
        signIn(localStorage, 'user-2');
        persist('user-1');

        const { user, notifications } = await loadRehydrated();

        expect(user.details).toEqual({ id: 'user-2', idToken: 'stored-user-2' });
        expect(user.settings.rememberMe).toBe(true);
        expect(JSON.stringify(notifications)).not.toContain('for-user-1');
    });

    it('still restores the persisted copy of the same person', async () => {
        signIn(localStorage, 'user-1');
        persist('user-1');

        const { notifications } = await loadRehydrated();

        expect(JSON.stringify(notifications)).toContain('for-user-1');
    });

    it('starts signed out when only the persisted copy is left, as after closing the browser', async () => {
        persist('user-1');

        const { user, notifications } = await loadRehydrated();

        expect(user.isAuthenticated).toBe(false);
        expect(user.details).toEqual({});
        expect(JSON.stringify(notifications)).not.toContain('for-user-1');
        persistorOfLastLoad.persist();
        await persistorOfLastLoad.flush();
        expect(localStorage.getItem('persist:therr-root')).not.toContain('persisted-user-1');
    });

    it.each([
        ['has just logged out', { id: 'user-1', userName: 'name-1' }],
        ['was never signed in', {}],
    ])('stays signed in when the persisted copy is from a page that %s', async (_name, details) => {
        signIn(sessionStorage, 'user-1');
        localStorage.setItem('persist:therr-root', JSON.stringify({
            user: JSON.stringify({ details, isAuthenticated: false, settings: {} }),
            _persist: JSON.stringify({ version: 1, rehydrated: true }),
        }));

        const { user } = await loadRehydrated();

        expect(user.isAuthenticated).toBe(true);
        expect(user.details.id).toBe('user-1');
    });

    it.each([[true, undefined], [undefined, true]])(
        'takes rememberMe (%s) from the stored login, not from the persisted copy (%s)',
        async (stored, persisted) => {
            const storage = stored ? localStorage : sessionStorage;
            signIn(storage, 'user-1');
            storage.setItem('therrUserSettings', JSON.stringify({ id: 'user-1', rememberMe: stored }));
            localStorage.setItem('persist:therr-root', JSON.stringify({
                user: JSON.stringify({
                    details: { id: 'user-1', idToken: 'persisted' }, isAuthenticated: true, settings: { rememberMe: persisted, settingsBio: 'Bio' },
                }),
                _persist: JSON.stringify({ version: 1, rehydrated: true }),
            }));

            const { user } = await loadRehydrated();

            expect(user.settings.rememberMe).toBe(stored);
            expect(user.settings.settingsBio).toBe('Bio');
        },
    );

    it('stays with the person whose login this tab has', async () => {
        signIn(sessionStorage, 'user-1');
        signIn(localStorage, 'user-2');
        persist('user-2');

        const { user } = await loadRehydrated();

        expect(user.details).toEqual({ id: 'user-1', idToken: 'stored-user-1' });
        expect(user.isAuthenticated).toBe(true);
    });

    it('shows the remembered person when this tab has no login of its own', async () => {
        sessionStorage.setItem('therrUser', JSON.stringify({ id: 'user-1' }));
        signIn(localStorage, 'user-2');

        expect((await loadRehydrated()).user.details.id).toBe('user-2');
    });

    it.each([
        ['a saved profile', { id: 'user-1', idToken: 'id-1' }, null],
        ['a password change from before ids were kept', { idToken: 'id-1' }, 'refresh-user-1'],
    ])('clears what the previous person left in this tab: %s', async (_name, left, refreshToken) => {
        sessionStorage.setItem('therrUser', JSON.stringify(left));
        sessionStorage.setItem('therrUserSettings', JSON.stringify({ id: 'user-1' }));
        if (refreshToken) {
            sessionStorage.setItem('therrRefreshToken', refreshToken);
        }
        signIn(localStorage, 'user-2');

        expect((await loadRehydrated()).user.details.id).toBe('user-2');
        ['therrUser', 'therrUserSettings', 'therrRefreshToken'].forEach((key) => expect(sessionStorage.getItem(key)).toBeNull());
    });

    it('does not remember a login that asked not to be, because of settings an earlier one left', async () => {
        signIn(sessionStorage, 'user-1');
        sessionStorage.setItem('therrUserSettings', JSON.stringify({ id: 'user-1', rememberMe: false }));
        localStorage.setItem('therrUserSettings', JSON.stringify({ id: 'user-1', rememberMe: true }));
        persist('user-2');

        const { user } = await loadRehydrated();

        expect(user.details.id).toBe('user-1');
        expect(user.settings.rememberMe).toBeFalsy();
    });
});
