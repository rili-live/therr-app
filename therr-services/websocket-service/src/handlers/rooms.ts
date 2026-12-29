import moment from 'moment';
import * as socketio from 'socket.io';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { IInternalConfig } from 'therr-js-utilities/internal-rest-request';
import {
    BrandVariations, IGroupAccessEndedEvent, SocketServerActionTypes, SOCKET_MIDDLEWARE_ACTION,
} from 'therr-js-utilities/constants';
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

/** A check that never answers would otherwise keep the room "pending", and refuse every later join. */
const JOIN_TIMEOUT_MS = 10 * 1000;
const JOIN_RETRY_DELAYS_MS = [1000];
/** Longer: connections often drop because of a deploy, when messages-service is restarting too. */
const REJOIN_RETRY_DELAYS_MS = [1000, 2000, 5000, 10 * 1000];

interface IRoomData {
    roomId: string;
    roomName: string;
    userId: string;
    userName: string;
    userImgSrc: string;
    /** The person never left: their connection was replaced while the chat was open (#3692). */
    isRejoin?: boolean;
}

/**
 * Rooms each socket has asked to join and not yet been let into. Keeps a repeated request from
 * announcing twice, and lets `leaveRoom` cancel a join that is still waiting for its answer. Each
 * room holds the id of its current request, so that the late answer to a cancelled request can't let
 * the socket in on behalf of a newer one.
 */
const pendingJoins = new WeakMap<socketio.Socket, Map<string, symbol>>();

/**
 * Who each socket last asked to join a room as, from its verified token. Kept here and not read
 * from `socket.data.decodedToken`, which is cleared when the token expires while the socket stays
 * in its rooms.
 */
const roomUserIds = new WeakMap<socketio.Socket, string>();

/**
 * messages-service decides who may be in the room: the socket joins only once it has answered, so
 * someone outside a private group never receives its live messages.
 *
 * A rejoin is let in on the same terms, but announces nothing: nothing is stored or broadcast.
 */
const joinRoom = (internalConfig: IInternalConfig, socket: socketio.Socket, data: IRoomData, decodedAuthenticationToken: any) => {
    const now = moment(Date.now()).format(COMMON_DATE_FORMAT); // TODO: RFRONT-25 - localize dates
    const createdAt = new Date().toISOString(); // formatted on the device (#3411)
    const brandVariation = internalConfig.headers?.['x-brand-variation'] as string | undefined;
    const roomKey = getRoomKey(brandVariation, data.roomId);

    if (decodedAuthenticationToken?.id) {
        roomUserIds.set(socket, `${decodedAuthenticationToken.id}`);
    }

    const pending = pendingJoins.get(socket) || new Map<string, symbol>();

    if (socket.rooms.has(roomKey) || pending.has(roomKey)) {
        return;
    }

    const joinId = Symbol(roomKey);
    pending.set(roomKey, joinId);
    pendingJoins.set(socket, pending);

    /** Returns whether this request was still the current one, not cancelled or replaced. */
    const settleJoin = () => pending.get(roomKey) === joinId && pending.delete(roomKey);

    const enterRoom = () => {
        // Gone when the user left again before the answer came
        const isCurrent = settleJoin();
        if (isCurrent) {
            socket.join(roomKey);
        }
        return isCurrent;
    };

    const socketMessage = `You joined the room, ${data.roomName}`;
    // Name the joiner from the token, not the client payload (#3349).
    const dbMessage = `${decodedAuthenticationToken?.userName || data.userName} joined the room, ${data.roomName}`;

    const emitJoined = (message?: any) => socket.emit(SOCKET_MIDDLEWARE_ACTION, {
        type: SocketServerActionTypes.JOINED_ROOM,
        data: {
            roomId: data.roomId,
            ...(message ? { message } : {}),
            // Tells the client it is back in the room, so that it loads what it missed
            ...(data.isRejoin ? { isRejoin: true } : {}),
            userName: data.userName,
        },
    });

    const forumsMessagesUrl = `${globalConfig[process.env.NODE_ENV || 'development'].baseMessagesServiceRoute}/forums-messages`;

    // Reading the newest message answers whether they may read the group, without posting anything
    const requestRejoin = () => restRequest(internalConfig, {
        method: 'get',
        url: `${forumsMessagesUrl}/${encodeURIComponent(data.roomId)}?itemsPerPage=1&pageNumber=1`,
        timeout: JOIN_TIMEOUT_MS,
    }, socket, decodedAuthenticationToken);

    const requestJoin = () => (data.isRejoin ? requestRejoin() : restRequest(internalConfig, {
        method: 'post',
        url: forumsMessagesUrl,
        data: {
            forumId: data.roomId,
            message: dbMessage,
            isAnnouncement: true,
        },
        timeout: JOIN_TIMEOUT_MS,
    }, socket, decodedAuthenticationToken));

    // Tries again when the service failed, because the client does not ask again by itself and would
    // get no live messages. Not for a refusal (4xx). Nor for a timeout of a first join: that request
    // may still succeed, and a second one would announce the join twice. A rejoin announces nothing.
    const requestWithRetries = (retryDelays: number[]) => requestJoin().catch(async (err) => {
        const [delay, ...laterDelays] = retryDelays;
        const isTimeout = err?.code === 'ECONNABORTED';
        if (delay === undefined || err?.response?.status < 500 || (isTimeout && !data.isRejoin)) {
            throw err;
        }
        await new Promise((resolve) => { setTimeout(resolve, delay); });
        // Gone when the user left the room while waiting
        if (pending.get(roomKey) !== joinId || !socket.connected) {
            throw err;
        }
        return requestWithRetries(laterDelays);
    });

    requestWithRetries(data.isRejoin ? REJOIN_RETRY_DELAYS_MS : JOIN_RETRY_DELAYS_MS).then(({ data: createdMessage }) => {
        if (data.isRejoin) {
            // Nothing to tell a client that has left the room since
            if (enterRoom()) {
                emitJoined();
            }
            return;
        }

        enterRoom();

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
                    fromUserId: roomUserIds.get(socket),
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
        // Refused: they lost access while away (403), or the group is gone (404). Told all the same, so
        // that the client asks for the messages. On a 403 it then empties the chat and says why.
        if (data.isRejoin && [403, 404].includes(err?.response?.status)) {
            if (settleJoin()) {
                emitJoined();
            }
            return;
        }
        // Not a member (#3356): only approved members may post, so there is no join announcement.
        // A viewer who may read the group still joins the room to read along. `canRead` is false for
        // a private group they are not in; it is absent from a messages-service older than the field.
        // Either way they get JOINED_ROOM, which moves their client's current room to this one, so
        // that it does not go on showing the previous room's messages.
        if (err?.response?.status === 403) {
            if (err.response.data?.canRead !== false) {
                enterRoom();
            }
            settleJoin();
            emitJoined();
            return;
        }
        settleJoin();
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

    pendingJoins.get(socket)?.delete(roomKey);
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
                fromUserId: roomUserIds.get(socket),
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

/**
 * Takes every socket of the people who lost access out of a group's room: one person who left or was
 * removed (`userId`, #3682), or everyone not in `keepUserIds` when the group was made private (#3684).
 * Also cancels a join still waiting for its answer, which may have been decided just before.
 *
 * @returns how many sockets were in the room, or about to be
 */
const removeFromRoom = (sockets: Iterable<socketio.Socket>, {
    brandVariation, groupId, userId, keepUserIds,
}: IGroupAccessEndedEvent): number => {
    const roomKey = getRoomKey(brandVariation, groupId);
    const keep = keepUserIds && new Set(keepUserIds);
    let removed = 0;

    [...sockets].forEach((socket) => {
        const socketUserId = roomUserIds.get(socket);
        const hasAccess = keep ? !!socketUserId && keep.has(socketUserId) : socketUserId !== `${userId}`;
        if (hasAccess) {
            return;
        }

        const wasPending = !!pendingJoins.get(socket)?.delete(roomKey);
        const wasInRoom = socket.rooms.has(roomKey);
        if (wasInRoom) {
            socket.leave(roomKey);
        }
        if (wasPending || wasInRoom) {
            removed += 1;
        }
    });

    return removed;
};

export {
    joinRoom,
    leaveRoom,
    removeFromRoom,
};
