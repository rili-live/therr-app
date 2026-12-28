import * as socketio from 'socket.io';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { IInternalConfig } from 'therr-js-utilities/internal-rest-request';
import {
    Notifications, SocketServerActionTypes, SOCKET_MIDDLEWARE_ACTION, UserConnectionTypes,
} from 'therr-js-utilities/constants';
import redisSessions from '../store/redisSessions';
import globalConfig from '../../../../global-config';
import restRequest from '../utilities/restRequest';
import getRecipientSockets, { getBrand } from '../utilities/getRecipientSockets';

interface ICreateUserConnectionData {
    connection: any;
    user: any;
}

interface IUpdateUserConnectionData {
    connection: {
        interactionCount?: number;
        isConnectionBroken?: boolean,
        /** The client already saved this over HTTP. Older clients leave it out and rely on the save here. */
        isSaved?: boolean,
        otherUserId: string,
        requestStatus?: UserConnectionTypes,
    };
    user: any;
}

const createConnection = (internalConfig: IInternalConfig, socket: socketio.Socket, data: ICreateUserConnectionData, decodedAuthenticationToken: any) => {
    logSpan({
        level: 'info',
        messageOrigin: 'SOCKET_IO_LOGS',
        messages: `User, ${data.user?.userName} with socketId ${socket.id}, created a userConnection`,
        traceArgs: {
            'socket.id': socket.id,
        },
    });
    return redisSessions.getUserById(data.connection.acceptingUserId).then((response) => {
        const socketId = response?.socketId;
        if (socketId) {
            const connection = { ...data.connection };
            const notification = data.connection.notification;
            delete connection.notification;
            socket.to(socketId).emit(SOCKET_MIDDLEWARE_ACTION, { // To user who accepted request
                type: SocketServerActionTypes.NOTIFICATION_CREATED,
                data: {
                    ...notification,
                    userConnection: connection,
                },
            });
        }
    });
};

const updateConnection = (internalConfig: IInternalConfig, socket: socketio.Socket, data: IUpdateUserConnectionData, decodedAuthenticationToken: any) => {
    logSpan({
        level: 'info',
        messageOrigin: 'SOCKET_IO_LOGS',
        messages: `User, ${data.user?.userName} with socketId ${socket.id}, updated a userConnection`,
        traceArgs: {
            'socket.id': socket.id,
        },
    });

    const {
        interactionCount, isConnectionBroken, isSaved, otherUserId, requestStatus,
    } = data.connection;

    return restRequest(internalConfig, {
        method: 'put',
        url: `${globalConfig[process.env.NODE_ENV || 'development'].baseUsersServiceRoute}/users/connections`,
        // Without a change in it, this request only returns the connection as it is now
        data: isSaved ? { otherUserId } : {
            interactionCount,
            isConnectionBroken,
            otherUserId,
            requestStatus,
        },
    }, socket, decodedAuthenticationToken).then(({ data: connection }) => {
        // The event may have waited for a reconnect. Tell nobody about an answer that no longer holds.
        const isOutdated = isSaved && (
            !!connection.isConnectionBroken !== !!isConnectionBroken
            || (requestStatus !== undefined && connection.requestStatus !== requestStatus)
        );
        if (isOutdated) {
            return undefined;
        }

        Promise.all([
            redisSessions.getUserById(connection.requestingUserId),
            redisSessions.getUserById(connection.acceptingUserId),
        ]).then(([rUserResponse, aUserResponse]) => {
            const rUserSocketId = rUserResponse?.socketId;
            if (rUserSocketId) {
                if (connection.isConnectionBroken) {
                    // send socket event to remove connection and content from blocked/connection-removed user
                    // TO USER WHO SENT REQUEST...
                    socket.to(rUserSocketId).emit(SOCKET_MIDDLEWARE_ACTION, {
                        type: SocketServerActionTypes.USER_CONNECTION_UPDATED,
                        data: connection,
                    });
                } else if (connection.requestStatus === UserConnectionTypes.COMPLETE) { // Do not send notification when connection denied
                    // TO USER WHO SENT REQUEST...
                    socket.to(rUserSocketId).emit(SOCKET_MIDDLEWARE_ACTION, {
                        type: SocketServerActionTypes.USER_CONNECTION_UPDATED,
                        data: connection,
                    });

                    if (aUserResponse?.user) {
                        const acceptingUser = {
                            ...aUserResponse.user,
                        };
                        delete acceptingUser.idToken; // IMPORTANT - don't sent id token to another user
                        socket.to(rUserSocketId).emit(SOCKET_MIDDLEWARE_ACTION, {
                            type: SocketServerActionTypes.ACTIVE_CONNECTIONS_ADDED,
                            data: acceptingUser,
                        });
                    }

                    // TO USER ACCEPTING REQUEST...
                    socket.emit(SOCKET_MIDDLEWARE_ACTION, {
                        type: SocketServerActionTypes.USER_CONNECTION_UPDATED,
                        data: connection,
                    });

                    if (rUserResponse?.user) {
                        const requestingUser = {
                            ...rUserResponse.user,
                        };
                        delete requestingUser.idToken; // IMPORTANT - don't sent id token to another user
                        socket.emit(SOCKET_MIDDLEWARE_ACTION, {
                            type: SocketServerActionTypes.ACTIVE_CONNECTIONS_ADDED,
                            data: requestingUser,
                        });
                    }
                }
            }
        }).catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'SOCKET_IO_LOGS',
                messages: err.toString(),
                traceArgs: {
                    'error.message': err?.message,
                    source: 'userConnections-redisSessions.getUserById',
                },
            });
        });

        return connection;
    }).then((connection: any) => {
        if (!connection) {
            return undefined;
        }

        // Do not send notification when the connection was denied — or removed. An unconnect
        // PUTs `{ isConnectionBroken: true }` with no `requestStatus`, and Knex omits
        // undefined from the SET clause, so the row comes back still holding its old
        // `requestStatus: 'complete'`. Checking the status alone therefore fired a
        // CONNECTION_REQUEST_ACCEPTED notification at the other party on every unconnect.
        // The socket-emit branch above already reads `isConnectionBroken` first; this one did not.
        if (connection.requestStatus === UserConnectionTypes.COMPLETE && !connection.isConnectionBroken) {
            return restRequest(internalConfig, {
                method: 'post',
                url: `${globalConfig[process.env.NODE_ENV || 'development'].baseUsersServiceRoute}/users/notifications`,
                data: {
                    userId: connection.requestingUserId,
                    type: Notifications.Types.CONNECTION_REQUEST_ACCEPTED,
                    associationId: connection.id,
                    isUnread: true,
                    messageLocaleKey: Notifications.MessageKeys.CONNECTION_REQUEST_ACCEPTED,
                    messageParams: {
                        userId: connection.acceptingUserId,
                        firstName: data.user?.firstName,
                        lastName: data.user?.lastName,
                        // Shown when the person has no first or last name
                        userName: decodedAuthenticationToken?.userName || data.user?.userName,
                    },
                },
            }, socket, decodedAuthenticationToken).then(async ({ data: notification }) => {
                // users-service creates no row when a test account would notify a real user (#3073), and
                // answers with an empty message. Relaying that would show a blank notification.
                if (!notification?.id) {
                    return notification;
                }

                // To the user who sent the request. The row belongs to this brand, so an app of another
                // brand must not show it: it would be gone after a refresh.
                const requesterSockets = await getRecipientSockets(socket, connection.requestingUserId, getBrand(internalConfig));
                requesterSockets.forEach((requesterSocket) => requesterSocket.emit(SOCKET_MIDDLEWARE_ACTION, {
                    type: SocketServerActionTypes.NOTIFICATION_CREATED,
                    data: notification,
                }));

                return notification;
            });
        }

        return Promise.resolve(connection);
    }).catch((err) => {
        logSpan({
            level: 'error',
            messageOrigin: 'SOCKET_IO_LOGS',
            messages: err.toString(),
            traceArgs: {
                'error.message': err?.message,
                source: 'userConnections',
            },
        });
    });
};

const loadActiveConnections = (socket: socketio.Socket, data: any, decodedAuthenticationToken: any) => {
    const users = data.connections
        .map((connection) => {
            const contextUserId = connection.users[0].id === data.userId ? connection.users[1].id : connection.users[0].id;

            return connection.users.find((user) => user.id === contextUserId);
        });

    return redisSessions.getUsersByIds(users).then((cachedActiveUsers) => {
        const activeUsers: any[] = [];
        users.forEach((u) => {
            const mappedMatch = cachedActiveUsers.find((activeUser) => activeUser.id === u.id);
            if (mappedMatch) {
                activeUsers.push({
                    ...u,
                    ...mappedMatch,
                });
            }
        });

        socket.emit(SOCKET_MIDDLEWARE_ACTION, {
            type: SocketServerActionTypes.ACTIVE_CONNECTIONS_LOADED,
            data: {
                activeUsers,
            },
        });
    });
};

export {
    createConnection,
    updateConnection,
    loadActiveConnections,
};
