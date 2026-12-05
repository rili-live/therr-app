import * as socketio from 'socket.io';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { IInternalConfig } from 'therr-js-utilities/internal-rest-request';
import moment from 'moment';
import {
    Notifications,
    SocketServerActionTypes,
    SocketClientActionTypes,
    SOCKET_MIDDLEWARE_ACTION,
} from 'therr-js-utilities/constants';
import restRequest from '../utilities/restRequest';
import redisHelper from '../utilities/redisHelper';
import globalConfig from '../../../../global-config';
import { getRoomKey } from './rooms';
import { COMMON_DATE_FORMAT } from '../constants';

/**
 * The sender's identity comes from the decoded socket token, never from the client's action
 * payload: `data.userId` / `data.userName` are whatever the client chose to send (#3349).
 */
const getSender = (decodedAuthenticationToken: any) => ({
    id: decodedAuthenticationToken?.id as string,
    userName: (decodedAuthenticationToken?.userName || '') as string,
});

const sendDirectMessage = (internalConfig: IInternalConfig, socket: socketio.Socket, data: any, decodedAuthenticationToken: any) => {
    const sender = getSender(decodedAuthenticationToken);
    restRequest(internalConfig, {
        method: 'post',
        url: `${globalConfig[process.env.NODE_ENV || 'development'].baseMessagesServiceRoute}/direct-messages`,
        data: {
            message: data.message,
            toUserId: data.to.id,
            isUnread: !data.to.socketId, // TODO: RSERV-36 - derive from frontend message
        },
    }, socket, decodedAuthenticationToken).then(({ data: message }) => {
        // TODO: RFRONT-25 - localize dates
        const timeFormatted = moment(message.createdAt || Date.now()).format(COMMON_DATE_FORMAT);
        socket.emit('action', {
            type: SocketServerActionTypes.SEND_DIRECT_MESSAGE,
            data: {
                contextUserId: data.to.id,
                message: {
                    id: message.id,
                    fromUserId: sender.id,
                    fromUserName: 'you',
                    fromUserImgSrc: data.userImgSrc,
                    time: timeFormatted,
                    text: data.message,
                },
            },
        });
        if (data.to.socketId) { // Null when user is not logged in
            socket.broadcast.to(data.to.socketId).emit(SOCKET_MIDDLEWARE_ACTION, {
                type: SocketServerActionTypes.SEND_DIRECT_MESSAGE,
                data: {
                    contextUserId: sender.id,
                    message: {
                        id: message.id,
                        fromUserId: sender.id,
                        fromUserName: sender.userName,
                        fromUserImgSrc: data.userImgSrc,
                        time: timeFormatted,
                        text: data.message,
                    },
                },
            });
        } else {
            // Send new direct message notification
            redisHelper.throttleDmNotifications(data.to.id, sender.id)
                .then((shouldCreateNotification) => {
                    if (shouldCreateNotification) { // fire and forget
                        restRequest(internalConfig, {
                            method: 'post',
                            url: `${globalConfig[process.env.NODE_ENV || 'development'].baseUsersServiceRoute}/users/notifications`,
                            data: {
                                userId: data.to.id,
                                type: Notifications.Types.NEW_DM_RECEIVED,
                                associationId: null,
                                isUnread: true,
                                messageLocaleKey: Notifications.MessageKeys.NEW_DM_RECEIVED,
                                messageParams: {
                                    userId: sender.id,
                                    userName: sender.userName,
                                },
                                shouldSendPushNotification: true,
                                fromUserName: sender.userName,
                            },
                        }, socket, decodedAuthenticationToken).catch((err) => {
                            logSpan({
                                level: 'error',
                                messageOrigin: 'SOCKET_IO_LOGS',
                                messages: err.toString(),
                                traceArgs: {
                                    'error.message': err?.message,
                                    source: 'messages.sendUserNotification',
                                },
                            });
                        });
                    }
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'SOCKET_IO_LOGS',
                        messages: err.toString(),
                        traceArgs: {
                            'error.message': err?.message,
                            source: 'messages.throttleDmNotifications',
                        },
                    });
                });
        }
        // logSpan({
        //     level: 'debug',
        //     messageOrigin: 'SOCKET_IO_LOGS',
        //     messages: `${data.userName} said: ${data.message}`,
        //     traceArgs: {
        //         socketId: socket.id,
        //         userName: data.userName,
        //         messageText: data.message,
        //         context: data.to,
        //     },
        // });
    }).catch((err) => {
        // TODO: RSERV-36 - Emit error message
        logSpan({
            level: 'error',
            messageOrigin: 'SOCKET_IO_LOGS',
            messages: err.toString(),
            traceArgs: {
                'error.message': err?.message,
                source: 'messages.sendDirectMessage',
            },
        });
    });
};

const sendForumMessage = (internalConfig: IInternalConfig, socket: socketio.Socket, data: any, decodedAuthenticationToken: any) => {
    const sender = getSender(decodedAuthenticationToken);
    restRequest(internalConfig, {
        method: 'post',
        url: `${globalConfig[process.env.NODE_ENV || 'development'].baseMessagesServiceRoute}/forums-messages`,
        data: {
            forumId: data.roomId,
            message: data.message,
            isUnread: false, // TODO: RSERV-36 - derive from frontend message
        },
    }, socket, decodedAuthenticationToken).then(({ data: message }) => {
        const timeFormatted = moment(message?.createdAt || Date.now()).format(COMMON_DATE_FORMAT); // TODO: RFRONT-25 - localize dates
        socket.emit('action', {
            type: SocketServerActionTypes.SEND_MESSAGE,
            data: {
                roomId: data.roomId,
                message: {
                    key: Date.now().toString(),
                    fromUserName: 'you',
                    fromUserImgSrc: data.userImgSrc,
                    time: timeFormatted,
                    text: data.message,
                },
            },
        });
        socket.broadcast.to(getRoomKey(internalConfig.headers?.['x-brand-variation'] as string | undefined, data.roomId)).emit(SOCKET_MIDDLEWARE_ACTION, {
            type: SocketServerActionTypes.SEND_MESSAGE,
            data: {
                roomId: data.roomId,
                message: {
                    key: Date.now().toString(),
                    fromUserName: sender.userName,
                    fromUserImgSrc: data.userImgSrc,
                    time: timeFormatted,
                    text: data.message,
                },
            },
        });

        // TODO: Send a push notification to each user who is a member of the room (excluding sender)
        // DO NOT create a db notification unless user lacks a sockedId in Redis
        return restRequest(internalConfig, {
            method: 'post',
            url: `${globalConfig[process.env.NODE_ENV || 'development'].baseUsersServiceRoute}/users-groups/notify-members`,
            data: {
                groupId: data.roomId,
                groupName: data.roomName,
                excludedMembers: [sender.id],
            },
        }, socket, decodedAuthenticationToken).catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'SOCKET_IO_LOGS',
                messages: err.toString(),
                traceArgs: {
                    'error.message': err?.message,
                    source: 'messages.sendForumMessage',
                },
            });
        });
    }).catch((err) => {
        // TODO: RSERV-36 - Emit error message
        logSpan({
            level: 'error',
            messageOrigin: 'SOCKET_IO_LOGS',
            messages: err.toString(),
            traceArgs: {
                'error.message': err?.message,
                source: 'messages.sendForumMessage',
            },
        });
    });
};

export {
    sendDirectMessage,
    sendForumMessage,
};
