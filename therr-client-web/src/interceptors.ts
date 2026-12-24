import axios from 'axios';
// import { AlertActions } from './library/alerts';
// import { LoaderActions } from './library/loader';
import {
    BrandVariations,
    SOCKET_MIDDLEWARE_ACTION,
    SocketClientActionTypes,
    SocketServerActionTypes,
} from 'therr-js-utilities/constants';
import { NavigateFunction } from 'react-router-dom';
import { UsersService } from 'therr-react/services';
import { isOfflineError } from 'therr-react/utilities/cacheHelpers';
import store from './store';
import * as globalConfig from '../../global-config';
import UsersActions from './redux/actions/UsersActions';
import { messageHold, reconnectSocketWithToken, socketIO } from './socket-io-middleware';

const MAX_LOGOUT_ATTEMPTS = 3;
// Tokens live for a day or more, so a socket refused again this soon has a problem that new tokens
// don't solve. Without the pause it would refresh and reconnect in a loop.
const MIN_MS_BETWEEN_SOCKET_REFRESHES = 60 * 1000;
// A refused socket stays closed, so nothing else would try again after a failed refresh.
const SOCKET_REFRESH_RETRY_DELAYS_MS = [5 * 1000, 30 * 1000];

let timer: any;
let numLoadings = 0;
let logoutAttemptCount = 0;
let isRefreshing = false;
let lastSocketRefreshAt = 0;
let onSocketAction: ((action: any) => void) | undefined;
let refreshSubscribers: { resolve: (token: string, userId?: string) => void; reject: (err: any) => void }[] = [];
const _timeout = 350; // eslint-disable-line no-underscore-dangle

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

const readRefreshToken = () => sessionStorage.getItem('therrRefreshToken')
    || localStorage.getItem('therrRefreshToken');

const parseStoredUser = (storage: Storage): any => {
    try {
        return JSON.parse(storage.getItem('therrUser') || '{}') || {};
    } catch (parseErr) {
        return {};
    }
};

const readStoredUser = (): any => {
    const tabUser = parseStoredUser(sessionStorage);
    // In a tab that has only the remembered login, a password change leaves sessionStorage with a token and no id
    return tabUser.id ? tabUser : { ...parseStoredUser(localStorage), ...tabUser };
};

const signOut = (navigate: NavigateFunction) => {
    if (logoutAttemptCount < MAX_LOGOUT_ATTEMPTS) {
        store.dispatch(UsersActions.logout());
        logoutAttemptCount += 1;
    }
    if (window.location.pathname !== '/' && window.location.pathname !== '/login') {
        navigate('/login');
    }
};

/**
 * Trades the refresh token for new tokens, then gives them to the waiting requests and the socket.
 *
 * A failure signs the visitor out only when a request is waiting for the tokens, or a chat message when they
 * are refused. Otherwise a refresh the socket asked for has nobody waiting: the page may be public, or the gateway briefly down, and the next
 * request that needs a login finds out for itself.
 */
const refreshSession = (refreshToken: string, navigate: NavigateFunction, retryDelays: number[] = []) => {
    isRefreshing = true;
    const expiredIdToken = store.getState().user?.details?.idToken;
    const rememberMe = store.getState().user?.settings?.rememberMe;
    const ownerId = readStoredUser().id;
    let usedRefreshToken = refreshToken;

    // A logout, a sign-in or a password change since the refresh was sent. Its outcome is then about tokens
    // nobody uses any more, and must not touch the newer ones (#3703).
    const hasSessionEnded = () => {
        const currentRefreshToken = readRefreshToken();
        if (!currentRefreshToken || readStoredUser().id !== ownerId) {
            return true;
        }
        // Changes made in this tab always reach sessionStorage. A tab that has only the remembered copy sees it
        // change whenever another tab refreshes, which doesn't end the session.
        return currentRefreshToken !== usedRefreshToken && currentRefreshToken === sessionStorage.getItem('therrRefreshToken');
    };

    // A password change revokes this tab's tokens too, and hands it new ones that
    // `adoptSessionTokens` stores a moment later. A 401 landing in that window
    // refreshes with the revoked token, so when the refresh is refused and the
    // stored token has changed since, retry once with it before signing out (#3388).
    const refreshWithNewerTokenOnAuthFailure = (refreshErr) => {
        const status = Number(refreshErr?.response?.status || refreshErr?.statusCode);
        const currentRefreshToken = readRefreshToken();
        const isSamePerson = readStoredUser().id === ownerId;
        if ((status === 401 || status === 403) && isSamePerson && currentRefreshToken && currentRefreshToken !== refreshToken) {
            usedRefreshToken = currentRefreshToken;
            return UsersService.refreshToken(currentRefreshToken, rememberMe);
        }
        return Promise.reject(refreshErr);
    };

    UsersService.refreshToken(refreshToken, rememberMe)
        .catch(refreshWithNewerTokenOnAuthFailure)
        .then((response) => {
            const { idToken: newIdToken, refreshToken: newRefreshToken } = response?.data || {};

            // Guard against a malformed / empty refresh response so we never
            // overwrite the stored refresh token with `undefined` and strand
            // the session. Treat it as a refresh failure.
            if (!newIdToken || !newRefreshToken) {
                throw new Error('Refresh response missing tokens');
            }

            if (hasSessionEnded()) {
                throw new Error('The session ended during the token refresh');
            }

            // Update stored tokens
            const userDetails = { ...readStoredUser(), idToken: newIdToken };
            sessionStorage.setItem('therrUser', JSON.stringify(userDetails));
            sessionStorage.setItem('therrRefreshToken', newRefreshToken);
            if (rememberMe) {
                localStorage.setItem('therrUser', JSON.stringify(userDetails));
                localStorage.setItem('therrRefreshToken', newRefreshToken);
            }

            // Update Redux state so the request interceptor applies the NEW
            // token to the retried request. MUST use
            // SocketClientActionTypes.UPDATE_USER ('CLIENT:UPDATE_USER') — the
            // user reducer only handles that exact type. A plain 'UPDATE_USER'
            // string no-ops, leaving the expired token in Redux, which the
            // retry re-applies and triggers a spurious logout.
            store.dispatch({
                type: SocketClientActionTypes.UPDATE_USER,
                data: {
                    details: { idToken: newIdToken },
                },
            });

            isRefreshing = false;
            onTokenRefreshed(newIdToken, userDetails.id);

            // The socket still holds the expired token (#3695). Isolated, because the refresh has already
            // succeeded: an error reaching the catch below would sign the visitor out.
            try {
                reconnectSocketWithToken(store.getState().user);
            } catch (socketErr) {
                console.log('Failed to reconnect the socket after a token refresh', socketErr); // eslint-disable-line no-console
            }
        })
        .catch((refreshErr) => {
            const isRequestWaiting = refreshSubscribers.length > 0;
            isRefreshing = false;
            onRefreshFailed(refreshErr);

            if (hasSessionEnded()) {
                // Signing out now would end the session that came after it
                return;
            }

            if (isRequestWaiting) {
                signOut(navigate);
                return;
            }

            const status = Number(refreshErr?.response?.status || refreshErr?.statusCode);
            const isRefused = status === 401 || status === 403;
            if (isRefused && messageHold.isHolding()) {
                // Someone is writing in a chat whose session is over. Without this, their messages vanish silently.
                signOut(navigate);
            } else if (retryDelays.length && !isRefused) {
                setTimeout(() => {
                    const currentRefreshToken = readRefreshToken();
                    const isStillExpired = store.getState().user?.details?.idToken === expiredIdToken;
                    if (currentRefreshToken && isStillExpired && !isRefreshing) {
                        refreshSession(currentRefreshToken, navigate, retryDelays.slice(1));
                    }
                }, retryDelays[0]);
            } else if (!isRefused) {
                // Out of retries, but the session may be fine: let the socket ask again once it is back
                lastSocketRefreshAt = 0;
            }
        });
};

/**
 * Refreshes the tokens for the socket (#3695, #3698): the server refused it, or a chat message waits for a
 * valid token. Someone with only a chat open may send no request for hours, so waiting for one to find the
 * expired token would leave the chat silent.
 */
const refreshForSocket = (navigate: NavigateFunction) => {
    const refreshToken = readRefreshToken();
    if (isRefreshing || !refreshToken || Date.now() - lastSocketRefreshAt < MIN_MS_BETWEEN_SOCKET_REFRESHES) {
        return;
    }
    lastSocketRefreshAt = Date.now();
    refreshSession(refreshToken, navigate, SOCKET_REFRESH_RETRY_DELAYS_MS);
};

const refreshWhenSocketNeedsToken = (navigate: NavigateFunction) => {
    if (onSocketAction) {
        socketIO.off(SOCKET_MIDDLEWARE_ACTION, onSocketAction);
    }
    onSocketAction = (action) => {
        if (action?.type === SocketServerActionTypes.UNAUTHORIZED) {
            refreshForSocket(navigate);
        }
    };
    socketIO.on(SOCKET_MIDDLEWARE_ACTION, onSocketAction);
    messageHold.setRefreshToken(() => refreshForSocket(navigate));
};

const initInterceptors = (
    navigate: NavigateFunction,
    baseUrl = globalConfig[process.env.NODE_ENV].baseApiGatewayRoute,
    timeout = _timeout,
) => {
    refreshWhenSocketNeedsToken(navigate);

    // Global axios config
    axios.defaults.baseURL = baseUrl;
    axios.defaults.headers['x-platform'] = 'desktop';
    axios.defaults.headers['x-brand-variation'] = BrandVariations.THERR;

    // Global axios interceptor
    axios.interceptors.request.use((config) => {
        const modifiedConfig: any = config;
        const storedUser = store.getState().user;
        const token = storedUser && storedUser.details && storedUser.details.idToken;
        const userId = storedUser && storedUser.details && storedUser.details.id;

        const userLocale = storedUser?.settings?.locale || 'en-us';
        modifiedConfig.headers['x-localecode'] = userLocale;

        if (token) {
            modifiedConfig.headers.authorization = `Bearer ${token}`;
            modifiedConfig.headers['x-userid'] = userId;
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
    axios.interceptors.response.use((response) => {
        logoutAttemptCount = 0;
        if (numLoadings === 0) { return response; }

        if (numLoadings < 2) {
            clearTimeout(timer);
            // store.dispatch(LoaderActions.hideLoader());
        }
        numLoadings -= 1;

        return response;
    }, (error) => {
        const originalRequest = error.config;

        if (error.response) {
            const is401 = Number(error.response.status) === 401 || Number(error.response.data?.statusCode) === 401;

            // Attempt token refresh on 401 (but not for auth endpoints like login, logout, or refresh)
            const isAuthEndpoint = originalRequest.url?.includes('/users-service/auth');
            if (is401 && !originalRequest.isRetry && !isAuthEndpoint) {
                originalRequest.isRetry = true;

                if (!isRefreshing) {
                    const refreshToken = readRefreshToken();

                    if (!refreshToken) {
                        // No refresh token available - reject queued requests and logout.
                        // Return rejection early so the original request isn't queued on a
                        // refresh that will never fire (the subscriber would hang forever).
                        onRefreshFailed(error);
                        signOut(navigate);
                        return Promise.reject(error);
                    }

                    refreshSession(refreshToken, navigate);
                }

                // Queue the original request to retry after refresh
                return new Promise((resolve, reject) => {
                    subscribeToTokenRefresh(
                        (newToken: string, userId?: string) => {
                            // Someone else signed in while it waited: it must not go out in their name (#3704)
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

            // Non-refreshable 401 or already retried (skip for auth endpoints — let the form handle the error)
            if (is401 && !isAuthEndpoint) {
                signOut(navigate);
            }
        } else if (error) {
            // Graceful offline handling: swallow network errors on GET requests
            // so cached Redux state remains visible without UI errors
            const failedRequest = error.config;
            if (isOfflineError(error) && failedRequest?.method?.toLowerCase() === 'get') {
                numLoadings = Math.max(0, numLoadings - 1);
                return Promise.resolve({ data: {}, isOfflineFallback: true });
            }

            if (
                Number(error.statusCode) === 401
                || Number(error.statusCode) === 403
            ) {
                signOut(navigate);
            }
        }

        if (numLoadings === 0) {
            return Promise.reject(
                (error && error.response && error.response.data) || error,
            );
        }

        if (numLoadings < 2) {
            clearTimeout(timer);
            // store.dispatch(LoaderActions.hideLoader());
        }
        numLoadings -= 1;

        return Promise.reject(
            (error && error.response && error.response.data) || error,
        );
    });
};

export default initInterceptors;
