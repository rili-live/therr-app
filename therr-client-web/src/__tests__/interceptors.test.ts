/**
 * @jest-environment jsdom
 */
import axios from 'axios';
import { SOCKET_MIDDLEWARE_ACTION, SocketClientActionTypes, SocketServerActionTypes } from 'therr-js-utilities/constants';
import { UsersService } from 'therr-react/services';
import initInterceptors from '../interceptors';
import { messageHold, reconnectSocketWithToken, socketIO } from '../socket-io-middleware';
import store from '../store';
import reloadPage from '../utilities/reloadPage';

jest.mock('../store', () => ({
    __esModule: true,
    default: { getState: jest.fn(() => ({ user: { details: {}, settings: {} } })), dispatch: jest.fn() },
}));
jest.mock('../utilities/reloadPage', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../redux/actions/UsersActions', () => ({
    __esModule: true,
    default: { logout: jest.fn(() => ({ type: 'LOGOUT' })) },
}));
jest.mock('../socket-io-middleware', () => {
    const { EventEmitter } = jest.requireActual('events');
    return {
        socketIO: new EventEmitter(),
        reconnectSocketWithToken: jest.fn(),
        messageHold: { setRefreshToken: jest.fn(), isHolding: jest.fn(() => false) },
    };
});

const REFRESH_KEY = 'therrRefreshToken';
const refused = { response: { status: 401 } };
const newTokens = { data: { idToken: 'new-id-token', refreshToken: 'rotated' } };

const build401 = () => ({
    config: {
        url: '/api/data',
        headers: {},
        adapter: (config: any) => Promise.resolve({
            data: 'retried', status: 200, statusText: 'OK', headers: {}, config,
        }),
    },
    response: { status: 401, data: {} },
});

const flushPromises = () => new Promise((resolve) => { setTimeout(resolve, 0); });

// #3388: a password change revokes this tab's tokens and hands it new ones. A 401 that lands
// before they are stored refreshes with the revoked token.
describe('web interceptors — refresh refused after a password change', () => {
    const navigate = jest.fn();
    let onResponseError: (error: any) => Promise<any>;
    let refreshToken: jest.SpyInstance;

    beforeAll(() => {
        const use = jest.spyOn(axios.interceptors.response, 'use');
        initInterceptors(navigate, 'https://api.example.com');
        onResponseError = use.mock.calls[0][1] as any;
        use.mockRestore();
    });

    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
        (store.dispatch as jest.Mock).mockClear();
        refreshToken = jest.spyOn(UsersService, 'refreshToken');
    });

    afterEach(() => refreshToken.mockRestore());

    it('retries once with a token stored while the refresh was in flight', async () => {
        sessionStorage.setItem(REFRESH_KEY, 'revoked');
        refreshToken
            .mockImplementationOnce(() => {
                sessionStorage.setItem(REFRESH_KEY, 'adopted');
                return Promise.reject(refused);
            })
            .mockResolvedValueOnce({ data: { idToken: 'new-id-token', refreshToken: 'rotated' } });

        const response = await onResponseError(build401());

        expect(response.data).toBe('retried');
        expect(refreshToken.mock.calls.map(([token]) => token)).toEqual(['revoked', 'adopted']);
        expect(sessionStorage.getItem(REFRESH_KEY)).toBe('rotated');
        expect(store.dispatch).not.toHaveBeenCalledWith({ type: 'LOGOUT' });
    });

    it('signs out when the stored token is the one that was refused', async () => {
        sessionStorage.setItem(REFRESH_KEY, 'revoked');
        refreshToken.mockRejectedValue(refused);

        await expect(onResponseError(build401())).rejects.toBe(refused);

        expect(refreshToken).toHaveBeenCalledTimes(1);
        expect(store.dispatch).toHaveBeenCalledWith({ type: 'LOGOUT' });
    });

    it('signs out when the newer token is refused too, without a third attempt', async () => {
        sessionStorage.setItem(REFRESH_KEY, 'revoked');
        refreshToken.mockImplementation(() => {
            sessionStorage.setItem(REFRESH_KEY, 'adopted');
            return Promise.reject(refused);
        });

        await expect(onResponseError(build401())).rejects.toBe(refused);

        expect(refreshToken).toHaveBeenCalledTimes(2);
        expect(store.dispatch).toHaveBeenCalledWith({ type: 'LOGOUT' });
    });
});

// #3695: the server checks every socket action against the token the connection was opened with
describe('web interceptors — the live connection after the login token expires', () => {
    const navigate = jest.fn();
    let onResponseError: (error: any) => Promise<any>;
    let refreshToken: jest.SpyInstance;
    let refreshForMessage: () => void;
    let now = Date.now();

    const refuseSocket = async () => {
        (socketIO as any).emit(SOCKET_MIDDLEWARE_ACTION, { type: SocketServerActionTypes.UNAUTHORIZED });
        await flushPromises();
    };

    beforeAll(() => {
        const use = jest.spyOn(axios.interceptors.response, 'use');
        initInterceptors(navigate, 'https://api.example.com');
        onResponseError = use.mock.calls[0][1] as any;
        use.mockRestore();
        [[refreshForMessage]] = (messageHold.setRefreshToken as jest.Mock).mock.calls.slice(-1);
    });

    beforeEach(() => {
        jest.clearAllMocks();
        sessionStorage.clear();
        localStorage.clear();
        sessionStorage.setItem(REFRESH_KEY, 'stored');
        refreshToken = jest.spyOn(UsersService, 'refreshToken').mockResolvedValue(newTokens as any);
        // Past the pause between two refreshes the socket asks for
        now += 60 * 60 * 1000;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        window.history.pushState({}, '', '/groups/1');
    });

    afterEach(() => jest.restoreAllMocks());

    it('reopens the socket once a request has refreshed the token', async () => {
        await onResponseError(build401());

        expect(reconnectSocketWithToken).toHaveBeenCalledTimes(1);
        const [updateUser] = (store.dispatch as jest.Mock).mock.calls[0];
        expect(updateUser.type).toBe(SocketClientActionTypes.UPDATE_USER);
        expect((store.dispatch as jest.Mock).mock.invocationCallOrder[0])
            .toBeLessThan((reconnectSocketWithToken as jest.Mock).mock.invocationCallOrder[0]);
    });

    it('stays signed in when the socket fails to reopen', async () => {
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        (reconnectSocketWithToken as jest.Mock).mockImplementationOnce(() => { throw new Error('socket'); });

        await expect(onResponseError(build401())).resolves.toMatchObject({ data: 'retried' });
        await flushPromises();

        expect(store.dispatch).not.toHaveBeenCalledWith({ type: 'LOGOUT' });
    });

    it('refreshes and reopens when the server refuses the socket and no request is made', async () => {
        await refuseSocket();

        expect(refreshToken).toHaveBeenCalledTimes(1);
        expect(sessionStorage.getItem(REFRESH_KEY)).toBe('rotated');
        expect(reconnectSocketWithToken).toHaveBeenCalledTimes(1);
    });

    it('does not loop when the new token is refused as well', async () => {
        await refuseSocket();
        await refuseSocket();
        expect(refreshToken).toHaveBeenCalledTimes(1);

        now += 61 * 1000;
        await refuseSocket();
        expect(refreshToken).toHaveBeenCalledTimes(2);
    });

    it('leaves the visitor on the page when a refresh only the socket asked for fails', async () => {
        refreshToken.mockRejectedValue(refused);

        await refuseSocket();

        expect(store.dispatch).not.toHaveBeenCalled();
        expect(navigate).not.toHaveBeenCalled();
    });

    describe('when a refresh only the socket asked for fails', () => {
        // Runs the retry that was scheduled, without waiting for it
        const runRetry = async (delay: number) => {
            const scheduled = (setTimeout as any).mock.calls.filter(([, ms]: any[]) => ms === delay);
            expect(scheduled).toHaveLength(1);
            scheduled[0][0]();
            await flushPromises();
        };

        beforeEach(() => {
            const realSetTimeout = setTimeout;
            jest.spyOn(global, 'setTimeout').mockImplementation(((fn: any, ms: number) => (ms >= 5000 ? 0 : realSetTimeout(fn, ms))) as any);
        });

        it('tries again after a passing failure, and reopens the socket', async () => {
            refreshToken.mockRejectedValueOnce({ statusCode: 502 }).mockRejectedValueOnce(new Error('Network Error'));

            await refuseSocket();
            await runRetry(5000);
            await runRetry(30000);

            expect(refreshToken).toHaveBeenCalledTimes(3);
            expect(reconnectSocketWithToken).toHaveBeenCalledTimes(1);
            expect(store.dispatch).not.toHaveBeenCalledWith({ type: 'LOGOUT' });
        });

        it('can be asked again right after the last retry failed (#3698)', async () => {
            refreshToken.mockRejectedValue(new Error('Network Error'));
            await refuseSocket();
            await runRetry(5000);
            await runRetry(30000);
            refreshToken.mockResolvedValue(newTokens);

            refreshForMessage();
            await flushPromises();

            expect(refreshToken).toHaveBeenCalledTimes(4);
            expect(reconnectSocketWithToken).toHaveBeenCalledTimes(1);
        });

        it('drops the retry when the person has logged out', async () => {
            refreshToken.mockRejectedValueOnce({ statusCode: 502 });

            await refuseSocket();
            sessionStorage.clear();
            await runRetry(5000);

            expect(refreshToken).toHaveBeenCalledTimes(1);
        });

        it('drops the retry when a request has refreshed the token since', async () => {
            refreshToken.mockRejectedValueOnce({ statusCode: 502 });

            await refuseSocket();
            (store.getState as jest.Mock).mockReturnValueOnce({ user: { details: { idToken: 'new-id-token' } } });
            await runRetry(5000);

            expect(refreshToken).toHaveBeenCalledTimes(1);
        });

        it('does not try again when the session has ended', async () => {
            refreshToken.mockRejectedValue(refused);

            await refuseSocket();

            expect((setTimeout as any).mock.calls.filter(([, ms]: any[]) => ms >= 5000)).toHaveLength(0);
        });
    });

    it('signs out when that refresh fails while a request waits for it', async () => {
        let refuseRefresh: (err: any) => void = () => undefined;
        refreshToken.mockReturnValue(new Promise((_, reject) => { refuseRefresh = reject; }));

        await refuseSocket();
        const request = onResponseError(build401());
        refuseRefresh(refused);

        await expect(request).rejects.toBe(refused);
        expect(refreshToken).toHaveBeenCalledTimes(1);
        expect(store.dispatch).toHaveBeenCalledWith({ type: 'LOGOUT' });
        expect(navigate).toHaveBeenCalledWith('/login');
    });

    it('refreshes once and reopens the socket for a chat message that waits for a token (#3698)', async () => {
        refreshForMessage();
        refreshForMessage();
        await flushPromises();

        expect(refreshToken).toHaveBeenCalledTimes(1);
        expect(reconnectSocketWithToken).toHaveBeenCalledTimes(1);
    });

    it('signs out when the refresh is refused while a chat message waits for it (#3698)', async () => {
        refreshToken.mockRejectedValue(refused);
        (messageHold.isHolding as jest.Mock).mockReturnValueOnce(true);

        refreshForMessage();
        await flushPromises();

        expect(store.dispatch).toHaveBeenCalledWith({ type: 'LOGOUT' });
        expect(navigate).toHaveBeenCalledWith('/login');
    });

    it('does nothing for a visitor who is signed out', async () => {
        sessionStorage.clear();

        await refuseSocket();

        expect(refreshToken).not.toHaveBeenCalled();
    });

    it('does not bring the session back when the person logs out during the refresh', async () => {
        refreshToken.mockImplementation(() => {
            sessionStorage.clear();
            return Promise.resolve(newTokens);
        });

        await refuseSocket();

        expect(sessionStorage.getItem(REFRESH_KEY)).toBeNull();
        expect(store.dispatch).not.toHaveBeenCalled();
        expect(reconnectSocketWithToken).not.toHaveBeenCalled();
    });
});

// #3703: the outcome of a refresh is about the tokens it was sent with, not the ones stored since
describe('web interceptors — the stored tokens change during a refresh', () => {
    const USER_KEY = 'therrUser';
    const navigate = jest.fn();
    let onResponseError: (error: any) => Promise<any>;
    let refreshToken: jest.SpyInstance;
    let answer: { resolve: (value: any) => void; reject: (err: any) => void };

    const signIn = (id: string, token: string, storages: Storage[] = [sessionStorage]) => storages.forEach((storage) => {
        storage.setItem(USER_KEY, JSON.stringify({ id, idToken: `${token}-id-token` }));
        storage.setItem(REFRESH_KEY, token);
    });
    const readStorage = () => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]);
    const send401 = (userId = 'user-1') => {
        const request = build401();
        (request.config.headers as any)['x-userid'] = userId;
        return onResponseError(request);
    };

    beforeAll(() => {
        const use = jest.spyOn(axios.interceptors.response, 'use');
        initInterceptors(navigate, 'https://api.example.com');
        onResponseError = use.mock.calls[0][1] as any;
        use.mockRestore();
    });

    beforeEach(() => {
        jest.clearAllMocks();
        sessionStorage.clear();
        localStorage.clear();
        signIn('user-1', 'first');
        refreshToken = jest.spyOn(UsersService, 'refreshToken').mockImplementationOnce(() => new Promise((resolve, reject) => {
            answer = { resolve, reject };
        }));
    });

    afterEach(() => refreshToken.mockRestore());

    const outcomes: [string, () => void][] = [
        ['succeeds', () => answer.resolve(newTokens)],
        ['is refused', () => answer.reject(refused)],
        ['fails on the network', () => answer.reject(new Error('Network Error'))],
    ];

    it.each(outcomes)('leaves the next person signed in when the refresh %s', async (_name, finish) => {
        const request = send401();
        signIn('user-2', 'theirs', [sessionStorage, localStorage]);
        const stored = readStorage();
        finish();

        await expect(request).rejects.toBeTruthy();
        expect(readStorage()).toBe(stored);
        expect(refreshToken).toHaveBeenCalledTimes(1);
        expect(store.dispatch).not.toHaveBeenCalled();
        expect(navigate).not.toHaveBeenCalled();
    });

    it.each([outcomes[0], outcomes[2]])('keeps the tokens of a password change when the refresh %s', async (_name, finish) => {
        const request = send401();
        signIn('user-1', 'adopted');
        const stored = readStorage();
        finish();

        await expect(request).rejects.toBeTruthy();
        expect(readStorage()).toBe(stored);
        expect(store.dispatch).not.toHaveBeenCalled();
        expect(navigate).not.toHaveBeenCalled();
    });

    // `adoptSessionTokens` copies the user from sessionStorage, which is empty after a browser restart
    it('retries after a password change in a tab that had only the remembered login (#3388)', async () => {
        sessionStorage.clear();
        signIn('user-1', 'first', [localStorage]);
        const request = send401();
        sessionStorage.setItem(USER_KEY, JSON.stringify({ idToken: 'adopted-id-token' }));
        sessionStorage.setItem(REFRESH_KEY, 'adopted');
        refreshToken.mockResolvedValueOnce(newTokens);
        answer.reject(refused);

        await expect(request).resolves.toMatchObject({ data: 'retried' });
        expect(refreshToken.mock.calls.map(([token]) => token)).toEqual(['first', 'adopted']);
        expect(JSON.parse(sessionStorage.getItem(USER_KEY) as string)).toEqual({ id: 'user-1', idToken: 'new-id-token' });
    });

    it('drops the answer to the second attempt too when the tokens change again (#3388)', async () => {
        const request = send401();
        signIn('user-1', 'adopted');
        refreshToken.mockImplementationOnce(() => {
            signIn('user-2', 'theirs');
            return Promise.resolve(newTokens);
        });
        answer.reject(refused);

        await expect(request).rejects.toBeTruthy();
        expect(refreshToken).toHaveBeenCalledTimes(2);
        expect(sessionStorage.getItem(REFRESH_KEY)).toBe('theirs');
        expect(store.dispatch).not.toHaveBeenCalled();
    });

    it('still finishes when another tab with the same remembered login refreshed first', async () => {
        sessionStorage.clear();
        signIn('user-1', 'first', [localStorage]);
        const request = send401();
        signIn('user-1', 'other-tab', [localStorage]);
        answer.resolve(newTokens);

        await expect(request).resolves.toMatchObject({ data: 'retried' });
        expect(sessionStorage.getItem(REFRESH_KEY)).toBe('rotated');
    });

    it('does not repeat a request of the previous person as the one signed in now (#3704)', async () => {
        signIn('user-2', 'theirs');
        const [late, own] = [send401('user-1'), send401('user-2')];
        answer.resolve(newTokens);

        await expect(late).rejects.toThrow('Another person signed in');
        await expect(own).resolves.toMatchObject({ data: 'retried' });
    });
});

// #3706: localStorage is shared, so a tab with only the remembered login finds the other person's tokens in it
describe('web interceptors — someone else signs in from another tab', () => {
    const navigate = jest.fn();
    let onResponseError: (error: any) => Promise<any>;
    let refreshToken: jest.SpyInstance;

    const sendRefused = () => {
        const request = build401();
        (request.config.headers as any)['x-userid'] = 'user-1';
        return onResponseError(request);
    };
    const signIn = (storage: Storage, id: string, token: string) => {
        storage.setItem('therrUser', JSON.stringify({ id, idToken: `${token}-id-token` }));
        storage.setItem(REFRESH_KEY, token);
    };
    const readRemembered = () => JSON.stringify({ ...localStorage });

    beforeAll(() => {
        const use = jest.spyOn(axios.interceptors.response, 'use');
        initInterceptors(navigate, 'https://api.example.com');
        onResponseError = use.mock.calls[0][1] as any;
        use.mockRestore();
    });

    beforeEach(() => {
        jest.clearAllMocks();
        sessionStorage.clear();
        localStorage.clear();
        (store.getState as jest.Mock).mockReturnValue({ user: { details: { id: 'user-1' }, settings: { rememberMe: true } } });
        refreshToken = jest.spyOn(UsersService, 'refreshToken').mockResolvedValue(newTokens as any);
    });

    afterEach(() => {
        refreshToken.mockRestore();
        (store.getState as jest.Mock).mockReturnValue({ user: { details: {}, settings: {} } });
    });

    const expectOnlyReload = (stored: string) => {
        expect(reloadPage).toHaveBeenCalled();
        expect(refreshToken).not.toHaveBeenCalled();
        expect(store.dispatch).not.toHaveBeenCalled();
        expect(navigate).not.toHaveBeenCalled();
        expect(readRemembered()).toBe(stored);
    };

    it('reloads instead of using their token', async () => {
        signIn(localStorage, 'user-2', 'theirs');
        const stored = readRemembered();

        await expect(sendRefused()).rejects.toBeTruthy();

        expectOnlyReload(stored);
    });

    it('does so too when this tab saved a profile, which stores the user but no refresh token', async () => {
        signIn(localStorage, 'user-2', 'theirs');
        sessionStorage.setItem('therrUser', JSON.stringify({ id: 'user-1' }));
        const stored = readRemembered();

        await expect(sendRefused()).rejects.toBeTruthy();

        expectOnlyReload(stored);
    });

    it('reloads instead of signing them out when a repeated request is refused', async () => {
        signIn(localStorage, 'user-2', 'theirs');
        const stored = readRemembered();
        const request = build401();
        (request.config as any).isRetry = true;

        await expect(onResponseError(request)).rejects.toBeTruthy();

        expectOnlyReload(stored);
    });

    it('drops a refresh they signed in during, and reloads', async () => {
        signIn(localStorage, 'user-1', 'first');
        sessionStorage.setItem('therrUser', JSON.stringify({ id: 'user-1' }));
        let stored = '';
        refreshToken.mockImplementation(() => {
            signIn(localStorage, 'user-2', 'theirs');
            stored = readRemembered();
            return Promise.resolve(newTokens);
        });

        await expect(sendRefused()).rejects.toBeTruthy();

        expect(reloadPage).toHaveBeenCalledTimes(1);
        expect(store.dispatch).not.toHaveBeenCalled();
        expect(readRemembered()).toBe(stored);
    });

    it('goes on as this person, and leaves the other login alone, in a tab with its own login', async () => {
        signIn(sessionStorage, 'user-1', 'mine');
        signIn(localStorage, 'user-2', 'theirs');
        const stored = readRemembered();

        await expect(sendRefused()).resolves.toMatchObject({ data: 'retried' });

        expect(refreshToken.mock.calls[0][0]).toBe('mine');
        expect(reloadPage).not.toHaveBeenCalled();
        expect(sessionStorage.getItem(REFRESH_KEY)).toBe('rotated');
        expect(readRemembered()).toBe(stored);
    });

    it('does not reload during a sign-in in this tab, which reaches storage before the page', async () => {
        signIn(sessionStorage, 'user-2', 'theirs');
        signIn(localStorage, 'user-2', 'theirs');

        await expect(sendRefused()).rejects.toThrow('Another person signed in');

        expect(reloadPage).not.toHaveBeenCalled();
    });

    it('remembers the refreshed login when nobody else changed it', async () => {
        signIn(localStorage, 'user-1', 'first');

        await expect(sendRefused()).resolves.toMatchObject({ data: 'retried' });

        expect(localStorage.getItem(REFRESH_KEY)).toBe('rotated');
        expect(sessionStorage.getItem(REFRESH_KEY)).toBe('rotated');
    });

    it('leaves the tokens of a password change in another tab, answered after this refresh', async () => {
        signIn(sessionStorage, 'user-1', 'first');
        signIn(localStorage, 'user-1', 'first');
        refreshToken.mockImplementation(() => {
            signIn(localStorage, 'user-1', 'adopted');
            return Promise.resolve(newTokens);
        });

        await expect(sendRefused()).resolves.toMatchObject({ data: 'retried' });

        expect(localStorage.getItem(REFRESH_KEY)).toBe('adopted');
        expect(JSON.parse(localStorage.getItem('therrUser') as string).idToken).toBe('adopted-id-token');
    });

    it('recovers with those tokens when its own are refused', async () => {
        signIn(sessionStorage, 'user-1', 'revoked');
        signIn(localStorage, 'user-1', 'adopted');
        refreshToken.mockRejectedValueOnce(refused);

        await expect(sendRefused()).resolves.toMatchObject({ data: 'retried' });

        expect(refreshToken.mock.calls.map(([token]) => token)).toEqual(['revoked', 'adopted']);
        expect(sessionStorage.getItem(REFRESH_KEY)).toBe('rotated');
        expect(localStorage.getItem(REFRESH_KEY)).toBe('rotated');
        expect(store.dispatch).not.toHaveBeenCalledWith({ type: 'LOGOUT' });
    });

    it('never recovers with the tokens of someone else', async () => {
        signIn(sessionStorage, 'user-1', 'revoked');
        signIn(localStorage, 'user-2', 'theirs');
        refreshToken.mockRejectedValue(refused);

        await expect(sendRefused()).rejects.toBeTruthy();

        expect(refreshToken).toHaveBeenCalledTimes(1);
    });
});
