/**
 * Redis pub/sub channel on which users-service tells websocket-service that someone may no longer
 * read a private group's live chat (#3682). Both use the Redis at `REDIS_PUB_HOST`.
 */
export const GROUP_ACCESS_ENDED_CHANNEL = 'group-access-ended';

export interface IGroupAccessEndedEvent {
    // Rooms are per brand, so only the sockets of this brand are affected
    brandVariation: string;
    groupId: string;
    userId: string;
}
