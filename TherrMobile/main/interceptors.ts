import axios from 'axios';
import { Platform } from 'react-native';
import DeviceInfo from 'react-native-device-info';
import { ErrorCodes, SocketClientActionTypes } from 'therr-js-utilities/constants';
import { UsersService } from 'therr-react/services';
import { isOfflineError } from 'therr-react/utilities/cacheHelpers';
import SecureStorage from './utilities/SecureStorage';
import { CURRENT_BRAND_VARIATION } from './config/brandConfig';
import REQUEST_PLATFORM from './constants/requestPlatform';
import getConfig from './utilities/getConfig';
import UsersActions from './redux/actions/UsersActions';
import { messageHold, reconnectSocketWithToken, socketIO } from './socket-io-middleware';
import { isNonRefreshableAuthUrl } from './utilities/authRequestPaths';
import { clearHabitsWidget } from './utilities/habitsWidget';
import { getAppCheckHeaders, needsAppCheckToken } from './utilities/appCheck';

const MAX_LOGOUT_ATTEMPTS = 3;
const MAX_REFRESH_RETRIES = 2;
const REFRESH_RETRY_DELAY = 3000; // 3 seconds

/**
 * How long a request may take before it fails like a lost connection (#3770). Without it, a request on a dead
 * connection stays open until the system gives up on the socket, and the form that sent it keeps spinning.
 *
 * - Lower limit: slow answers must still arrive. The slowest one the gateway gave the apps in the 30 days to
 *   2026-12-25 took 4.8 seconds; the rest is room for a slow connection.
 * - Upper limit: a token refresh whose answer got lost is sent again with the old token, which the gateway accepts
 *   for 60 seconds (`ROTATED_REFRESH_TOKEN_GRACE_SECONDS`). Every retry must go out before that, or the person is
 *   signed out: `MAX_REFRESH_RETRIES` times this plus `REFRESH_RETRY_DELAY`.
 *
 * A request that has to wait for a token refresh can take longer, because each refresh attempt has this limit too.
 */
export const REQUEST_TIMEOUT_MS = 25000;

let timer: any;
let numLoadings = 0;
let logoutAttemptCount = 0;
let isRefreshing = false;
let isLoggingOut = false;
let refreshRetryCount = 0;
let refreshSubscribers: { resolve: (token: string, userId?: string) => void; reject: (err: any) => void }[] = [];
const _timeout = 350;

// Returns true if the error is a definitive auth failure (expired/invalid tokens, blocked user)
const isAuthFailure = (err: any): boolean => {
    const status = err?.response?.status || err?.statusCode;
    return status === 401 || status === 403;
};

// Transient network/gateway errors that should be swallowed on GETs so cached
// Redux state remains visible. Covers:
//   - Pure client-side network failures (isOfflineError)
//   - Node-level socket errors surfaced via the api-gateway (ECONNRESET, ETIMEDOUT, EPIPE)
//   - Gateway responses (502/503/504) that indicate a transient upstream failure
//   - "socket hang up" message variants returned by follow-redirects / http
const TRANSIENT_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ECONNABORTED', 'ERR_NETWORK']);
const TRANSIENT_STATUSES = new Set([502, 503, 504]);
const isTransientNetworkError = (err: any): boolean => {
    if (!err) return false;
    if (isOfflineError(err)) return true;

    const code = err?.code || err?.response?.data?.code;
    if (code && TRANSIENT_CODES.has(code)) return true;

    const status = Number(err?.response?.status);
    if (TRANSIENT_STATUSES.has(status)) return true;

    const msg = err?.message || err?.response?.data?.message;
    if (typeof msg === 'string' && msg.toLowerCase().includes('socket hang up')) return true;

    return false;
};

/**
 * React Native's `AbortController` gives no reason, so axios can't tell that its own timeout ended the request and
 * passes on the bare "Aborted" error. A request the app cancels itself never looks like this: axios turns it into a
 * `CanceledError`.
 */
const nameTimeoutError = (err: any) => {
    if (err?.name === 'AbortError' && !err.response) {
        err.code = 'ETIMEDOUT';
        err.message = `timeout of ${err.config?.timeout}ms exceeded`;
    }
};

const subscribeToTokenRefresh = (resolve: (token: string, userId?: string) => void, reject: (err: any) => void) => {
    refreshSubscribers.push({ resolve, reject });
};

const onTokenRefreshed = (newToken: string, userId?: string) => {
    refreshSubscribers.forEach((sub) => sub.resolve(newToken, userId));
    refreshSubscribers = [];
};

const onRefreshFailed = (err: any) => {
    refreshSubscribers.forEach((sub) => sub.reject(err));
    refreshSubscribers = [];
};

const handleLogout = (store) => {
    if (logoutAttemptCount < MAX_LOGOUT_ATTEMPTS) {
        // Suppress further refresh-and-retry on subsequent 401s so concurrent
        // in-flight requests don't fan out into the rejection cascade we saw
        // when /auth/logout itself returns 401 with an expired idToken.
        isLoggingOut = true;
        const storedUser = store.getState().user;
        if (storedUser?.details?.id) {
            store.dispatch(UsersActions.updateTour({
                isTouring: false,
                isNavigationTouring: false,
            }, storedUser?.details?.id));
        }
        store.dispatch(UsersActions.logout());
        clearHabitsWidget();
        logoutAttemptCount += 1;
    }
};

/**
 * Takes back tokens that were being written when the session ended. The Keychain gives no promise about
 * the order of overlapping calls, so they may have landed after a logout cleared it.
 */
const removeStoredTokens = async (idToken: string, refreshToken: string) => {
    if (await SecureStorage.getItem('therrRefreshToken') === refreshToken) {
        await SecureStorage.removeItem('therrRefreshToken');
    }
    // A password change replaces the tokens but the person stays signed in: `therrUser` must keep a token,
    // even an old one, or the app opens signed out the next time it starts.
    if (await SecureStorage.getItem('therrRefreshToken')) {
        return;
    }
    const userDetails = JSON.parse(await SecureStorage.getItem('therrUser') || '{}');
    if (userDetails.idToken === idToken) {
        // What a logout leaves behind
        await SecureStorage.setItem('therrUser', JSON.stringify({ id: userDetails.id }));
    }
};

// `hasRetriedWithNewerToken` caps the stored-token re-read below at one extra attempt per refresh.
const attemptRefresh = (store, hasRetriedWithNewerToken = false) => {
    let usedRefreshToken: string | null = null;
    // A logout, a sign-in or a password change ends the session this refresh is for. Its answer must then
    // be dropped: storing it would bring that session back (#3701).
    let sessionVersion = SecureStorage.getRefreshTokenVersion();
    const hasSessionEnded = () => SecureStorage.getRefreshTokenVersion() !== sessionVersion;
    const dropRefresh = () => {
        isRefreshing = false;
        refreshRetryCount = 0;
        onRefreshFailed(new Error('The session ended during the token refresh'));
    };

    SecureStorage.getItem('therrRefreshToken')
        .then((refreshToken) => {
            if (!refreshToken) {
                throw new Error('No refresh token available');
            }
            usedRefreshToken = refreshToken;

            const storedUser = store.getState().user;
            const rememberMe = storedUser?.settings?.rememberMe;

            return UsersService.refreshToken(refreshToken, rememberMe);
        })
        .then(async (response) => {
            const { idToken: newIdToken, refreshToken: newRefreshToken } = response?.data || {};

            // Guard against a malformed / empty refresh response (e.g. an offline
            // fallback object). Without this we'd overwrite the stored refresh
            // token with `undefined`, wiping the only credential that can recover
            // the session — and then log the user out. Treat it as a transient
            // failure so the catch handler can retry instead.
            if (!newIdToken || !newRefreshToken) {
                throw new Error('Refresh response missing tokens');
            }

            const userDetailsStr = await SecureStorage.getItem('therrUser');

            if (hasSessionEnded()) {
                dropRefresh();
                return;
            }

            // Update stored tokens
            const userDetails = JSON.parse(userDetailsStr || '{}');
            userDetails.idToken = newIdToken;
            const writes = [
                SecureStorage.setItem('therrUser', JSON.stringify(userDetails)),
                SecureStorage.setItem('therrRefreshToken', newRefreshToken),
            ];
            sessionVersion = SecureStorage.getRefreshTokenVersion(); // our own write is not the end of the session
            await Promise.all(writes);

            if (hasSessionEnded()) {
                // Released first: a failing Keychain must not leave the requests waiting
                dropRefresh();
                await removeStoredTokens(newIdToken, newRefreshToken).catch(() => {});
                return;
            }

            // Update Redux state so the request interceptor applies the NEW token
            // to the retried (and all subsequent) requests. This MUST use the
            // SocketClientActionTypes.UPDATE_USER action ('CLIENT:UPDATE_USER') —
            // the user reducer only handles that exact type. Dispatching a plain
            // 'UPDATE_USER' string silently no-ops, leaving the stale (expired)
            // token in Redux; the retried request then re-applies that expired
            // token, gets another 401, and the user is logged out. This was the
            // root cause of "logged out after installing a new app version".
            store.dispatch({
                type: SocketClientActionTypes.UPDATE_USER,
                data: {
                    details: { idToken: newIdToken },
                },
            });

            isRefreshing = false;
            refreshRetryCount = 0;
            // The stored user, not the one in Redux: a sign-in reaches storage first
            onTokenRefreshed(newIdToken, userDetails.id);

            // The socket's handshake still carries the expired token; re-open it with the new one.
            // Isolated, and after the queue is released: the HTTP refresh has already succeeded, so a
            // socket failure here must not reach the catch below, which would treat it as a failed
            // refresh and retry with a refresh token that has already been rotated.
            try {
                reconnectSocketWithToken(store.getState().user);
            } catch (socketErr) {
                if (__DEV__) {
                    console.log('[Interceptor] Socket reconnect after token refresh failed', socketErr);
                }
            }
        })
        .catch(async (refreshErr) => {
            if (isAuthFailure(refreshErr) && !hasRetriedWithNewerToken && usedRefreshToken) {
                // A password change revokes this device's tokens too, and hands it new ones that
                // `adoptSessionTokens` stores a moment later. A 401 landing in that window refreshes
                // with the revoked token. If the stored token changed while we were refreshing,
                // try once more with it before treating the failure as a sign-out (#3388).
                const currentRefreshToken = await SecureStorage.getItem('therrRefreshToken').catch(() => null);
                if (currentRefreshToken && currentRefreshToken !== usedRefreshToken) {
                    attemptRefresh(store, true);
                    return;
                }
            }

            if (isAuthFailure(refreshErr) && hasSessionEnded()) {
                // The refusal is about a session that is already over. Logging out now could end the one after it.
                dropRefresh();
                return;
            }

            if (isAuthFailure(refreshErr)) {
                // Definitive auth failure (expired/invalid refresh token, blocked user)
                isRefreshing = false;
                refreshRetryCount = 0;
                onRefreshFailed(refreshErr);
                handleLogout(store);
            } else if (refreshRetryCount < MAX_REFRESH_RETRIES) {
                // Transient failure (network error, 5xx, timeout) — retry after delay
                // Keep isRefreshing = true during the delay so no duplicate refresh fires
                refreshRetryCount += 1;
                if (__DEV__) {
                    console.log(`[Interceptor] Refresh failed (transient), retry ${refreshRetryCount}/${MAX_REFRESH_RETRIES}`);
                }
                setTimeout(() => {
                    attemptRefresh(store, hasRetriedWithNewerToken);
                }, REFRESH_RETRY_DELAY);
            } else {
                // Exhausted retries — reject queued requests but do NOT logout
                // The refresh token is still intact for the next app session
                isRefreshing = false;
                refreshRetryCount = 0;
                onRefreshFailed(refreshErr);
            }
        });
};

// The gateway reads access levels from the idToken, so a phone verified a moment ago does not count
// until the token is replaced: up to 7 days with "remember me". Without this, someone who verifies
// their phone in order to invite a friend is told to verify it again (#3633).
const PHONE_VERIFIED_PATH = '/phone/validate-code';

/** Replaces the session's tokens now. Always resolves: the request that asked for it has already succeeded. */
const refreshSessionTokens = (store) => new Promise<void>((resolve) => {
    subscribeToTokenRefresh(() => resolve(), () => resolve());

    if (!isRefreshing) {
        isRefreshing = true;
        attemptRefresh(store);
    }
});

let sessionStore: any = null;

/** For requests that don't go through axios, such as the uploads of the native location tracker. */
export const refreshSession = (): Promise<void> => (sessionStore
    ? refreshSessionTokens(sessionStore)
    : Promise.resolve());

const initInterceptors = (
    store,
    baseUrl = getConfig().baseApiGatewayRoute,
    timeout = _timeout
) => {
    // Reset module-level state (safe for re-initialization)
    isRefreshing = false;
    isLoggingOut = false;
    refreshRetryCount = 0;
    refreshSubscribers = [];
    logoutAttemptCount = 0;
    sessionStore = store;
    messageHold.setRefreshToken(() => { refreshSessionTokens(store); });

    // Global axios config
    // Use fetch adapter instead of xhr — RN 0.80's XMLHttpRequest polyfill
    // is incompatible with axios 1.x's xhr adapter
    axios.defaults.adapter = 'fetch';
    axios.defaults.baseURL = baseUrl;
    axios.defaults.timeout = REQUEST_TIMEOUT_MS;
    axios.defaults.headers['x-platform'] = REQUEST_PLATFORM;
    // NICHE - Brand variation is now set via config/brandConfig.ts
    axios.defaults.headers['x-brand-variation'] = CURRENT_BRAND_VARIATION;
    // Read by the users-service app version policy (in-app update prompt) and recorded on
    // gateway spans, so we can see which builds are still in use.
    axios.defaults.headers['x-app-version'] = DeviceInfo.getVersion();
    axios.defaults.headers['x-app-os'] = Platform.OS;

    // Global axios interceptor
    axios.interceptors.request.use((config) => {
        const modifiedConfig = config;
        const storedUser = store.getState().user;
        const token = storedUser?.details?.idToken;
        const userId = storedUser?.details?.id;
        const userSettings = storedUser?.settings || {};

        if (token) {
            modifiedConfig.headers.authorization = `Bearer ${token}`;
            modifiedConfig.headers['x-userid'] = userId;
            modifiedConfig.headers['x-localecode'] = userSettings.locale || 'en-us';
        } else {
            delete modifiedConfig.headers.authorization;
            delete axios.defaults.headers.common.authorization;
        }

        numLoadings += 1;

        if (numLoadings < 2) {
            timer = setTimeout(() => {
                // store.dispatch(LoaderActions.showLoader());
            }, timeout);
        }

        return modifiedConfig;
    });
    // Separate, async interceptor so only the handful of requests that send an SMS wait on a token.
    axios.interceptors.request.use(async (config) => {
        if (!needsAppCheckToken(config.url)) {
            return config;
        }

        Object.entries(await getAppCheckHeaders()).forEach(([name, value]) => {
            config.headers[name] = value;
        });

        return config;
    });
    axios.interceptors.response.use(
        (response) => {
            logoutAttemptCount = 0;
            isLoggingOut = false;
            if (numLoadings > 0) {
                if (numLoadings < 2) {
                    clearTimeout(timer);
                    // store.dispatch(LoaderActions.hideLoader());
                }
                numLoadings -= 1;
            }

            // Waited for, because the profile save that follows writes the stored user back whole and
            // would put the old token back over the new one.
            if (response?.config?.url === PHONE_VERIFIED_PATH) {
                return refreshSessionTokens(store).then(() => response);
            }

            return response;
        },
        (error) => {
            nameTimeoutError(error);
            const originalRequest = error.config;
            const isGet = originalRequest?.method?.toLowerCase() === 'get';
            const isTransient = isTransientNetworkError(error);

            // Graceful transient-error handling: swallow transient network/gateway
            // errors on GET requests so cached Redux state remains visible without UI errors.
            // Moved above the generic error log so transient failures don't spam the console.
            if (isTransient && isGet) {
                if (__DEV__) {
                    console.log('[Interceptor] Transient GET error swallowed:', originalRequest?.url, error?.code || error?.message);
                }
                numLoadings = Math.max(0, numLoadings - 1);
                return Promise.resolve({ data: {}, isOfflineFallback: true });
            }

            if (__DEV__ && !isTransient) {
                console.log('[Interceptor Error]', error?.config?.url, error?.response?.status, error?.message);
            }

            if (error.response) {
                const is401 = Number(error.response.status) === 401 || Number(error.response.data?.statusCode) === 401;
                const is403 = Number(error.response.status) === 403 || Number(error.response.data?.statusCode) === 403;
                const url = originalRequest?.url || '';
                // Skip refresh-and-retry on the auth endpoints — sign-in, sign-up, and
                // tear-down — enumerated in `utilities/authRequestPaths`. /auth/logout 401s
                // are expected when the idToken is expired (which is often why we're logging
                // out in the first place) and queueing them onto the refresh subscriber list
                // produces unhandled rejections when the refresh itself fails; the sign-in
                // endpoints need their 401 to reach the form intact so it can say what
                // actually went wrong.
                const isNonRefreshableAuth = isNonRefreshableAuthUrl(url);

                // Once a logout is in flight, stop running the auth-recovery
                // path on every concurrent 401/403 — let those requests fail
                // quietly so they don't fan out into more refresh attempts or
                // duplicate logout dispatches.
                if (isLoggingOut) {
                    if (numLoadings < 2) {
                        clearTimeout(timer);
                    }
                    numLoadings = Math.max(0, numLoadings - 1);
                    return Promise.reject(
                        (error && error.response && error.response.data) || error
                    );
                }

                // Attempt token refresh on 401 (but not for refresh/logout requests or 403s)
                if (is401 && !originalRequest._isRetry && !isNonRefreshableAuth) {
                    originalRequest._isRetry = true;

                    if (!isRefreshing) {
                        isRefreshing = true;
                        attemptRefresh(store);
                    }

                    // Queue the original request to retry after refresh
                    return new Promise((resolve, reject) => {
                        subscribeToTokenRefresh(
                            (newToken: string, userId?: string) => {
                                // The refresh may be a retry that ran after someone else signed in. This
                                // request must not go out in their name (#3704).
                                const senderId = originalRequest.headers['x-userid'];
                                if (senderId && userId && String(senderId) !== String(userId)) {
                                    reject(new Error('Another person signed in during the token refresh'));
                                    return;
                                }
                                originalRequest.headers.authorization = `Bearer ${newToken}`;
                                resolve(axios(originalRequest));
                            },
                            (err) => {
                                reject(err);
                            },
                        );
                    });
                }

                // Only logout for 401 on retried requests (refresh succeeded but new token still rejected)
                // or 403 on auth-specific endpoints (blocked user, invalid token type)
                if (is401 && originalRequest._isRetry) {
                    handleLogout(store);
                } else if (is403 && url.includes('/auth')
                    && error.response.data?.errorCode !== ErrorCodes.ONE_TIME_PASSWORD_EXPIRED) {
                    // An expired one-time password is the sign-in form's to explain; there is no session to end
                    handleLogout(store);
                }
            } else if (error) {
                if (isAuthFailure(error) && !isLoggingOut) {
                    // Only logout for definitive auth failures without a response object
                    socketIO.disconnect();
                    handleLogout(store);
                }
            }

            if (numLoadings === 0) {
                return Promise.reject(
                    (error && error.response && error.response.data) || error
                );
            }

            if (numLoadings < 2) {
                clearTimeout(timer);
                // store.dispatch(LoaderActions.hideLoader());
            }
            numLoadings -= 1;

            return Promise.reject(
                (error && error.response && error.response.data) ||
                    (error && error.response) ||
                    error
            );
        }
    );
};

export default initInterceptors;
