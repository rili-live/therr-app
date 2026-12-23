/* eslint-disable import/no-import-module-exports */
import tracing from './tracing'; // eslint-disable-line import/order
import express from 'express';
import * as http from 'http';
import moment from 'moment';
import { Server as SocketIOServer, Socket } from 'socket.io';
import {
    SocketServerActionTypes,
    SocketClientActionTypes,
    SOCKET_MIDDLEWARE_ACTION,
    BrandVariations,
} from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { internalRestRequest, IInternalConfig } from 'therr-js-utilities/internal-rest-request';
import * as socketHandlers from './handlers';
import deleteUserData from './handlers/deleteUserData';
import * as globalConfig from '../../../global-config';
import getSocketRoomsList from './utilities/get-socket-rooms-list';
import redisAdapter from './store/redisAdapter';
import redisSessions from './store/redisSessions';
import { connectToRedis } from './store/redisClient';
import authenticate from './utilities/authenticate';
import createActionHandler from './utilities/createActionHandler';
import { startRevokedSocketSweep } from './utilities/revokedSocketSweep';
import notifyConnections from './utilities/notify-connections';
import { UserStatus } from './constants';
import { FORUM_PREFIX } from './handlers/rooms';
import config, { validateEnv } from './config';

validateEnv();
tracing.start();

export const rsAppName = 'therrChat';

let serverObj: http.Server;

const leaveAndNotifyRooms = (socket: Socket) => {
    const activeRooms = [...socket.rooms]
        .filter((room) => room !== socket.id);

    if (activeRooms.length) {
        redisSessions.getUserBySocketId(socket.id).then((user: any) => {
            activeRooms.forEach((room) => {
                if (user?.userName) {
                    // TODO: RFRONT-25 - localize dates
                    const now = moment(Date.now()).format('MMMM D/YY, h:mma');
                    socket.broadcast.to(room).emit(SOCKET_MIDDLEWARE_ACTION, {
                        type: SocketServerActionTypes.LEFT_ROOM,
                        data: {
                            roomId: room.replace(FORUM_PREFIX, ''),
                            message: {
                                key: Date.now().toString(),
                                fromUserName: user.userName,
                                fromUserImgSrc: user.imgSrc,
                                time: now,
                                text: `${user.userName} left the room`,
                                isAnnouncement: true,
                            },
                        },
                    });
                }
            });
        }).catch((err: any) => {
            logSpan({
                level: 'verbose',
                messageOrigin: 'REDIS_SESSION_ERROR',
                messages: err,
                traceArgs: {
                    'socket.id': socket.id,
                    'socket.activeRooms': activeRooms,
                },
            });
        });
    }
};

const startExpressSocketIOServer = () => {
    const app = express();

    // Healthcheck
    app.get('/', (req, res) => { res.status(200).json('OK'); });
    app.get('/healthcheck', (req, res) => { res.status(200).json('OK'); });

    // Called by the users-service account-deletion fan-out. NOT internal-only: unlike the
    // maps/reactions/messages services, this one has its own ingress host
    // (websocket-service.therr.com, catch-all path) so browsers can open sockets against it,
    // which makes every route here internet-facing. The handler therefore verifies the
    // forwarded bearer token and requires it to match `x-userid` rather than trusting the
    // header the way the internal-only services can.
    app.delete('/delete-user-data', deleteUserData);

    const server = http.createServer(app);
    serverObj = server.listen(config.port, () => {
        logSpan({
            level: 'info',
            messageOrigin: 'SOCKET_IO_LOGS',
            messages: `Server (websocket service) running on port, ${config.port}, with process id ${process.pid}`,
            traceArgs: {
                port: config.port,
                'process.id': process.pid,
            },
        });
    });
    // NOTE: engine.io config options https://github.com/socketio/engine.io#methods-1
    const io = new SocketIOServer(server, {
        path: globalConfig[process.env.NODE_ENV || 'development'].socket.clientPath,
        // how many ms before sending a new ping packet
        pingInterval: Number(globalConfig[process.env.NODE_ENV || 'development'].socket.pingInterval),
        // how many ms without a pong packet to consider the connection closed
        pingTimeout: Number(globalConfig[process.env.NODE_ENV || 'development'].socket.pingTimeout),
    });

    io.adapter(redisAdapter);

    // Disconnects sockets whose token was revoked since they last sent an action (#3379)
    startRevokedSocketSweep(io);

    io.of('/').adapter.on('error', (err) => {
        logSpan({
            level: 'error',
            messageOrigin: 'SOCKET_IO_LOGS',
            messages: err.toString(),
            traceArgs: {
                'error.message': err?.message,
                source: 'adapter',
            },
        });
    });

    const fetchAndEmitRoomsList = (emitFn: (roomsList: any) => void) => {
        (io.of('/').adapter as any).allRooms()
            .then((allRooms) => getSocketRoomsList(io, allRooms))
            .then(emitFn)
            .catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'SOCKET_IO_LOGS',
                    messages: err?.toString(),
                    traceArgs: {
                        'error.message': err?.message,
                        source: 'fetchAndEmitRoomsList',
                    },
                });
            });
    };

    io.on('connection', async (socket: Socket) => {
        logSpan({
            level: 'info',
            messageOrigin: 'SOCKET_IO_LOGS',
            messages: 'NEW CONNECTION...',
            traceArgs: {
                'socket.id': socket.id,
            },
        });

        // Event sent from socket.io, redux store middleware
        socket.on(SOCKET_MIDDLEWARE_ACTION, createActionHandler(socket, async (action) => {
            // Skip JWT cache for actions that may carry a refreshed token
            const shouldSkipCache = action.type === SocketClientActionTypes.LOGIN
                || action.type === SocketClientActionTypes.UPDATE_SESSION;
            const decodedAuthenticationToken: any = await authenticate(socket, {
                skipCache: shouldSkipCache,
                // A per-device logout revokes the token over HTTP before the app sends LOGOUT here
                allowRevoked: action.type === SocketClientActionTypes.LOGOUT,
            });
            if (decodedAuthenticationToken) {
                decodedAuthenticationToken.locale = decodedAuthenticationToken.locale || 'en-us';
            }

            const internalRestConfig: IInternalConfig = {
                headers: {
                    'x-platform': socket.handshake.query.platform as string || 'mobile', // TODO: get this from request
                    'x-brand-variation': socket.handshake.query.brandVariation as string || BrandVariations.THERR, // TODO: get this from request
                    'x-localecode': socket.handshake.query.locale as string,
                    'x-userid': socket.handshake.query.userId as string || '',
                    'x-username': socket.handshake.query.userName as string || '',
                },
            };

            switch (action.type) {
                case SocketClientActionTypes.REQUEST_ROOMS_LIST:
                    if (decodedAuthenticationToken) {
                        fetchAndEmitRoomsList((roomsList) => {
                            socket.emit(SOCKET_MIDDLEWARE_ACTION, {
                                type: SocketServerActionTypes.SEND_ROOMS_LIST,
                                data: roomsList,
                            });
                        });
                    }
                    break;
                case SocketClientActionTypes.JOIN_ROOM:
                    if (decodedAuthenticationToken) {
                        socketHandlers.joinRoom(internalRestConfig, socket, action.data, decodedAuthenticationToken);
                        // Notify all users with fresh rooms list
                        fetchAndEmitRoomsList((roomsList) => {
                            socket.broadcast.emit(SOCKET_MIDDLEWARE_ACTION, {
                                type: SocketServerActionTypes.SEND_ROOMS_LIST,
                                data: roomsList,
                            });
                        });
                    }

                    break;
                case SocketClientActionTypes.EXIT_ROOM:
                    if (decodedAuthenticationToken) {
                        socketHandlers.leaveRoom(internalRestConfig, socket, action.data, decodedAuthenticationToken);
                        // Notify all users with fresh rooms list
                        fetchAndEmitRoomsList((roomsList) => {
                            socket.broadcast.emit(SOCKET_MIDDLEWARE_ACTION, {
                                type: SocketServerActionTypes.SEND_ROOMS_LIST,
                                data: roomsList,
                            });
                        });
                    }

                    break;
                case SocketClientActionTypes.LOGIN:
                    // The session is created for the token's user. Without a verified token, any
                    // client could register its socket as any user and be sent their messages.
                    if (decodedAuthenticationToken) {
                        socketHandlers.login(internalRestConfig, {
                            appName: rsAppName,
                            socket,
                            data: action.data,
                        }, decodedAuthenticationToken);
                    }
                    break;
                case SocketClientActionTypes.LOGOUT:
                    // Runs without a valid token too: it only closes this socket's own session, and
                    // tells the user's connections only when the token says who the user is.
                    socketHandlers.logout(internalRestConfig, {
                        socket,
                        data: action.data,
                    }, decodedAuthenticationToken);
                    break;
                case SocketClientActionTypes.UPDATE_SESSION:
                    if (decodedAuthenticationToken) {
                        socketHandlers.updateSession(internalRestConfig, {
                            appName: rsAppName,
                            socket,
                            data: action.data,
                        }, decodedAuthenticationToken);
                    }
                    break;
                case SocketClientActionTypes.SEND_DIRECT_MESSAGE:
                    if (decodedAuthenticationToken) {
                        await socketHandlers.sendDirectMessage(internalRestConfig, socket, action.data, decodedAuthenticationToken);
                    }
                    break;
                case SocketClientActionTypes.RELAY_DIRECT_MESSAGE_REACTION:
                    if (decodedAuthenticationToken) {
                        await socketHandlers.relayDirectMessageReaction(internalRestConfig, socket, action.data, decodedAuthenticationToken);
                    }
                    break;
                case SocketClientActionTypes.SEND_MESSAGE:
                    if (decodedAuthenticationToken) {
                        socketHandlers.sendForumMessage(internalRestConfig, socket, action.data, decodedAuthenticationToken);
                    }
                    break;
                case SocketClientActionTypes.UPDATE_NOTIFICATION:
                    if (decodedAuthenticationToken) {
                        await socketHandlers.updateNotification(internalRestConfig, socket, action.data, decodedAuthenticationToken);
                    }
                    break;
                case SocketClientActionTypes.LOAD_ACTIVE_CONNECTIONS:
                    if (decodedAuthenticationToken) {
                        await socketHandlers.loadActiveConnections(socket, action.data, decodedAuthenticationToken);
                    }
                    break;
                case SocketClientActionTypes.CREATE_USER_CONNECTION:
                    if (decodedAuthenticationToken) {
                        await socketHandlers.createConnection(internalRestConfig, socket, action.data, decodedAuthenticationToken);
                    }
                    break;
                case SocketClientActionTypes.UPDATE_USER_CONNECTION:
                    if (decodedAuthenticationToken) {
                        await socketHandlers.updateConnection(internalRestConfig, socket, action.data, decodedAuthenticationToken);
                    }
                    break;
                case SocketClientActionTypes.CREATE_OR_UPDATE_REACTION:
                    if (decodedAuthenticationToken) {
                        socketHandlers.sendReactionPushNotification(internalRestConfig, socket, action.data, decodedAuthenticationToken);
                    }
                    break;
                default:
                    break;
            }
        }));

        socket.on('disconnecting', async (reason: string) => {
            // TODO: Use constants to mitigate disconnect reasons
            logSpan({
                level: 'info',
                messageOrigin: 'SOCKET_IO_LOGS',
                messages: `DISCONNECTING... ${reason}`,
                traceArgs: {
                    'socket.id': socket.id,
                },
            });
            leaveAndNotifyRooms(socket);

            const internalRestConfig: IInternalConfig = {
                headers: {
                    'x-platform': socket.handshake.query.platform as string || 'mobile', // TODO: get this from request
                    'x-brand-variation': socket.handshake.query.brandVariation as string || BrandVariations.THERR, // TODO: get this from request
                    'x-localecode': socket.handshake.query.locale as string,
                    'x-userid': socket.handshake.query.userId as string || '',
                    'x-username': socket.handshake.query.userName as string || '',
                },
            };

            // TODO: RSERV-34 - Lower expire ttl of associated redis cache (socket, userId)
            // Consider implications for "remember me?" localStorage
            const user = await redisSessions.getUserBySocketId(socket.id);
            if (user) {
                redisSessions.updateStatus(user, UserStatus.AWAY);
                notifyConnections(
                    internalRestConfig,
                    socket,
                    { ...user, status: UserStatus.AWAY },
                    SocketServerActionTypes.ACTIVE_CONNECTION_DISCONNECTED,
                    false,
                    socket.data?.decodedToken || {},
                );
            }
        });
    });
};

connectToRedis({}, startExpressSocketIOServer);

// Hot Module Reloading
type ModuleId = string | number;

interface WebpackHotModule {
    hot?: {
        data: any;
        accept(
            dependencies: string[],
            callback?: (updatedDependencies: ModuleId[]) => void,
        ): void;
        accept(dependency: string, callback?: () => void): void;
        accept(errHandler?: (err: Error) => void): void;
        dispose(callback: (data: any) => void): void;
    };
}

declare const module: WebpackHotModule;

if (config.nodeEnv === 'development' && module.hot) {
    module.hot.accept();
    module.hot.dispose(() => serverObj.close());
}

process.on('uncaughtExceptionMonitor', (err, origin) => {
    logSpan({
        level: 'error',
        messageOrigin: 'API_SERVER',
        messages: ['Uncaught Exception'],
        traceArgs: {
            port: config.port,
            'process.id': process.pid,
            'error.isUncaughtException': true,
            'error.message': err?.message,
            'error.origin': origin,
            source: origin,
        },
    });
});

process.on('uncaughtException', (err, origin) => {
    logSpan({
        level: 'error',
        messageOrigin: 'API_SERVER',
        messages: ['Uncaught Exception - Shutting down'],
        traceArgs: {
            'error.message': err?.message,
            'process.origin': origin,
        },
    });
    setTimeout(() => process.exit(1), 1000);
});
