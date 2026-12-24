/**
 * @jest-environment jsdom
 */
import axios from 'axios';
import { SOCKET_MIDDLEWARE_ACTION, SocketClientActionTypes, SocketServerActionTypes } from 'therr-js-utilities/constants';
import { UsersService } from 'therr-react/services';
import initInterceptors from '../interceptors';
import { messageHold, reconnectSocketWithToken, socketIO } from '../socket-io-middleware';
import store from '../store';

jest.mock('../store', () => ({
    __esModule: true,
    default: { getState: jest.fn(() => ({ user: { details: {}, settings: {} } })), dispatch: jest.fn() },
}));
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
