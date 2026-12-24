/**
 * Redis pub/sub channel on which users-service tells websocket-service who may no longer read a
 * private group's live chat (#3682, #3684). Both use the Redis at `REDIS_PUB_HOST`.
 */
export const GROUP_ACCESS_ENDED_CHANNEL = 'group-access-ended';

export interface IGroupAccessEndedEvent {
    // Rooms are per brand, so only the sockets of this brand are affected
    brandVariation: string;
    groupId: string;
    // Set when one person's membership ended
    userId?: string;
    // Set when a group was made private: everyone but these people loses access
    keepUserIds?: string[];
}

/** Redis pub/sub channel on which users-service tells websocket-service that an account is gone (#3684). */
export const USER_DELETED_CHANNEL = 'user-deleted';

export interface IUserDeletedEvent {
    userId: string;
}
