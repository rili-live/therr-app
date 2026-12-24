import Redis from 'ioredis';
import { GROUP_ACCESS_ENDED_CHANNEL } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { removeUserFromRoom } from '../handlers/rooms';

/** Applies one message from users-service to this pod's sockets. A malformed one is logged and dropped. */
export const handleGroupAccessEnded = (io, message: string) => {
    try {
        const event = JSON.parse(message);
        const removed = event?.groupId && event?.userId
            ? removeUserFromRoom(io.of('/').sockets.values(), event)
            : 0;

        if (removed) {
            logSpan({
                level: 'info',
                messageOrigin: 'SOCKET_IO_LOGS',
                messages: `Took ${removed} socket(s) out of a group whose membership ended`,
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
            messages: ['Failed to apply the end of a group membership'],
            traceArgs: {
                'error.message': err?.message,
            },
        });
    }
};

/**
 * Listens for memberships that ended (#3682). Every pod receives every message and handles its own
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
    client.on('message', (channel: string, message: string) => handleGroupAccessEnded(io, message));
    client.subscribe(GROUP_ACCESS_ENDED_CHANNEL).catch(logError);

    return client;
};

export default subscribeToGroupAccessEnded;
