import { SOCKET_MIDDLEWARE_ACTION, SocketClientActionTypes } from 'therr-js-utilities/constants';

// Refresh early, so that a clock a little behind the server's doesn't hide the expiry. Tokens live for a day or more.
const EXPIRY_MARGIN_SECONDS = 2 * 60;
// A refresh can fail for good while offline, and a refused socket never reconnects by itself.
const RETRY_INTERVAL_MS = 60 * 1000;

const HELD_ACTION_TYPES: string[] = [
    SocketClientActionTypes.SEND_MESSAGE,
    SocketClientActionTypes.SEND_DIRECT_MESSAGE,
];

/** Unverified, and `{}` for a token we can't read: the server decides about that one. */
const readToken = (token?: string): { id?: string; exp?: number } => {
    try {
        const payload = (token as string).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        return JSON.parse(atob(payload)) || {};
    } catch (err) {
        return {};
    }
};

/**
 * Keeps a chat message back until the socket is open with a valid login token, then sends it (#3698).
 *
 * The server checks every action against the token the connection was opened with. It refuses a message
 * sent on an expired one and drops it, so the message was lost without an error. A held message has never
 * been sent, so it cannot arrive twice. Sending it again after a refusal could not promise that.
 *
 * The expiry is checked when a message is sent, not predicted by a timer: timers stop while a device sleeps.
 * Messages written while disconnected are held too: socket.io would send them on whatever token it reconnects with.
 */
const holdMessagesForFreshToken = (socketIO: any) => {
    let held: any[] = [];
    let senderId: string | undefined;
    let retryTimer: any;
    let refreshToken: (() => void) | undefined;
    let replacedToken: string | undefined;
    // A new token that already looks expired: the device's clock is wrong, and refreshing again won't help.
    let misreadToken: string | undefined;

    const getToken = (): string | undefined => socketIO.io.opts.query?.token;

    const isExpired = () => {
        const token = getToken();
        const { exp } = readToken(token);
        return token !== misreadToken
            && typeof exp === 'number'
            && exp - EXPIRY_MARGIN_SECONDS <= Date.now() / 1000;
    };

    // A socket that was closed for good (`active` is false) was refused: the token may be revoked, not expired.
    const refreshIfNeeded = () => {
        if (isExpired() || !socketIO.active) {
            replacedToken = replacedToken || getToken();
            refreshToken?.();
        }
    };

    const release = () => {
        const messages = held;
        held = [];
        replacedToken = undefined;
        clearInterval(retryTimer);
        socketIO.off('connect', onConnect); // eslint-disable-line @typescript-eslint/no-use-before-define
        return messages;
    };

    const onConnect = () => {
        const token = getToken();
        if (isExpired()) {
            if (!replacedToken || token === replacedToken) {
                // An automatic reconnect while the refresh is still to come, or has failed
                refreshIfNeeded();
                return;
            }
            misreadToken = token;
        }

        const messages = release();
        // Another browser tab may have signed in as someone else, and the refresh then answers with their token
        if (readToken(token).id === senderId) {
            messages.forEach((action) => socketIO.emit(SOCKET_MIDDLEWARE_ACTION, action));
        }
    };

    const shouldHold = (action: any) => HELD_ACTION_TYPES.includes(action.type)
        && !!refreshToken
        // Behind a message that is held already, so that they go out in the order they were written
        && (held.length > 0 || !socketIO.connected || isExpired());

    return {
        /** What to call for a new token. It must reopen the socket with it, and ignore calls while it is working. */
        setRefreshToken: (refresh: () => void) => {
            refreshToken = refresh;
        },
        isHolding: () => held.length > 0,
        /** The `execute` option of redux-socket.io. */
        execute: (action: any, emit: any, next: any) => {
            if (action.type === SocketClientActionTypes.LOGOUT) {
                // Never let them go out from the account that signs in next
                release();
            }

            if (shouldHold(action)) {
                if (!held.length) {
                    senderId = readToken(getToken()).id;
                    socketIO.on('connect', onConnect);
                    retryTimer = setInterval(refreshIfNeeded, RETRY_INTERVAL_MS);
                }
                held.push(action);
                refreshIfNeeded();
            } else {
                emit(SOCKET_MIDDLEWARE_ACTION, action);
            }

            return next(action);
        },
    };
};

export default holdMessagesForFreshToken;
