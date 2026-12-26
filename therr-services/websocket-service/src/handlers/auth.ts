import jwt from 'jsonwebtoken';
import moment from 'moment';
import * as socketio from 'socket.io';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { SocketServerActionTypes, SOCKET_MIDDLEWARE_ACTION } from 'therr-js-utilities/constants';
import { IInternalConfig } from 'therr-js-utilities/internal-rest-request';
import redisSessions from '../store/redisSessions';
import tokenRevocation from '../store/tokenRevocation';
import notifyConnections from '../utilities/notify-connections';
import { COMMON_DATE_FORMAT, UserStatus } from '../constants';

export interface ILoginData {
    idToken: string;
    userName: string;
    firstName: string;
    lastName: string;
    status: UserStatus;
    id: string;
}

interface ILoginArgs {
    appName: string;
    socket: socketio.Socket;
    data: ILoginData;
}

interface ILogoutArgs {
    socket: socketio.Socket;
    data?: ILoginData;
}

/**
 * The user a socket session belongs to: the id from the verified token, never from the client's
 * payload. The session is what routes other users' direct messages and presence updates to a
 * socket, so a payload id let any client receive another user's messages.
 *
 * The username falls back to the payload's because a token minted before the user picked one
 * (SSO sign-up, then CreateProfile) carries none. The payload's names are display-only.
 */
export const getSessionUser = (data: Partial<ILoginData> | undefined, decodedAuthenticationToken: any) => ({
    id: decodedAuthenticationToken.id as string,
    userName: (decodedAuthenticationToken.userName || data?.userName) as string,
    firstName: data?.firstName,
    lastName: data?.lastName,
});

const login = (internalConfig: IInternalConfig, {
    appName,
    socket,
    data,
}: ILoginArgs, decodedAuthenticationToken: any) => {
    // TODO: RFRONT-25 - localize dates
    const now = moment(Date.now()).format(COMMON_DATE_FORMAT);
    const user = getSessionUser(data, decodedAuthenticationToken);

    if (socket.handshake && (socket.handshake.headers as any) && (socket.handshake.headers as any).host) {
        redisSessions.createOrUpdate({
            app: appName,
            socketId: socket.id,
            ip: (socket.handshake.headers as any).host.split(':')[0],
            // 30 minutes
            ttl: 1 * 60 * 30,
            data: {
                ...user,
                socketId: socket.id,
                previousSocketId: null,
                idToken: data?.idToken,
                status: UserStatus.ACTIVE,
            },
        }).then((response: any) => {
            notifyConnections(
                internalConfig,
                socket,
                { ...user, status: UserStatus.ACTIVE },
                SocketServerActionTypes.ACTIVE_CONNECTION_LOGGED_IN,
                true,
                decodedAuthenticationToken,
            );

            socket.emit(SOCKET_MIDDLEWARE_ACTION, {
                type: SocketServerActionTypes.SESSION_CREATED,
                data: response,
            });
        }).catch((err: any) => {
            logSpan({
                level: 'error',
                messageOrigin: 'REDIS_SESSION_ERROR',
                messages: err.toString(),
                traceArgs: {
                    appName,
                    ip: (socket?.handshake.headers as any).host.split(':')[0],
                    'socket.id': socket?.id,
                    'user.userName': user.userName,
                },
            });
        });
    }

    logSpan({
        level: 'info',
        messageOrigin: 'SOCKET_IO_LOGS',
        messages: `User, ${user.userName} with socketId ${socket.id}, has logged in.`,
        traceArgs: {
            appName,
            ip: (socket.handshake.headers as any).host.split(':')[0],
            'socket.id': socket.id,
            'user.id': user.id,
        },
    });

    // Emits an event back to the client who logged in
    socket.emit(SOCKET_MIDDLEWARE_ACTION, {
        type: SocketServerActionTypes.USER_LOGIN_SUCCESS,
        data: {
            message: {
                key: Date.now().toString(),
                time: now,
                text: 'You have been logged in successfully.',
            },
            userName: user.userName,
        },
    });
};

/**
 * Whether a LOGOUT belongs to a session that ended before this connection was opened.
 *
 * socket.io-client holds back what it could not send. App versions released before #3687 did not
 * drop it at logout, so a LOGOUT sent on a closed socket goes out on the connection of whoever
 * signs in next on the device. It names someone else, or carries the token of the earlier session,
 * or no token at all (a second logout, when the first had already cleared the stored user).
 *
 * The payload's token is decoded without being verified: it can only make this socket's own logout
 * be ignored. A client that meant it disconnects right after, which marks the user as away.
 */
export const isLogoutFromEarlierSession = (data: Partial<ILoginData> | undefined, decodedAuthenticationToken: any): boolean => {
    if (!decodedAuthenticationToken?.id) {
        return false;
    }

    if (!data?.idToken || (data.id && `${data.id}` !== `${decodedAuthenticationToken.id}`)) {
        return true;
    }

    const loggedOutToken = jwt.decode(data.idToken) as { iat?: number } | null;

    return !!loggedOutToken?.iat && loggedOutToken.iat < decodedAuthenticationToken.iat;
};

/**
 * The person's session when it is on another socket: they signed in on a second device, or in our
 * other app, and that one registered last. `isOnline` is false when that socket has closed, or its
 * token was revoked ("log out of all devices") and the sweep is about to close it.
 *
 * An expired session is on no socket, so another device that is still connected is not found.
 *
 * Never rejects. When Redis or another pod can't answer, the logout is announced, as for a single device.
 */
const findSessionOnAnotherSocket = async (socket: socketio.Socket, userId: string): Promise<{ socketId: string; isOnline: boolean } | null> => {
    try {
        const session = await redisSessions.getUserById(userId);
        if (!session?.socketId || session.socketId === socket.id) {
            return null;
        }

        const [otherSocket] = await socket.nsp.in(session.socketId).fetchSockets();

        return {
            socketId: session.socketId,
            isOnline: !!otherSocket && !(await tokenRevocation.isRevoked(otherSocket.data?.decodedToken)),
        };
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'REDIS_SESSION_ERROR',
            messages: err?.toString(),
            traceArgs: {
                'error.message': err?.message,
                'socket.id': socket.id,
                'user.id': userId,
                source: 'auth.findSessionOnAnotherSocket',
            },
        });

        return null;
    }
};

/**
 * Closes this socket's own session. The user's connections are told only when the token says who
 * the user is; a payload id is never trusted to announce someone else as logged out. They are not
 * told when the user is still online on another device, whose session stays (#3812). A session left on
 * a closed or signed-out device ends here too, unless its `userSockets` entry expired first; then it
 * runs out by itself.
 *
 * The token may be revoked (a per-device logout revokes it over HTTP first) but must be genuine.
 *
 * A logout left over from an earlier session is ignored (see `isLogoutFromEarlierSession`).
 */
const logout = (internalConfig: IInternalConfig, {
    socket,
    data,
}: ILogoutArgs, decodedAuthenticationToken?: any) => {
    if (isLogoutFromEarlierSession(data, decodedAuthenticationToken)) {
        logSpan({
            level: 'info',
            messageOrigin: 'SOCKET_IO_LOGS',
            messages: 'Ignored a logout left over from an earlier session',
            traceArgs: {
                'socket.id': socket.id,
                'user.id': decodedAuthenticationToken.id,
            },
        });
        return;
    }

    // TODO: RFRONT-25 - localize dates
    const now = moment(Date.now()).format(COMMON_DATE_FORMAT);
    const promises: any[] = [];
    const socketIdsToRemove = [socket.id];
    const user = decodedAuthenticationToken?.id ? getSessionUser(data, decodedAuthenticationToken) : undefined;

    if (user) {
        const promise = findSessionOnAnotherSocket(socket, user.id).then((otherSession) => {
            if (otherSession?.isOnline) {
                return undefined;
            }

            if (otherSession) {
                socketIdsToRemove.push(otherSession.socketId);
            }

            return notifyConnections(
                internalConfig,
                socket,
                user,
                SocketServerActionTypes.ACTIVE_CONNECTION_LOGGED_OUT,
                false,
                decodedAuthenticationToken,
            );
        });

        promises.push(promise);
    }

    if (socket.handshake && (socket.handshake.headers as any) && (socket.handshake.headers as any).host) {
        Promise.all(promises).then(() => {
            Promise.all(socketIdsToRemove.map((socketId) => redisSessions.remove(socketId))).catch((err: any) => {
                logSpan({
                    level: 'info',
                    messageOrigin: 'REDIS_SESSION_ERROR',
                    messages: err.toString(),
                    traceArgs: {
                        ip: (socket.handshake.headers as any).host.split(':')[0],
                        'socket.id': socket.id,
                        'user.userId': user?.id,
                    },
                });
            }).finally(() => {
                socket.emit(SOCKET_MIDDLEWARE_ACTION, {
                    type: SocketServerActionTypes.SESSION_CLOSED,
                    data: {},
                });
            });
        });
    }

    // Emits an event back to the client who logged OUT
    socket.emit(SOCKET_MIDDLEWARE_ACTION, {
        type: SocketServerActionTypes.USER_LOGOUT_SUCCESS,
        data: {
            message: {
                key: Date.now().toString(),
                time: now,
                text: 'You have been logged out successfully.',
            },
            userName: user?.userName,
        },
    });

    logSpan({
        level: 'info',
        messageOrigin: 'SOCKET_IO_LOGS',
        messages: `User, ${user?.userName || 'unknown'} with socketId ${socket.id}, has LOGGED OUT.`,
        traceArgs: {
            'socket.ip': (socket.handshake.headers as any).host.split(':')[0],
            'socket.id': socket.id,
            'user.id': user?.id,
        },
    });
};

/**
 * Marks the person as away when their socket closes, and tells their connections.
 *
 * Only for the socket the session is on. After a network change the app is back on a new connection
 * before the server gives up on the old one, and that late disconnect must not mark someone who is
 * online as away (#3690).
 *
 * Never rejects: it runs in a socket listener, where an unhandled rejection would stop the service.
 */
const markAwayOnDisconnect = async (internalConfig: IInternalConfig, socket: socketio.Socket) => {
    try {
        const user = await redisSessions.getUserBySocketId(socket.id);
        if (!user || user.socketId !== socket.id) {
            return;
        }

        // Started together: telling the connections does not depend on the status being stored
        await Promise.all([
            redisSessions.updateStatus(user, UserStatus.AWAY),
            notifyConnections(
                internalConfig,
                socket,
                { ...user, status: UserStatus.AWAY },
                SocketServerActionTypes.ACTIVE_CONNECTION_DISCONNECTED,
                false,
                socket.data?.decodedToken || {},
            ),
        ]);
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'REDIS_SESSION_ERROR',
            messages: err?.toString(),
            traceArgs: {
                'error.message': err?.message,
                'socket.id': socket.id,
                source: 'auth.markAwayOnDisconnect',
            },
        });
    }
};

export {
    login,
    logout,
    markAwayOnDisconnect,
};
