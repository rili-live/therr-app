import Redis from 'ioredis';
import {
    GROUP_ACCESS_ENDED_CHANNEL, IGroupAccessEndedEvent, IUserDeletedEvent, USER_DELETED_CHANNEL,
} from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';

let client: Redis | null = null;

// Created on first use so that importing this module (in unit tests, say) opens no connection.
// This is the pub/sub Redis websocket-service listens on, not the ephemeral one in `redisClient`.
const getClient = (): Redis => {
    if (!client) {
        client = new Redis(Number(process.env.REDIS_PUB_PORT) || 6379, process.env.REDIS_PUB_HOST || 'localhost', {
            connectionName: 'usersServicePub',
            maxRetriesPerRequest: 1,
            commandTimeout: 2000,
        });

        client.on('error', (error: any) => {
            logSpan({
                level: 'error',
                messageOrigin: 'REDIS_PUB_CONNECTION_ERROR',
                messages: error?.toString?.() || 'unknown redis error',
                traceArgs: {},
            });
        });
    }

    return client;
};

/**
 * Never rejects: the change it reports has already been saved, and a Redis outage must not fail that
 * request. The message is then lost, and the sockets stay as they are until they disconnect.
 */
const publish = async (channel: string, event: { groupId?: string; userId?: string }): Promise<void> => {
    try {
        await getClient().publish(channel, JSON.stringify(event));
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'REDIS_PUB_ERROR',
            messages: [`Failed to publish to ${channel}; open sockets keep their access`],
            traceArgs: {
                'error.message': err?.message,
                'group.id': event.groupId,
                'user.id': event.userId,
            },
        });
    }
};

/** Tells websocket-service to take people out of a group's live chat (#3682, #3684). */
const publishGroupAccessEnded = (event: IGroupAccessEndedEvent): Promise<void> => publish(GROUP_ACCESS_ENDED_CHANNEL, event);

/** Tells websocket-service to disconnect every socket of an account that was deleted (#3684). */
export const publishUserDeleted = (event: IUserDeletedEvent): Promise<void> => publish(USER_DELETED_CHANNEL, event);

export default publishGroupAccessEnded;
