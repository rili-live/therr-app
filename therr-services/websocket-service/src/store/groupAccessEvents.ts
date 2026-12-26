import Redis from 'ioredis';
import { GROUP_ACCESS_ENDED_CHANNEL, USER_DELETED_CHANNEL } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { removeFromRoom } from '../handlers/rooms';
import { disconnectRevokedSocket } from '../utilities/authenticate';

/** Applies one message from users-service to this pod's sockets. A malformed one is logged and dropped. */
export const handleGroupAccessEnded = (io, message: string) => {
    try {
        const event = JSON.parse(message);
        const removed = event?.groupId && (event.userId || Array.isArray(event.keepUserIds))
            ? removeFromRoom(io.of('/').sockets.values(), event)
            : 0;

        if (removed) {
            logSpan({
                level: 'info',
                messageOrigin: 'SOCKET_IO_LOGS',
                messages: `Took ${removed} socket(s) out of a group they may no longer read`,
                traceArgs: {
                    'sockets.removed': removed,
                    'group.id': event.groupId,
                    'user.id': event.userId,
                },
            });
        }
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'SOCKET_IO_LOGS',
            messages: ['Failed to apply the end of access to a group'],
            traceArgs: {
                'error.message': err?.message,
            },
        });
    }
};

/**
 * Disconnects this pod's sockets of an account that was deleted (#3684). The token itself stays valid
 * until it expires, but the memberships are gone, so a new socket is refused every private group.
 */
export const handleUserDeleted = (io, message: string) => {
    try {
        const userId = JSON.parse(message)?.userId;
        if (userId) {
            [...io.of('/').sockets.values()]
                .filter((socket) => socket.data?.verifiedUserId === userId)
                .forEach((socket) => disconnectRevokedSocket(socket, 'Account deleted'));
        }
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'SOCKET_IO_LOGS',
            messages: ['Failed to disconnect the sockets of a deleted account'],
            traceArgs: {
                'error.message': err?.message,
            },
        });
    }
};

/**
 * Listens for people who lost access to a group, and for deleted accounts (#3682, #3684). Every pod receives every message and handles its own
 * sockets, so this needs no coordination between replicas.
 *
 * Uses its own connection, so the Socket.IO adapter's stays the adapter's alone. ioredis subscribes
 * again by itself after a reconnect.
 */
const subscribeToGroupAccessEnded = (io) => {
    const client = new Redis(Number(process.env.REDIS_PUB_PORT) || 6379, process.env.REDIS_PUB_HOST || 'localhost', {
        connectionName: 'websocketGroupAccess',
        maxRetriesPerRequest: null,
    });
    const logError = (error: any) => logSpan({
        level: 'error',
        messageOrigin: 'REDIS_GROUP_ACCESS_CONNECTION_ERROR',
        messages: error?.toString(),
        traceArgs: {},
    });

    client.on('error', logError);
    client.on('message', (channel: string, message: string) => (channel === USER_DELETED_CHANNEL
        ? handleUserDeleted(io, message)
        : handleGroupAccessEnded(io, message)));
    client.subscribe(GROUP_ACCESS_ENDED_CHANNEL, USER_DELETED_CHANNEL).catch(logError);

    return client;
};

export default subscribeToGroupAccessEnded;
