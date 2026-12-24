import Redis from 'ioredis';
import { GROUP_ACCESS_ENDED_CHANNEL, IGroupAccessEndedEvent } from 'therr-js-utilities/constants';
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
 * Tells websocket-service to take a person out of a group's live chat (#3682).
 *
 * Never rejects: the membership has already changed, and a Redis outage must not fail that request.
 * The message is then lost, and their open sockets stay in the room until they disconnect.
 */
const publishGroupAccessEnded = async (event: IGroupAccessEndedEvent): Promise<void> => {
    try {
        await getClient().publish(GROUP_ACCESS_ENDED_CHANNEL, JSON.stringify(event));
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'REDIS_PUB_ERROR',
            messages: ['Failed to publish the end of a group membership; open sockets stay in the room'],
            traceArgs: {
                'error.message': err?.message,
                'group.id': event.groupId,
                'user.id': event.userId,
            },
        });
    }
};

export default publishGroupAccessEnded;
