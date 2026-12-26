import io from 'socket.io-client';
import createSocketIoMiddleware from 'redux-socket.io';
import {
    SOCKET_MIDDLEWARE_ACTION,
    SocketClientActionTypes,
    WEB_CLIENT_PREFIX,
} from 'therr-js-utilities/constants';
import holdMessagesForFreshToken from 'therr-react/utilities/holdMessagesForFreshToken';
import { CURRENT_BRAND_VARIATION } from './config/brandConfig';
import getConfig from './utilities/getConfig';

// TODO: When failing to connect through socket.io, we should have a middle layer to fallback to polling or direct rest requests
// Websocket Service, Socket IO, Redis should not be single points of failure

// Socket IO Connection
// NOTE: For local dev development, must use machine IP rather than localhost
// When device is plugged into computer, device seems to work just fine
export const socketIO = io(`${getConfig().baseSocketUrl}`, {
    autoConnect: false,
    secure: true,
    transports: ['websocket'],
    upgrade: false,
    path: `${getConfig().socket.clientPath}`,
    rejectUnauthorized: false,
    // Identify the brand from the very first handshake. Sign-in (therr-react UsersActions)
    // carries these keys over when it sets the token; without them the websocket service
    // treats every action as Therr. See buildLoginSocketQuery.
    query: {
        brandVariation: CURRENT_BRAND_VARIATION,
        platform: 'mobile',
    },
});

if (__DEV__) {
    socketIO.on('error', (error) => {
        console.log('socket.io error', error);
    });

    socketIO.on('connect_error', (error) => {
        console.log('socket.io connect_error', error);
    });

    // The reconnect events come from the manager, never from the socket itself
    ['reconnect', 'reconnect_attempt', 'reconnect_error', 'reconnect_failed'].forEach((event: any) => {
        socketIO.io.on(event, (detail?: any) => {
            console.log(`socket.io ${event}`, detail);
        });
    });
}

// Keeps chat messages back while the login token has expired. The interceptors tell it how to get a new one.
export const messageHold = holdMessagesForFreshToken(socketIO);

export const updateSocketToken = (user, shouldConnect?: boolean) => {
    if (user && user.details && user.details.idToken) {
        socketIO.io.opts.query = {
            userId: user.details.id,
            userName: user.details.userName,
            locale: user.settings.locale,
            token: user.details.idToken,
            platform: 'mobile',
            brandVariation: CURRENT_BRAND_VARIATION,
        };

        if (shouldConnect) {
            socketIO.connect();
            const emitUpdateSession = () => {
                socketIO.emit(SOCKET_MIDDLEWARE_ACTION, {
                    type: SocketClientActionTypes.UPDATE_SESSION,
                    data: user,
                });
            };
            if (socketIO.connected) {
                emitUpdateSession();
            } else {
                socketIO.once('connect', emitUpdateSession);
            }
        }
    }
};

/**
 * Re-opens the socket with a refreshed id token.
 *
 * The server authenticates every socket action against the token in the handshake, which is
 * fixed for the life of a connection. Refreshing the token for HTTP alone left the socket on
 * the expired one: the server answered UNAUTHORIZED, the user reducer disconnected the socket,
 * and nothing reconnected it, so DMs sent after that went nowhere without an error.
 */
export const reconnectSocketWithToken = (user) => {
    if (!user?.details?.idToken) {
        return;
    }

    // Unconditional: a no-op on a closed socket, and it also cancels any pending
    // auto-reconnect, which would otherwise hand the server the expired token again.
    socketIO.disconnect();
    updateSocketToken(user, true);
};

export default createSocketIoMiddleware(socketIO, `${WEB_CLIENT_PREFIX}:`, {
    eventName: SOCKET_MIDDLEWARE_ACTION,
    execute: messageHold.execute,
});
