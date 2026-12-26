import axios, { AxiosAdapter, AxiosResponse } from 'axios';

// Mock SecureStorage
jest.mock('../main/utilities/SecureStorage', () => {
    const store: Record<string, jest.Mock> = {
        getRefreshTokenVersion: jest.fn(() => 0),
        getItem: jest.fn(),
        setItem: jest.fn().mockResolvedValue(undefined),
        removeItem: jest.fn().mockResolvedValue(undefined),
        multiRemove: jest.fn().mockResolvedValue(undefined),
        migrateToSecureStorage: jest.fn().mockResolvedValue(undefined),
    };
    return { __esModule: true, default: store };
});

jest.mock('../main/config/brandConfig', () => ({
    CURRENT_BRAND_VARIATION: 'therr',
}));

jest.mock('../main/utilities/getConfig', () => () => ({
    baseApiGatewayRoute: 'http://localhost:7770',
}));

const mockLogoutAction = { type: 'LOGOUT' };
const mockUpdateTourAction = { type: 'UPDATE_TOUR' };
jest.mock('../main/redux/actions/UsersActions', () => ({
    __esModule: true,
    default: {
        logout: () => mockLogoutAction,
        updateTour: () => mockUpdateTourAction,
    },
}));

const mockReconnectSocketWithToken = jest.fn();
const mockSetRefreshToken = jest.fn();
jest.mock('../main/socket-io-middleware', () => ({
    socketIO: { disconnect: jest.fn() },
    reconnectSocketWithToken: (...args: any[]) => mockReconnectSocketWithToken(...args),
    messageHold: { setRefreshToken: (...args: any[]) => mockSetRefreshToken(...args) },
}));

const mockRefreshToken = jest.fn();
jest.mock('therr-react/services', () => ({
    UsersService: {
        refreshToken: (...args: any[]) => mockRefreshToken(...args),
    },
}));

const mockGetAppCheckHeaders = jest.fn((): Promise<Record<string, string>> => Promise.resolve({}));
jest.mock('../main/utilities/appCheck', () => ({
    ...jest.requireActual('../main/utilities/appCheck'),
    getAppCheckHeaders: (...args: any[]) => mockGetAppCheckHeaders(...args),
}));

import { ErrorCodes, SocketClientActionTypes } from 'therr-js-utilities/constants';
import initInterceptors, { refreshSession } from '../main/interceptors';
import SecureStorage from '../main/utilities/SecureStorage';

// Mock adapter so retried requests don't hit the network
const mockAdapter: AxiosAdapter = jest.fn().mockImplementation(() => Promise.resolve({
    data: {},
    status: 200,
    statusText: 'OK',
    headers: {},
    config: {},
} as AxiosResponse));

const flushAsync = async () => {
    // Multiple ticks to flush chained promise callbacks
    // attemptRefresh has a deeper chain (getItem → refreshToken → setItem × 2 → dispatch)
    for (let i = 0; i < 15; i++) {
        await jest.advanceTimersByTimeAsync(0);
    }
};

const mockStoredSession = (refreshToken: string | null) => (SecureStorage.getItem as jest.Mock).mockImplementation(
    (key: string) => Promise.resolve(key === 'therrRefreshToken' ? refreshToken : JSON.stringify({ id: '1' })),
);

describe('interceptors', () => {
    let store: any;
    let responseInterceptorError: (error: any) => any;

    beforeEach(() => {
        jest.clearAllMocks();
        jest.useFakeTimers();

        (SecureStorage.getItem as jest.Mock).mockReset().mockResolvedValue(null);
        (SecureStorage.setItem as jest.Mock).mockReset().mockResolvedValue(undefined);
        (mockAdapter as jest.Mock).mockClear();

        // Flush pending timers from prior test — mocks must be set up first
        // so any leftover retry timers have valid mocks to call
        jest.runAllTimers();

        store = {
            getState: jest.fn(() => ({
                user: {
                    details: { id: 'user-1', idToken: 'valid-token' },
                    settings: { rememberMe: false, locale: 'en-us' },
                },
            })),
            dispatch: jest.fn(),
        };

        // Clear existing interceptors
        (axios.interceptors.request as any).handlers = [];
        (axios.interceptors.response as any).handlers = [];

        // initInterceptors resets module-level state (isRefreshing, refreshRetryCount, etc.)
        const responseUse = jest.spyOn(axios.interceptors.response, 'use');
        initInterceptors(store);
        responseInterceptorError = responseUse.mock.calls[0][1] as any;
        responseUse.mockRestore();

        // Set mock adapter so retried requests don't hit network
        axios.defaults.adapter = mockAdapter;
    });

    afterEach(async () => {
        // Drain the refresh retry chain while timers are still fake. A sync runAllTimers()
        // fires the pending retry, but its promise chain schedules the next retry after
        // useRealTimers() — a real 3s timer that logs once this file is torn down, which
        // makes Jest exit 1 with every test passing.
        await jest.runAllTimersAsync();
        jest.useRealTimers();
        (axios.interceptors.request as any).handlers = [];
        (axios.interceptors.response as any).handlers = [];
    });

    describe('transient vs auth failure classification', () => {
        it('does NOT logout on transient refresh failure (network error)', async () => {
            const error401 = {
                config: { url: '/api/data', _isRetry: false, headers: {} },
                response: { status: 401, data: {} },
                message: 'Network Error',
            };

            (SecureStorage.getItem as jest.Mock).mockResolvedValueOnce('refresh-token');
            mockRefreshToken.mockRejectedValueOnce(new Error('Network Error'));

            // Subscriber promise hangs during transient retry — don't await it
            responseInterceptorError(error401).catch(() => {});
            await flushAsync();

            // attemptRefresh retries after delay — mock the retry to also fail transiently
            // so isRefreshing resets without triggering logout
            (SecureStorage.getItem as jest.Mock).mockResolvedValue('refresh-token');
            mockRefreshToken.mockRejectedValue(new Error('Network Error'));

            // Advance past retry delays to let retries complete
            await jest.advanceTimersByTimeAsync(3000);
            await flushAsync();
            await jest.advanceTimersByTimeAsync(3000);
            await flushAsync();

            expect(store.dispatch).not.toHaveBeenCalledWith(mockLogoutAction);
        });

        it('does NOT logout on 5xx refresh failure', async () => {
            const error401 = {
                config: { url: '/api/data', _isRetry: false, headers: {} },
                response: { status: 401, data: {} },
                message: 'Unauthorized',
            };

            // Mock all retry attempts as 5xx failures
            (SecureStorage.getItem as jest.Mock).mockResolvedValue('refresh-token');
            mockRefreshToken.mockRejectedValue({
                response: { status: 500 },
                message: 'Internal Server Error',
            });

            responseInterceptorError(error401).catch(() => {});
            await flushAsync();

            // Advance past retry delays so retries complete
            await jest.advanceTimersByTimeAsync(3000);
            await flushAsync();
            await jest.advanceTimersByTimeAsync(3000);
            await flushAsync();

            expect(store.dispatch).not.toHaveBeenCalledWith(mockLogoutAction);
        });

        it('DOES logout on 401 refresh failure (expired refresh token)', async () => {
            const error401 = {
                config: { url: '/api/data', _isRetry: false, headers: {} },
                response: { status: 401, data: {} },
                message: 'Unauthorized',
            };

            (SecureStorage.getItem as jest.Mock).mockResolvedValueOnce('refresh-token');
            mockRefreshToken.mockRejectedValueOnce({
                response: { status: 401 },
                statusCode: 401,
            });

            // Attach catch immediately to prevent unhandled rejection, then flush
            const promise = responseInterceptorError(error401).catch(() => {});
            await flushAsync();
            await promise;

            expect(store.dispatch).toHaveBeenCalledWith(mockLogoutAction);
        });

        // #3388: a password change revokes this device's tokens and hands it new ones. A 401 that
        // lands before they are stored refreshes with the revoked token.
        it('retries once with a refresh token stored while the refresh was in flight', async () => {
            const error401 = {
                config: { url: '/api/data', _isRetry: false, headers: {}, adapter: mockAdapter },
                response: { status: 401, data: {} },
                message: 'Unauthorized',
            };

            (SecureStorage.getItem as jest.Mock)
                .mockResolvedValueOnce('revoked-refresh-token') // first refresh
                .mockResolvedValueOnce('adopted-refresh-token') // re-read after the 401
                .mockResolvedValueOnce('adopted-refresh-token') // second refresh
                .mockResolvedValueOnce(JSON.stringify({ id: 'user-1' }));
            mockRefreshToken
                .mockRejectedValueOnce({ response: { status: 401 }, statusCode: 401 })
                .mockResolvedValueOnce({ data: { idToken: 'new-id-token', refreshToken: 'rotated-refresh-token' } });

            const promise = responseInterceptorError(error401).catch(() => {});
            await flushAsync();
            await flushAsync();
            await promise;

            expect(mockRefreshToken).toHaveBeenNthCalledWith(1, 'revoked-refresh-token', false);
            expect(mockRefreshToken).toHaveBeenNthCalledWith(2, 'adopted-refresh-token', false);
            expect(store.dispatch).not.toHaveBeenCalledWith(mockLogoutAction);
            expect(SecureStorage.setItem).toHaveBeenCalledWith('therrRefreshToken', 'rotated-refresh-token');
        });

        it('still logs out when the stored refresh token is the one that was refused', async () => {
            const error401 = {
                config: { url: '/api/data', _isRetry: false, headers: {} },
                response: { status: 401, data: {} },
                message: 'Unauthorized',
            };

            (SecureStorage.getItem as jest.Mock).mockResolvedValue('revoked-refresh-token');
            mockRefreshToken.mockRejectedValueOnce({ response: { status: 401 }, statusCode: 401 });

            const promise = responseInterceptorError(error401).catch(() => {});
            await flushAsync();
            await promise;

            expect(mockRefreshToken).toHaveBeenCalledTimes(1);
            expect(store.dispatch).toHaveBeenCalledWith(mockLogoutAction);
        });

        it('DOES logout on 403 refresh failure (blocked user)', async () => {
            const error401 = {
                config: { url: '/api/data', _isRetry: false, headers: {} },
                response: { status: 401, data: {} },
                message: 'Unauthorized',
            };

            (SecureStorage.getItem as jest.Mock).mockResolvedValueOnce('refresh-token');
            mockRefreshToken.mockRejectedValueOnce({
                response: { status: 403 },
                statusCode: 403,
            });

            // Attach catch immediately to prevent unhandled rejection, then flush
            const promise = responseInterceptorError(error401).catch(() => {});
            await flushAsync();
            await promise;

            expect(store.dispatch).toHaveBeenCalledWith(mockLogoutAction);
        });
    });

    describe('403 handling', () => {
        it('does NOT logout on 403 for non-auth endpoints', async () => {
            const error403 = {
                config: { url: '/api/spaces/123', _isRetry: false, headers: {} },
                response: { status: 403, data: { statusCode: 403 } },
                message: 'Forbidden',
            };

            await responseInterceptorError(error403).catch(() => {});

            expect(store.dispatch).not.toHaveBeenCalledWith(mockLogoutAction);
        });

        it('DOES logout on 403 for auth endpoints', async () => {
            const error403 = {
                config: { url: '/auth/token/refresh', _isRetry: false, headers: {} },
                response: { status: 403, data: { statusCode: 403 } },
                message: 'Forbidden',
            };

            await responseInterceptorError(error403).catch(() => {});

            expect(store.dispatch).toHaveBeenCalledWith(mockLogoutAction);
        });
    });

    it('leaves an expired one-time password to the sign-in form, without a logout (#3629)', async () => {
        const body = { statusCode: 403, errorCode: ErrorCodes.ONE_TIME_PASSWORD_EXPIRED, message: 'expired' };

        await expect(responseInterceptorError({
            config: { url: '/users-service/auth', _isRetry: false, headers: {} },
            response: { status: 403, data: body },
            message: 'Forbidden',
        })).rejects.toEqual(body);

        expect(store.dispatch).not.toHaveBeenCalledWith(mockLogoutAction);
    });

    describe('retry on retried 401', () => {
        it('DOES logout when retried request gets 401', async () => {
            const error401Retry = {
                config: { url: '/api/data', _isRetry: true, headers: {} },
                response: { status: 401, data: {} },
                message: 'Unauthorized',
            };

            await responseInterceptorError(error401Retry).catch(() => {});

            expect(store.dispatch).toHaveBeenCalledWith(mockLogoutAction);
        });
    });

    describe('non-response errors', () => {
        it('does NOT logout on network errors without auth status', async () => {
            const networkError = {
                config: { url: '/api/data', headers: {} },
                message: 'Network Error',
            };

            await responseInterceptorError(networkError).catch(() => {});

            expect(store.dispatch).not.toHaveBeenCalledWith(mockLogoutAction);
        });

        it('DOES logout on non-response error with 401 statusCode', async () => {
            const authError = {
                config: { url: '/api/data', headers: {} },
                statusCode: 401,
                message: 'Unauthorized',
            };

            await responseInterceptorError(authError).catch(() => {});

            expect(store.dispatch).toHaveBeenCalledWith(mockLogoutAction);
        });
    });

    describe('token refresh success', () => {
        it('stores new tokens and updates Redux after refresh', async () => {
            const error401 = {
                config: { url: '/api/data', _isRetry: false, headers: {}, adapter: mockAdapter },
                response: { status: 401, data: {} },
                message: 'Unauthorized',
            };

            mockStoredSession('old-refresh-token');

            (SecureStorage.setItem as jest.Mock).mockResolvedValue(undefined);

            mockRefreshToken.mockResolvedValueOnce({
                data: { idToken: 'new-id-token', refreshToken: 'new-refresh-token' },
            });

            const promise = responseInterceptorError(error401);

            // Flush multiple times to let the attemptRefresh chain and setItem awaits complete
            for (let i = 0; i < 10; i++) {
                await jest.advanceTimersByTimeAsync(0);
            }

            // The retried request via axios() will go through the adapter mock
            await promise.catch(() => {});

            expect(SecureStorage.setItem).toHaveBeenCalledWith(
                'therrUser',
                expect.stringContaining('new-id-token'),
            );
            expect(SecureStorage.setItem).toHaveBeenCalledWith(
                'therrRefreshToken',
                'new-refresh-token',
            );
            // Regression: must dispatch the action type the user reducer actually
            // handles ('CLIENT:UPDATE_USER'). A plain 'UPDATE_USER' no-ops, leaving
            // the expired token in Redux and logging the user out on the retry.
            expect(store.dispatch).toHaveBeenCalledWith({
                type: SocketClientActionTypes.UPDATE_USER,
                data: { details: { idToken: 'new-id-token' } },
            });
            // Regression: the socket authenticates against its handshake token, so it must be
            // re-opened with the refreshed one. Otherwise the server answers UNAUTHORIZED, the
            // socket is disconnected for good, and DMs sent afterwards are silently dropped.
            expect(mockReconnectSocketWithToken).toHaveBeenCalledWith(store.getState().user);
        });

        it('does not re-refresh or logout when the socket reconnect throws after a successful refresh', async () => {
            const error401 = {
                config: { url: '/api/data', _isRetry: false, headers: {}, adapter: mockAdapter },
                response: { status: 401, data: {} },
                message: 'Unauthorized',
            };

            mockStoredSession('old-refresh-token');
            (SecureStorage.setItem as jest.Mock).mockResolvedValue(undefined);
            mockRefreshToken.mockResolvedValueOnce({
                data: { idToken: 'new-id-token', refreshToken: 'new-refresh-token' },
            });
            mockReconnectSocketWithToken.mockImplementationOnce(() => {
                throw new Error('socket exploded');
            });

            const promise = responseInterceptorError(error401);
            await flushAsync();
            await jest.advanceTimersByTimeAsync(3000);
            await flushAsync();
            await promise.catch(() => {});

            // Regression: a socket failure inside the refresh chain fell into the refresh catch, which
            // treated it as a transient refresh failure and refreshed again with a rotated token.
            expect(mockRefreshToken).toHaveBeenCalledTimes(1);
            expect(store.dispatch).not.toHaveBeenCalledWith(mockLogoutAction);
            expect(mockAdapter).toHaveBeenCalled();
        });

        it('does NOT logout or corrupt storage when refresh returns no tokens', async () => {
            const error401 = {
                config: {
                    url: '/api/data', _isRetry: false, headers: {}, adapter: mockAdapter,
                },
                response: { status: 401, data: {} },
                message: 'Unauthorized',
            };

            // Malformed/empty success body (e.g. an offline fallback object)
            (SecureStorage.getItem as jest.Mock).mockResolvedValue('old-refresh-token');
            mockRefreshToken.mockResolvedValue({ data: {} });

            responseInterceptorError(error401).catch(() => {});

            // Let the chain + retries run
            await flushAsync();
            await jest.advanceTimersByTimeAsync(3000);
            await flushAsync();
            await jest.advanceTimersByTimeAsync(3000);
            await flushAsync();

            // The refresh token must NOT be overwritten with undefined
            expect(SecureStorage.setItem).not.toHaveBeenCalledWith('therrRefreshToken', undefined);
            // And we must not log the user out on a malformed (non-auth) response
            expect(store.dispatch).not.toHaveBeenCalledWith(mockLogoutAction);
            expect(mockReconnectSocketWithToken).not.toHaveBeenCalled();
        });
    });

    // #3701: storing the answer would put the old session's tokens back on the phone
    describe('a session that ends during the refresh', () => {
        let stored: Record<string, string>;
        let version: number;
        let answerRefresh: { resolve: (value: any) => void; reject: (err: any) => void };
        let onRejected: jest.Mock;

        const logout = () => {
            version += 1;
            stored = { therrUser: JSON.stringify({ id: 'user-1' }) };
        };
        const newTokens = { data: { idToken: 'new-id-token', refreshToken: 'refresh-2' } };

        beforeEach(async () => {
            version = 0;
            stored = { therrUser: JSON.stringify({ id: 'user-1', idToken: 'expired' }), therrRefreshToken: 'refresh-1' };
            (SecureStorage as any).getRefreshTokenVersion.mockImplementation(() => version);
            (SecureStorage.getItem as jest.Mock).mockImplementation((key: string) => Promise.resolve(stored[key] ?? null));
            (SecureStorage.setItem as jest.Mock).mockImplementation((key: string, value: string) => {
                version += key === 'therrRefreshToken' ? 1 : 0;
                stored[key] = value;
                return Promise.resolve();
            });
            (SecureStorage.removeItem as jest.Mock).mockImplementation((key: string) => {
                version += 1;
                delete stored[key];
                return Promise.resolve();
            });
            mockRefreshToken.mockReset().mockReturnValueOnce(new Promise((resolve, reject) => {
                answerRefresh = { resolve, reject };
            }));
            onRejected = jest.fn();
            responseInterceptorError({
                config: { url: '/api/data', _isRetry: false, headers: {}, adapter: mockAdapter },
                response: { status: 401, data: {} },
                message: 'Unauthorized',
            }).catch(onRejected);
            await flushAsync();
        });

        afterEach(() => {
            (SecureStorage as any).getRefreshTokenVersion.mockImplementation(() => 0);
            (SecureStorage.removeItem as jest.Mock).mockReset().mockResolvedValue(undefined);
        });

        const expectSessionStaysEnded = () => {
            expect(store.dispatch).not.toHaveBeenCalled();
            expect(mockReconnectSocketWithToken).not.toHaveBeenCalled();
            expect(mockAdapter).not.toHaveBeenCalled();
            expect(mockRefreshToken).toHaveBeenCalledTimes(1);
            expect(onRejected).toHaveBeenCalledTimes(1);
        };

        it('drops the new tokens after a logout, and rejects the waiting requests', async () => {
            logout();
            answerRefresh.resolve(newTokens);
            // Past the retry delays too: the answer must not start another refresh
            await jest.runAllTimersAsync();

            expect(stored).toEqual({ therrUser: JSON.stringify({ id: 'user-1' }) });
            expectSessionStaysEnded();
        });

        it('leaves the tokens of the next person who signed in alone, and can refresh them', async () => {
            logout();
            version += 1;
            const nextSession = { therrUser: JSON.stringify({ id: 'user-2', idToken: 'theirs' }), therrRefreshToken: 'their-refresh' };
            stored = { ...nextSession };
            answerRefresh.resolve(newTokens);
            await jest.runAllTimersAsync();

            expect(stored).toEqual(nextSession);
            expectSessionStaysEnded();

            mockRefreshToken.mockResolvedValueOnce({ data: { idToken: 'their-new-token', refreshToken: 'their-refresh-2' } });
            refreshSession();
            await flushAsync();
            expect(stored.therrRefreshToken).toBe('their-refresh-2');
        });

        describe('while the new tokens are being written', () => {
            let pendingWrites: (() => void)[];
            const finishWrites = async () => {
                pendingWrites.forEach((finish) => finish());
                pendingWrites = [];
                await flushAsync();
            };

            beforeEach(async () => {
                pendingWrites = [];
                (SecureStorage.setItem as jest.Mock).mockImplementation((key: string, value: string) => {
                    version += key === 'therrRefreshToken' ? 1 : 0;
                    return new Promise<void>((resolve) => {
                        pendingWrites.push(() => { stored[key] = value; resolve(); });
                    });
                });
                answerRefresh.resolve(newTokens);
                await flushAsync();
                expect(pendingWrites).toHaveLength(2);
            });

            it('takes the tokens back after a logout', async () => {
                logout();
                await finishWrites(); // they land after the logout
                await finishWrites();

                expect(stored).toEqual({ therrUser: JSON.stringify({ id: 'user-1' }) });
                expectSessionStaysEnded();
            });

            it('keeps the person signed in after a password change', async () => {
                SecureStorage.setItem('therrRefreshToken', 'adopted-refresh-token');
                await finishWrites();
                await finishWrites();

                expect(stored.therrRefreshToken).toBe('adopted-refresh-token');
                expect(JSON.parse(stored.therrUser).idToken).toBeTruthy();
                expectSessionStaysEnded();
            });
        });

        it.each([
            ['has cleared the storage', () => logout()],
            ['is still clearing the storage', () => { version += 1; }],
        ])('does not log out a second time when the refresh is refused and the logout %s', async (_name, startLogout) => {
            startLogout();
            answerRefresh.reject({ response: { status: 401 }, statusCode: 401 });
            await jest.runAllTimersAsync();

            expectSessionStaysEnded();
        });
    });

    // #3704: a failed refresh is tried again with whichever refresh token is stored by then
    describe('a request that waits for a second refresh attempt', () => {
        let stored: Record<string, string>;
        let onResolved: jest.Mock;
        let onRejected: jest.Mock;

        const signIn = (id: string, refreshToken: string) => {
            stored = { therrUser: JSON.stringify({ id, idToken: `${refreshToken}-id-token` }), therrRefreshToken: refreshToken };
        };
        const failures: [string, any][] = [
            ['on the network', new Error('Network Error')],
            ['because its token was revoked', { response: { status: 401 }, statusCode: 401 }],
        ];
        const failRefreshThen = async (failure: any, changeSession: () => void) => {
            signIn('user-1', 'refresh-1');
            (SecureStorage.getItem as jest.Mock).mockImplementation((key: string) => Promise.resolve(stored[key] ?? null));
            mockRefreshToken.mockReset()
                .mockImplementationOnce(() => {
                    changeSession();
                    return Promise.reject(failure);
                })
                .mockResolvedValueOnce({ data: { idToken: 'new-id-token', refreshToken: 'rotated' } });
            onResolved = jest.fn();
            onRejected = jest.fn();
            responseInterceptorError({
                config: { url: '/api/data', _isRetry: false, headers: { 'x-userid': 'user-1' }, adapter: mockAdapter },
                response: { status: 401, data: {} },
                message: 'Unauthorized',
            }).then(onResolved, onRejected);
            await jest.runAllTimersAsync();
            expect(mockRefreshToken).toHaveBeenCalledTimes(2);
        };

        it.each(failures)('is not sent once another person has signed in (first attempt failed %s)', async (_name, failure) => {
            await failRefreshThen(failure, () => signIn('user-2', 'their-refresh'));

            expect(mockAdapter).not.toHaveBeenCalled();
            expect(onRejected).toHaveBeenCalledTimes(1);
            expect(store.dispatch).not.toHaveBeenCalledWith(mockLogoutAction);
        });

        it.each(failures)('is sent after a password change (first attempt failed %s)', async (_name, failure) => {
            await failRefreshThen(failure, () => signIn('user-1', 'adopted'));

            expect(mockAdapter).toHaveBeenCalledTimes(1);
            expect(onResolved).toHaveBeenCalledTimes(1);
        });
    });

    describe('retry backoff', () => {
        it('keeps isRefreshing true during retry delay to prevent duplicate refreshes', async () => {
            const error401First = {
                config: { url: '/api/data', _isRetry: false, headers: {} },
                response: { status: 401, data: {} },
                message: 'Unauthorized',
            };

            (SecureStorage.getItem as jest.Mock).mockResolvedValueOnce('refresh-token');
            mockRefreshToken.mockRejectedValueOnce(new Error('Network Error'));

            responseInterceptorError(error401First).catch(() => {});
            await flushAsync();

            // A second 401 during the retry delay (before setTimeout fires) should queue,
            // not start a new refresh — isRefreshing stays true until attemptRefresh retries
            const error401Second = {
                config: { url: '/api/other', _isRetry: false, headers: {} },
                response: { status: 401, data: {} },
                message: 'Unauthorized',
            };

            // Clear call counts but don't advance timers — we're still in the retry delay
            const getItemCallCount = (SecureStorage.getItem as jest.Mock).mock.calls.length;
            responseInterceptorError(error401Second).catch(() => {});
            await flushAsync();

            // getItem should not have been called again — isRefreshing blocks a new refresh
            expect((SecureStorage.getItem as jest.Mock).mock.calls.length).toBe(getItemCallCount);
        });
    });

    describe('verifying a phone number', () => {
        const respondFrom = (url: string) => (mockAdapter as jest.Mock).mockImplementationOnce((config) => Promise.resolve({
            data: {}, status: 201, statusText: 'Created', headers: {}, config: { ...config, url },
        }));

        it('replaces the token before the caller continues, so the gateway sees the verified phone', async () => {
            (SecureStorage.getItem as jest.Mock).mockImplementation((key) => Promise.resolve(
                key === 'therrRefreshToken' ? 'refresh-1' : JSON.stringify({ id: 'user-1', idToken: 'valid-token' }),
            ));
            let finishRefresh: (value: any) => void = () => {};
            mockRefreshToken.mockReturnValueOnce(new Promise((resolve) => { finishRefresh = resolve; }));
            respondFrom('/phone/validate-code');

            const onVerified = jest.fn();
            axios.post('/phone/validate-code', { verificationCode: '123456' }).then(onVerified);
            await flushAsync();

            expect(mockRefreshToken).toHaveBeenCalledWith('refresh-1', false);
            expect(onVerified).not.toHaveBeenCalled();

            finishRefresh({ data: { idToken: 'verified-token', refreshToken: 'refresh-2' } });
            await flushAsync();

            expect(store.dispatch).toHaveBeenCalledWith({
                type: SocketClientActionTypes.UPDATE_USER,
                data: { details: { idToken: 'verified-token' } },
            });
            expect(onVerified).toHaveBeenCalledTimes(1);
        });

        it('still reports the phone as verified when the refresh fails', async () => {
            (SecureStorage.getItem as jest.Mock).mockResolvedValue('refresh-1');
            mockRefreshToken.mockRejectedValue({ message: 'Network Error' });
            respondFrom('/phone/validate-code');

            const onVerified = jest.fn();
            axios.post('/phone/validate-code', {}).then(onVerified);
            await jest.runAllTimersAsync();

            expect(onVerified).toHaveBeenCalledTimes(1);
            expect(store.dispatch).not.toHaveBeenCalledWith(mockLogoutAction);
            mockRefreshToken.mockReset();
        });

        it('does not refresh after other requests', async () => {
            respondFrom('/phone/verify');

            await axios.post('/phone/verify', {});

            expect(mockRefreshToken).not.toHaveBeenCalled();
        });
    });

    it('refreshes for a refused request outside axios, once for concurrent callers', async () => {
        (SecureStorage.getItem as jest.Mock).mockImplementation((key) => Promise.resolve(
            key === 'therrRefreshToken' ? 'refresh-1' : JSON.stringify({ id: 'user-1', idToken: 'expired' }),
        ));
        mockRefreshToken.mockReset().mockResolvedValueOnce({ data: { idToken: 'new-token', refreshToken: 'refresh-2' } });

        const refreshes = Promise.all([refreshSession(), refreshSession()]);
        await flushAsync();
        await refreshes;

        expect(mockRefreshToken).toHaveBeenCalledTimes(1);
        expect(store.dispatch).toHaveBeenCalledWith({
            type: SocketClientActionTypes.UPDATE_USER,
            data: { details: { idToken: 'new-token' } },
        });
    });

    it('refreshes once and reopens the socket for chat messages that wait for a token (#3698)', async () => {
        (SecureStorage.getItem as jest.Mock).mockImplementation((key: string) => Promise.resolve(
            key === 'therrRefreshToken' ? 'refresh-1' : JSON.stringify({ id: 'user-1' })
        ));
        mockRefreshToken.mockReset().mockResolvedValueOnce({ data: { idToken: 'new-token', refreshToken: 'refresh-2' } });
        const [refreshForMessage] = mockSetRefreshToken.mock.calls[0];

        refreshForMessage();
        refreshForMessage();
        await flushAsync();

        expect(mockRefreshToken).toHaveBeenCalledTimes(1);
        expect(mockReconnectSocketWithToken).toHaveBeenCalledTimes(1);
    });

    describe('App Check token', () => {
        const sentHeaders = () => (mockAdapter as jest.Mock).mock.calls[0][0].headers;

        it('attaches a token to the requests that send a verification text', async () => {
            mockGetAppCheckHeaders.mockResolvedValueOnce({ 'x-firebase-appcheck': 'app-check-token' });

            await axios.post('/phone/register/start', {});

            expect(sentHeaders()['x-firebase-appcheck']).toBe('app-check-token');
        });

        it('sends the reason instead when no token is available', async () => {
            mockGetAppCheckHeaders.mockResolvedValueOnce({ 'x-appcheck-error': 'timeout' });

            await axios.post('/phone/auth/start', {});

            expect(sentHeaders()['x-firebase-appcheck']).toBeUndefined();
            expect(sentHeaders()['x-appcheck-error']).toBe('timeout');
        });

        it('never fetches a token for other requests', async () => {
            await axios.get('/users-service/users/me');

            expect(mockGetAppCheckHeaders).not.toHaveBeenCalled();
            expect(sentHeaders()['x-firebase-appcheck']).toBeUndefined();
        });
    });
});
