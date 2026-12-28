import jwt from 'jsonwebtoken';
import { SocketServerActionTypes, SOCKET_MIDDLEWARE_ACTION, hasValidStandardClaims } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import tokenRevocation from '../store/tokenRevocation';
import getUserRoomKey from './userRoom';

// Buffer (in seconds) before token expiry to trigger a fresh verify
const TOKEN_EXPIRY_BUFFER_SECONDS = 60;

interface IAuthenticateOptions {
    // Verify the handshake token again rather than trusting the decoded copy cached on the socket
    skipCache?: boolean;
    // Accept a token the gateway has revoked. Only for LOGOUT: a per-device logout revokes the
    // token over HTTP before the app sends LOGOUT on its socket, and the socket still needs to
    // close its own session with it.
    allowRevoked?: boolean;
}

const refuse = (socket, message: string) => {
    socket.emit(SOCKET_MIDDLEWARE_ACTION, {
        type: SocketServerActionTypes.UNAUTHORIZED,
        data: {
            message,
        },
    });
};

const verifyHandshakeToken = (socket): Promise<any> => new Promise((resolve) => {
    jwt.verify(socket.handshake.query.token, (process.env.JWT_SECRET || ''), (err, decoded) => {
        // Reject on signature failure OR on a mismatched iss/aud claim (forged /
        // foreign token). Legacy tokens with no iss/aud claims still pass.
        if (err || !hasValidStandardClaims(decoded)) {
            logSpan({
                level: 'info',
                messageOrigin: 'SOCKET_AUTHENTICATION_ERROR',
                messages: err || 'Invalid token claims',
                traceArgs: {
                    'socket.id': socket.id,
                },
            });
            resolve(false);
            return;
        }

        resolve(decoded);
    });
});

const getCachedToken = (socket) => {
    if (!socket.data?.decodedToken) {
        return undefined;
    }

    const { exp } = socket.data.decodedToken;
    const nowInSeconds = Math.floor(Date.now() / 1000);

    return exp && (exp - nowInSeconds) > TOKEN_EXPIRY_BUFFER_SECONDS
        ? socket.data.decodedToken
        : undefined;
};

/**
 * Disconnects a socket whose token was revoked (logged out, or minted before a password change).
 *
 * UNAUTHORIZED alone is not enough: the app disconnects itself when it receives it, but a client
 * holding a stolen token need not, and an open socket goes on receiving whatever is sent to it.
 */
export const disconnectRevokedSocket = (socket, reason = 'Revoked token') => {
    if (socket.data) {
        socket.data.decodedToken = undefined; // eslint-disable-line no-param-reassign
    }

    logSpan({
        level: 'info',
        messageOrigin: 'SOCKET_AUTHENTICATION_ERROR',
        messages: `${reason}; disconnecting socket`,
        traceArgs: {
            'socket.id': socket.id,
        },
    });
    refuse(socket, 'Session has ended');
    socket.disconnect(true);
};

/**
 * Authenticates a socket action against the token in the socket's handshake.
 *
 * Resolves the decoded token, or `false` when there is no token, it fails verification, or it
 * has been revoked through the api-gateway (#3379). A revoked token also disconnects the socket.
 */
const authenticate = async (socket, { skipCache = false, allowRevoked = false }: IAuthenticateOptions = {}): Promise<any> => {
    if (!socket.handshake || !socket.handshake.query || !socket.handshake.query.token) {
        return false;
    }

    let decoded = skipCache ? undefined : getCachedToken(socket);

    if (!decoded) {
        decoded = await verifyHandshakeToken(socket);

        if (!decoded) {
            if (socket.data) {
                socket.data.decodedToken = undefined; // eslint-disable-line no-param-reassign
            }
            refuse(socket, 'Unable to authenticate websocket request');
            return false;
        }

        // Cache the decoded token on the socket for subsequent actions
        if (socket.data) {
            socket.data.decodedToken = decoded; // eslint-disable-line no-param-reassign
            // Kept when the token expires, so the socket can still be found if the account is deleted (#3684)
            socket.data.verifiedUserId = decoded.id; // eslint-disable-line no-param-reassign
        }

        // Lets a logout find the person's other devices (#3824). A socket that closed during the
        // check has already left its rooms, and would stay in this one for good.
        if (socket.connected && decoded.id) {
            socket.join(getUserRoomKey(decoded.id));
        }
    }

    // Checked on every action, cached token or not: revocation happens after the token was verified.
    if (!allowRevoked && await tokenRevocation.isRevoked(decoded)) {
        disconnectRevokedSocket(socket);
        return false;
    }

    return decoded;
};

export default authenticate;
