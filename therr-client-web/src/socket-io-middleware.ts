// eslint-disable-next-line import/no-unresolved
import io from 'socket.io-client';
import createSocketIoMiddleware from 'redux-socket.io';
import {
    BrandVariations,
    SOCKET_MIDDLEWARE_ACTION,
    SocketClientActionTypes,
    WEB_CLIENT_PREFIX,
} from 'therr-js-utilities/constants';
import holdMessagesForFreshToken from 'therr-react/utilities/holdMessagesForFreshToken';
import * as globalConfig from '../../global-config';

// Environment Variables
const envVars = globalConfig[process.env.NODE_ENV];

// Socket IO Connection
export const socketIO = io(`${envVars.baseSocketUrl}`, {
    autoConnect: false,
    secure: true,
    transports: ['websocket'],
    upgrade: false,
    path: envVars.socket.clientPath,
    // rejectUnauthorized: false,
});

// Keeps chat messages back while the login token has expired. The interceptors tell it how to get a new one.
export const messageHold = holdMessagesForFreshToken(socketIO);

export const updateSocketToken = (user, shouldConnect?: boolean) => {
    if (user?.details?.idToken) {
        socketIO.io.opts.query = {
            userId: user.details.id,
            userName: user.details.userName,
            locale: user.settings.locale,
            token: user.details.idToken,
            platform: 'web',
            brandVariation: BrandVariations.THERR,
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
 * Re-opens the socket with a refreshed login token.
 *
 * The server checks every action against the token the connection was opened with. Once that expires it
 * answers UNAUTHORIZED, the user reducer closes the socket, and socket.io never retries a close made that
 * way: live messages stopped until the page was reloaded (#3695).
 */
export const reconnectSocketWithToken = (user) => {
    if (!user?.details?.idToken) {
        return;
    }

    // Unconditional: does nothing on a closed socket, and cancels a pending automatic reconnect,
    // which would present the expired token again.
    socketIO.disconnect();
    updateSocketToken(user, true);
};

export default createSocketIoMiddleware(socketIO, `${WEB_CLIENT_PREFIX}:`, {
    eventName: SOCKET_MIDDLEWARE_ACTION,
    execute: messageHold.execute,
});
