import Redis from 'ioredis';
import logSpan from 'therr-js-utilities/log-or-update-span';

/**
 * Reads the api-gateway's token revocations, so a token the gateway refuses is refused here too
 * (#3379).
 *
 * The gateway writes two kinds of key (`therr-api-gateway/src/store/redisClient.ts`):
 * - `token-blacklist:<jti>`: an access token that was logged out
 * - `token-version:<userId>`: the lowest token version still valid, after a password change or
 *   a "log out of all devices". A token carries the version it was minted at in its `tv` claim.
 *
 * Socket actions don't go through the gateway: this service verifies the handshake token itself
 * and calls the other services directly. Without this check, a token revoked on every HTTP route
 * kept working over a socket until it expired (up to 7 days).
 *
 * The key names and the `api-gateway:` prefix must stay in step with the gateway's.
 *
 * Fails open, like the gateway's check: with Redis unreachable, a token is judged on its
 * signature and expiry alone. Commands are not queued while disconnected, so a Redis outage
 * cannot stall socket actions behind this lookup.
 */
const GATEWAY_KEY_PREFIX = 'api-gateway:';
const TOKEN_BLACKLIST_PREFIX = 'token-blacklist:';
const TOKEN_VERSION_PREFIX = 'token-version:';
const MAX_TOKENS_PER_LOOKUP = 250;

export interface IRevocableToken {
    id?: string;
    jti?: string;
    tv?: number | string;
}

const toVersion = (value?: number | string | null) => Number(value) || 0;

/**
 * Whether a token is revoked, given the two values stored for it. Same rule as the gateway's
 * `isTokenRevoked`.
 */
export const isRevokedBy = (
    token: IRevocableToken,
    blacklisted: string | null | undefined,
    minTokenVersion: string | null | undefined,
): boolean => {
    if (token.jti && blacklisted !== null && blacklisted !== undefined) {
        return true;
    }

    return !!token.id
        && minTokenVersion !== null
        && minTokenVersion !== undefined
        && toVersion(token.tv) < toVersion(minTokenVersion);
};

let client: Redis | null = null;

// Created on first use so that importing this module (in unit tests, say) opens no connection.
const getClient = (): Redis => {
    if (!client) {
        // In production the gateway's generic Redis and this service's pub/sub Redis are one
        // instance, so this falls back to the pub/sub host when no generic host is configured.
        const host = process.env.REDIS_GENERIC_HOST || process.env.REDIS_PUB_HOST;
        const port = Number(process.env.REDIS_GENERIC_PORT || process.env.REDIS_PUB_PORT) || 6379;

        client = new Redis(port, host || 'localhost', {
            connectionName: 'websocketTokenRevocation',
            keyPrefix: GATEWAY_KEY_PREFIX,
            enableOfflineQueue: false,
            maxRetriesPerRequest: 1,
            commandTimeout: 1000,
        });

        client.on('error', (error: any) => {
            logSpan({
                level: 'error',
                messageOrigin: 'REDIS_TOKEN_REVOCATION_CONNECTION_ERROR',
                messages: error?.toString(),
                traceArgs: {},
            });
        });
    }

    return client;
};

/**
 * Opens the connection ahead of the first lookup. Call once at startup.
 *
 * Commands are not queued while the client connects, so if it were first created by a lookup,
 * that lookup would always fail. The first action on every new pod would then skip the
 * revocation check and log the same warning as a real Redis outage.
 */
const connect = () => {
    getClient();
};

/**
 * Checks many tokens in as few round trips as possible. Returns one boolean per token, in order.
 */
const findRevoked = async (tokens: IRevocableToken[]): Promise<boolean[]> => {
    const results = tokens.map(() => false);

    for (let start = 0; start < tokens.length; start += MAX_TOKENS_PER_LOOKUP) {
        const batch = tokens.slice(start, start + MAX_TOKENS_PER_LOOKUP);
        const keys = batch.flatMap((token) => [
            `${TOKEN_BLACKLIST_PREFIX}${token?.jti || ''}`,
            `${TOKEN_VERSION_PREFIX}${token?.id || ''}`,
        ]);

        try {
            // eslint-disable-next-line no-await-in-loop
            const values = await getClient().mget(...keys);
            batch.forEach((token, index) => {
                if (token && (token.jti || token.id)) {
                    results[start + index] = isRevokedBy(token, values[index * 2], values[(index * 2) + 1]);
                }
            });
        } catch (err: any) {
            logSpan({
                level: 'warn',
                messageOrigin: 'SOCKET_AUTHENTICATION_ERROR',
                messages: ['Failed to check token revocation; treating tokens as valid'],
                traceArgs: {
                    'error.message': err?.message,
                    'tokens.count': batch.length,
                },
            });
        }
    }

    return results;
};

const isRevoked = async (token: IRevocableToken): Promise<boolean> => {
    if (!token || (!token.jti && !token.id)) {
        return false;
    }

    const [revoked] = await findRevoked([token]);
    return revoked;
};

// Exported as one object so tests can stub the lookups.
export default {
    connect,
    findRevoked,
    isRevoked,
};
