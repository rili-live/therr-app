import * as socketio from 'socket.io';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { IInternalConfig } from 'therr-js-utilities/internal-rest-request';
import moment from 'moment';
import {
    BrandVariations,
    Notifications,
    SocketServerActionTypes,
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

const getBrand = (internalConfig: IInternalConfig) => (internalConfig.headers?.['x-brand-variation'] as string | undefined) || BrandVariations.THERR;

/**
 * The recipient's open sockets on this brand, looked up on the server.
 *
 * A socket id in the client's payload is only a hint: it is whatever the sender's app last saw, so
 * it is missing or out of date more often than not, and it could name anyone's socket. The hint is
 * used only when the session lookup finds nothing (a session expires after 30 minutes, an open
 * socket does not), and only if that socket authenticated as the recipient.
 *
 * Never rejects. A failed lookup reads as offline, so the message is still stored and notified.
 */
const getRecipientSockets = async (socket: socketio.Socket, recipientId: string, brand: string, socketIdHint?: any) => {
    const fetchBrandSockets = async (socketId: string) => (await socket.nsp.in(socketId).fetchSockets())
        .filter((recipientSocket) => ((recipientSocket.handshake?.query?.brandVariation as string) || BrandVariations.THERR) === brand);

    try {
        const session = await redisHelper.getUserById(recipientId);
        const sessionSockets = session?.socketId ? await fetchBrandSockets(session.socketId) : [];
        if (sessionSockets.length || !socketIdHint || typeof socketIdHint !== 'string') {
            return sessionSockets;
        }

        return (await fetchBrandSockets(socketIdHint))
            .filter((recipientSocket) => recipientSocket.data?.decodedToken?.id === recipientId);
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'SOCKET_IO_LOGS',
            messages: err?.toString(),
            traceArgs: {
                'error.message': err?.message,
                source: 'messages.getRecipientSockets',
            },
        });
        return [];
    }
};

const sendDirectMessage = async (internalConfig: IInternalConfig, socket: socketio.Socket, data: any, decodedAuthenticationToken: any) => {
    const sender = getSender(decodedAuthenticationToken);
    const recipientSockets = await getRecipientSockets(socket, data.to.id, getBrand(internalConfig), data.to.socketId);
    // An open socket is not proof that anyone is looking: a backgrounded app keeps its socket for a
    // while. So the notification is skipped only when the sender's app also showed the recipient online.
    const isRecipientActive = recipientSockets.length > 0 && !!data.to.socketId;

    return restRequest(internalConfig, {
        method: 'post',
        url: `${globalConfig[process.env.NODE_ENV || 'development'].baseMessagesServiceRoute}/direct-messages`,
        // No `fromUserId`: messages-service takes the sender from `x-userid`, which restRequest sets
        // from the decoded token (#3349, #3363).
        data: {
            message: data.message,
            toUserId: data.to.id,
            isUnread: !isRecipientActive,
        },
    }, socket, decodedAuthenticationToken).then(({ data: message }) => {
        // TODO: RFRONT-25 - localize dates
        const timeFormatted = moment(message.createdAt || Date.now()).format(COMMON_DATE_FORMAT);
        // `time` is in the server's time zone and kept for released apps; current clients format `createdAt` (#3411)
        const createdAt = new Date(message.createdAt || Date.now()).toISOString();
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
                    createdAt,
                    text: data.message,
                },
            },
        });
        recipientSockets.forEach((recipientSocket) => recipientSocket.emit(SOCKET_MIDDLEWARE_ACTION, {
            type: SocketServerActionTypes.SEND_DIRECT_MESSAGE,
            data: {
                contextUserId: sender.id,
                message: {
                    id: message.id,
                    fromUserId: sender.id,
                    fromUserName: sender.userName,
                    fromUserImgSrc: data.userImgSrc,
                    time: timeFormatted,
                    createdAt,
                    text: data.message,
                },
            },
        }));
        if (!isRecipientActive) {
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

/** Settles once the message is stored and relayed. The notifications to the group's members are not waited for. */
const sendForumMessage = (internalConfig: IInternalConfig, socket: socketio.Socket, data: any, decodedAuthenticationToken: any) => {
    const sender = getSender(decodedAuthenticationToken);
    return restRequest(internalConfig, {
        method: 'post',
        url: `${globalConfig[process.env.NODE_ENV || 'development'].baseMessagesServiceRoute}/forums-messages`,
        // No `fromUserId`: messages-service takes the sender from `x-userid` (#3349, #3363).
        data: {
            forumId: data.roomId,
            message: data.message,
        },
    }, socket, decodedAuthenticationToken).then(({ data: message }) => {
        const timeFormatted = moment(message?.createdAt || Date.now()).format(COMMON_DATE_FORMAT); // TODO: RFRONT-25 - localize dates
        const createdAt = new Date(message?.createdAt || Date.now()).toISOString(); // formatted on the device (#3411)
        // The stored id, as in messages loaded over REST, so a client can tell when a page repeats this one
        const messageKey = `${message?.id || Date.now()}`;
        socket.emit('action', {
            type: SocketServerActionTypes.SEND_MESSAGE,
            data: {
                roomId: data.roomId,
                message: {
                    id: message?.id,
                    key: messageKey,
                    fromUserName: 'you',
                    fromUserImgSrc: data.userImgSrc,
                    time: timeFormatted,
                    createdAt,
                    text: data.message,
                },
            },
        });
        socket.broadcast.to(getRoomKey(internalConfig.headers?.['x-brand-variation'] as string | undefined, data.roomId)).emit(SOCKET_MIDDLEWARE_ACTION, {
            type: SocketServerActionTypes.SEND_MESSAGE,
            data: {
                roomId: data.roomId,
                message: {
                    id: message?.id,
                    key: messageKey,
                    fromUserName: sender.userName,
                    fromUserImgSrc: data.userImgSrc,
                    time: timeFormatted,
                    createdAt,
                    text: data.message,
                },
            },
        });

        // users-service pushes to each member of the group, except the sender
        restRequest(internalConfig, {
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
            // A 403 is a non-member posting into a group (#3356): expected and refused, not a fault.
            level: err?.response?.status === 403 ? 'info' : 'error',
            messageOrigin: 'SOCKET_IO_LOGS',
            messages: err.toString(),
            traceArgs: {
                'error.message': err?.message,
                source: 'messages.sendForumMessage',
            },
        });
    });
};

/**
 * Relays a direct-message reaction to the thread's other participant, live (#3352).
 *
 * The client sends only the message id, after its REST write succeeded. Everything relayed comes
 * from messages-service, read as the caller: its participant + brand check 404s for anyone
 * outside the thread, so a client cannot relay to (or learn about) a thread it isn't in, and the
 * reactions are the stored ones, never what a client claims. The event goes only to the other
 * participant's socket on the message's brand; if they are offline they get the reactions on
 * their next thread read, as before.
 */
const relayDirectMessageReaction = (internalConfig: IInternalConfig, socket: socketio.Socket, data: any, decodedAuthenticationToken: any) => {
    const sender = getSender(decodedAuthenticationToken);
    const directMessageId = typeof data?.directMessageId === 'string' ? data.directMessageId : '';

    if (!sender.id || !directMessageId) {
        return Promise.resolve();
    }

    return restRequest(internalConfig, {
        method: 'get',
        url: `${globalConfig[process.env.NODE_ENV || 'development'].baseMessagesServiceRoute}/direct-messages/${encodeURIComponent(directMessageId)}/reactions`,
    }, socket, decodedAuthenticationToken)
        .then(async ({ data: result }) => {
            const recipientId = result?.fromUserId === sender.id ? result?.toUserId : result?.fromUserId;
            if (!recipientId || recipientId === sender.id) {
                return;
            }

            const recipientSockets = await getRecipientSockets(socket, recipientId, getBrand(internalConfig));
            recipientSockets
                .forEach((recipientSocket) => recipientSocket.emit(SOCKET_MIDDLEWARE_ACTION, {
                    type: SocketServerActionTypes.DIRECT_MESSAGE_REACTIONS_UPDATED,
                    data: {
                        contextUserId: sender.id,
                        directMessageId: result.directMessageId,
                        reactions: Array.isArray(result.reactions) ? result.reactions : [],
                    },
                }));
        })
        .catch((err) => {
            logSpan({
                // A 404 means the caller isn't in that thread (or it isn't in this brand): refused, not a fault.
                level: err?.response?.status === 404 ? 'info' : 'error',
                messageOrigin: 'SOCKET_IO_LOGS',
                messages: err?.toString(),
                traceArgs: {
                    'error.message': err?.message,
                    source: 'messages.relayDirectMessageReaction',
                },
            });
        });
};

export {
    relayDirectMessageReaction,
    sendDirectMessage,
    sendForumMessage,
};
