import jwt from 'jsonwebtoken';
import moment from 'moment';
import * as socketio from 'socket.io';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { BrandVariations, SocketServerActionTypes, SOCKET_MIDDLEWARE_ACTION } from 'therr-js-utilities/constants';
import { IInternalConfig } from 'therr-js-utilities/internal-rest-request';
import redisSessions from '../store/redisSessions';
import tokenRevocation from '../store/tokenRevocation';
import notifyConnections from '../utilities/notify-connections';
import { getBrand } from '../utilities/getRecipientSockets';
import getUserRoomKey from '../utilities/userRoom';
import { COMMON_DATE_FORMAT, UserStatus } from '../constants';

const SESSION_APP_NAME = 'therrChat'; // `rsAppName` in index.ts, which can't be imported here without starting the server
const SESSION_TTL_SECONDS = 60 * 30;
const MAX_HANDOVER_ATTEMPTS = 4;

/**
 * Sockets whose logout is under way or done. The client closes the socket right after it sends LOGOUT,
 * and that disconnect must not mark the person as away, or put back the session the logout moved.
 */
const loggedOutSockets = new WeakSet<socketio.Socket>();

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

    loggedOutSockets.delete(socket);

    if (socket.handshake && (socket.handshake.headers as any) && (socket.handshake.headers as any).host) {
        redisSessions.createOrUpdate({
            app: appName,
            socketId: socket.id,
            ip: (socket.handshake.headers as any).host.split(':')[0],
            ttl: SESSION_TTL_SECONDS,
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
 * The person's other open sockets: a second device, or our other app. Those on this socket's app come
 * first, then the newest. Sockets whose token was revoked ("log out of all devices") don't count: the
 * sweep is about to close them. Nor do those signed in with `endedTokenId`, the login a logout ends:
 * another tab, or a connection the network dropped.
 */
const findOtherSockets = async (internalConfig: IInternalConfig, socket: socketio.Socket, userId: string, endedTokenId?: string) => {
    const sockets = (await socket.nsp.in(getUserRoomKey(userId)).fetchSockets())
        .filter(({ id, data }) => id !== socket.id
            && data?.decodedToken
            && !(endedTokenId && data.decodedToken.jti === endedTokenId));

    if (!sockets.length) {
        return [];
    }

    const revoked = await tokenRevocation.findRevoked(sockets.map(({ data }) => data.decodedToken));
    const brand = getBrand(internalConfig);
    const isSameApp = ({ handshake }) => Number((handshake?.query?.brandVariation || BrandVariations.THERR) === brand);

    return sockets
        .filter((_, index) => !revoked[index])
        .sort((a, b) => (isSameApp(b) - isSameApp(a)) || ((b.handshake?.issued || 0) - (a.handshake?.issued || 0)));
};

/**
 * Whether the person is still online on another device when this socket logs out or closes.
 *
 * There is one session per person, on the socket that registered last, and it expires after 30 minutes
 * while a socket stays open. So the devices are looked up by socket, not by session (#3824). If the
 * session is not on one of them, it moves to the first, which then goes on getting live messages.
 *
 * `staleSocketId` is a closed or signed-out device the session was left on, when no other is online.
 *
 * Never rejects. When Redis or another pod can't answer, the person counts as offline, as with one device.
 */
const keepSessionOnOtherDevice = async (
    internalConfig: IInternalConfig,
    socket: socketio.Socket,
    user: ReturnType<typeof getSessionUser>,
    endedTokenId?: string,
): Promise<{ isOnline: boolean; staleSocketId?: string }> => {
    try {
        for (let attempt = 0; attempt < MAX_HANDOVER_ATTEMPTS; attempt += 1) {
            /* eslint-disable no-await-in-loop */
            // Read first: a socket joins the person's room before it gets the session, so one that is not
            // found afterwards is closed. The other way round, a device just signing in would look closed.
            const session = await redisSessions.getUserById(user.id);
            const sessionSocketId = session?.socketId;
            const otherSockets = await findOtherSockets(internalConfig, socket, user.id, endedTokenId);

            if (!otherSockets.length) {
                return {
                    isOnline: false,
                    staleSocketId: sessionSocketId === socket.id ? undefined : sessionSocketId,
                };
            }

            if (otherSockets.some(({ id }) => id === sessionSocketId)) {
                return { isOnline: true };
            }

            // Not when a device registered in the meantime: the session is on that one now
            if ((await redisSessions.getUserById(user.id))?.socketId === sessionSocketId) {
                const [nextSocket] = otherSockets;

                await redisSessions.update({
                    app: SESSION_APP_NAME,
                    socketId: nextSocket.id,
                    ip: `${nextSocket.handshake?.headers?.host || ''}`.split(':')[0],
                    ttl: SESSION_TTL_SECONDS,
                    data: {
                        id: user.id,
                        userName: user.userName,
                        // A LOGOUT names no first or last name
                        firstName: user.firstName ?? session?.user?.firstName,
                        lastName: user.lastName ?? session?.user?.lastName,
                        socketId: nextSocket.id,
                        previousSocketId: sessionSocketId || null,
                        idToken: nextSocket.handshake?.query?.token,
                        status: UserStatus.ACTIVE,
                        // Until that device registers again: nobody has to be looking at it (see `sendDirectMessage`)
                        isHandedOver: true,
                    },
                });
            }
            // Then look again: that device may have closed before it had the session
            /* eslint-enable no-await-in-loop */
        }

        return { isOnline: true };
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'REDIS_SESSION_ERROR',
            messages: err?.toString(),
            traceArgs: {
                'error.message': err?.message,
                'socket.id': socket.id,
                'user.id': user.id,
                source: 'auth.keepSessionOnOtherDevice',
            },
        });

        return { isOnline: false };
    }
};

/**
 * Closes this socket's own session. The user's connections are told only when the token says who
 * the user is; a payload id is never trusted to announce someone else as logged out. They are not
 * told when the user is still online on another device, which keeps the session (#3812). A session left on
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
        // Before the lookup, so that two devices logging out together don't count each other as online
        socket.leave(getUserRoomKey(user.id));
        loggedOutSockets.add(socket);

        const promise = keepSessionOnOtherDevice(
            internalConfig,
            socket,
            user,
            decodedAuthenticationToken.jti,
        ).then(({ isOnline, staleSocketId }) => {
            if (isOnline) {
                return undefined;
            }

            if (staleSocketId) {
                socketIdsToRemove.push(staleSocketId);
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
 * Nor when they are still online on another device: the session moves there instead (#3824). The app's
 * header menu logs out this way too, because it closes the socket without sending LOGOUT.
 *
 * Never rejects: it runs in a socket listener, where an unhandled rejection would stop the service.
 */
const markAwayOnDisconnect = async (internalConfig: IInternalConfig, socket: socketio.Socket) => {
    if (loggedOutSockets.has(socket)) {
        return;
    }

    try {
        // Before anything is awaited, so that two sockets closing together don't count each other as online
        if (socket.data?.verifiedUserId) {
            socket.leave(getUserRoomKey(socket.data.verifiedUserId));
        }

        const sessionUser = await redisSessions.getUserBySocketId(socket.id);
        if (!sessionUser || sessionUser.socketId !== socket.id) {
            return;
        }

        const { isOnline, staleSocketId } = await keepSessionOnOtherDevice(internalConfig, socket, sessionUser);
        if (isOnline) {
            return;
        }

        // Read again: the person may have come back on a new connection while the other pods were asked.
        // The session is on `staleSocketId` when it moved to a device that then closed as well.
        const sessionSocketId = staleSocketId || socket.id;
        const user = await redisSessions.getUserBySocketId(sessionSocketId);
        if (!user || user.socketId !== sessionSocketId) {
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
