import moment from 'moment';
import * as socketio from 'socket.io';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { IInternalConfig } from 'therr-js-utilities/internal-rest-request';
import { BrandVariations, SocketServerActionTypes, SOCKET_MIDDLEWARE_ACTION } from 'therr-js-utilities/constants';
import { COMMON_DATE_FORMAT } from '../constants';
import restRequest from '../utilities/restRequest';
import globalConfig from '../../../../global-config';

export const FORUM_PREFIX = 'FORUM:';

// Phase 3 of the multi-app data isolation rollout. Socket rooms are runtime state, not DB, but
// they need brand isolation too: a user signed into both Therr and Habits gets two sockets, two
// sets of room memberships. Without a brand-scoped room key, joining a forum on Habits would
// also surface in the Therr socket because both connections would land in the same `FORUM:<id>`
// room, and broadcast.to() would fan out to both.
//
// The brand always comes from the AUTHENTICATED socket's handshake (set by the gateway / client
// axios interceptor), never from client-supplied event payloads — that prevents a client from
// joining another brand's room by spoofing the room key.
export const getRoomKey = (brand: BrandVariations | string | undefined, roomId: string) => {
    const safeBrand = brand || BrandVariations.THERR;
    return `${safeBrand}:${FORUM_PREFIX}${roomId}`;
};

interface IRoomData {
    roomId: string;
    roomName: string;
    userId: string;
    userName: string;
    userImgSrc: string;
}

const joinRoom = (internalConfig: IInternalConfig, socket: socketio.Socket, data: IRoomData, decodedAuthenticationToken: any) => {
    const now = moment(Date.now()).format(COMMON_DATE_FORMAT); // TODO: RFRONT-25 - localize dates
    const createdAt = new Date().toISOString(); // formatted on the device (#3411)
    const brandVariation = internalConfig.headers?.['x-brand-variation'] as string | undefined;
    const roomKey = getRoomKey(brandVariation, data.roomId);

    if (socket.rooms.has(roomKey)) {
        return;
    }

    socket.join(roomKey);

    const socketMessage = `You joined the room, ${data.roomName}`;
    // Name the joiner from the token, not the client payload (#3349).
    const dbMessage = `${decodedAuthenticationToken?.userName || data.userName} joined the room, ${data.roomName}`;

    const emitJoined = (message?: any) => socket.emit(SOCKET_MIDDLEWARE_ACTION, {
        type: SocketServerActionTypes.JOINED_ROOM,
        data: {
            roomId: data.roomId,
            ...(message ? { message } : {}),
            userName: data.userName,
        },
    });

    restRequest(internalConfig, {
        method: 'post',
        url: `${globalConfig[process.env.NODE_ENV || 'development'].baseMessagesServiceRoute}/forums-messages`,
        data: {
            forumId: data.roomId,
            message: dbMessage,
            isUnread: false, // TODO: RSERV-36 - derive from frontend message
            isAnnouncement: true,
        },
    }, socket, decodedAuthenticationToken).then(({ data: createdMessage }) => {
        // Emits an event back to the client who joined
        emitJoined({
            id: createdMessage.id,
            fromUserName: 'you',
            fromUserImgSrc: data.userImgSrc,
            time: now,
            createdAt,
            text: socketMessage,
            isAnnouncement: true,
        });

        // Broadcasts an event back to the client for all users in the specified room (excluding the user who triggered it)
        socket.broadcast.to(roomKey).emit(SOCKET_MIDDLEWARE_ACTION, {
            type: SocketServerActionTypes.OTHER_JOINED_ROOM,
            data: {
                roomId: data.roomId,
                message: {
                    id: createdMessage.id,
                    fromUserName: data.userName,
                    fromUserImgSrc: data.userImgSrc,
                    time: now,
                    createdAt,
                    text: dbMessage,
                    isAnnouncement: true,
                },
            },
        });
    }).catch((err) => {
        // Not a member (#3356): only approved members may post, so there is no join announcement,
        // but the viewer still joins the room to read along and still gets JOINED_ROOM, which is
        // what moves their client's current room to this one.
        if (err?.response?.status === 403) {
            emitJoined();
            return;
        }
        // TODO: RSERV-36 - Emit error message
        logSpan({
            level: 'error',
            messageOrigin: 'SOCKET_IO_LOGS',
            messages: err.toString(),
            traceArgs: {
                'error.message': err?.message,
                source: 'messages.joinRoom',
            },
        });
    });
};

const leaveRoom = (internalConfig: IInternalConfig, socket: socketio.Socket, data: IRoomData, decodedAuthenticationToken: any) => {
    const now = moment(Date.now()).format(COMMON_DATE_FORMAT); // TODO: RFRONT-25 - localize dates
    const createdAt = new Date().toISOString(); // formatted on the device (#3411)
    const brandVariation = internalConfig.headers?.['x-brand-variation'] as string | undefined;
    const roomKey = getRoomKey(brandVariation, data.roomId);

    socket.leave(roomKey);

    // Emits an event back to the client who left
    socket.emit(SOCKET_MIDDLEWARE_ACTION, {
        type: SocketServerActionTypes.LEFT_ROOM,
        data: {
            roomId: data.roomId,
            message: {
                key: Date.now().toString(),
                fromUserName: 'you',
                fromUserImgSrc: data.userImgSrc,
                time: now,
                createdAt,
                text: `You left the room, ${data.roomId}`,
                isAnnouncement: true,
            },
        },
    });

    // Broadcasts an event back to the client for all users in the specified room (excluding the user who triggered it)
    socket.broadcast.to(roomKey).emit(SOCKET_MIDDLEWARE_ACTION, {
        type: SocketServerActionTypes.LEFT_ROOM,
        data: {
            roomId: data.roomId,
            message: {
                key: Date.now().toString(),
                fromUserName: data.userName,
                fromUserImgSrc: data.userImgSrc,
                time: now,
                createdAt,
                text: `${data.userName} left the room`,
                isAnnouncement: true,
            },
        },
    });

    logSpan({
        level: 'info',
        messageOrigin: 'SOCKET_IO_LOGS',
        messages: `User, ${data.userName} with socketId ${socket.id}, left room ${data.roomId}`,
        traceArgs: {
            'socket.id': socket.id,
        },
    });
};

export {
    joinRoom,
    leaveRoom,
};
