import Redis from 'ioredis';
// eslint-disable-next-line import/extensions, import/no-unresolved
import logSpan from 'therr-js-utilities/log-or-update-span';
// eslint-disable-next-line import/extensions, import/no-unresolved
import { IHandoffEntry } from 'therr-js-utilities/types';

// Re-exported so existing callers (handlers/auth.ts) keep their import surface unchanged.
export type { IHandoffEntry };

// Ephemeral Redis client for short-lived auth artifacts:
//  - cross-app handoff codes (60s TTL)
//
// Reuses the same ephemeral instance used by the gateway for token blacklist / rate-limit work.
// Lazy-connect + indefinite retry so a Redis blip doesn't crash the service on boot.
const redisEphemeralClient = new Redis({
    host: process.env.REDIS_EPHEMERAL_HOST,
    port: Number(process.env.REDIS_EPHEMERAL_PORT),
    keyPrefix: 'users-service:',
    lazyConnect: true,
    retryStrategy(times) {
        return Math.min(times * 50, 5000);
    },
    maxRetriesPerRequest: null,
});

redisEphemeralClient.on('error', (error: any) => {
    logSpan({
        level: 'error',
        messageOrigin: 'REDIS_EPHEMERAL_CONNECTION_ERROR',
        messages: error?.toString?.() || 'unknown redis error',
        traceArgs: {},
    });
});

redisEphemeralClient.on('connect', () => {
    // eslint-disable-next-line no-console
    console.log('users-service connected to ephemeral Redis');
});

// Best-effort connect; further commands trigger reconnects per ioredis retryStrategy.
redisEphemeralClient.connect().catch(() => {
    // eslint-disable-next-line no-console
    console.log('users-service: deferred Redis ephemeral connect (will retry on first use)');
});

const HANDOFF_PREFIX = 'handoff:';
const HANDOFF_TTL_SECONDS = 60;

const DISTRIBUTOR_GATE_PREFIX = 'distributor:gate:';

/**
 * Rate-limits the thought distributor to at most one run per user per window.
 *
 * The distributor is triggered from searchNotifications, i.e. on every notifications poll.
 * Each run costs a 3-table interests join, two candidate scans over the recent thought pool
 * with a correlated reply-count subquery, and a cross-service write of up to ~20 reaction
 * rows — so the cost scaled with polling frequency rather than with users or content.
 *
 * Footprint is deliberately tiny: one key per *recently active* user, ~90 bytes including
 * ioredis/Redis overhead, holding only the literal '1', and expiring on its own. At 100k
 * users active within a single window that is under 10 MB, and idle users hold nothing.
 * Nothing here is a cache that has to be warm — losing the whole keyspace only means the
 * next poll per user runs the distributor once more than it needed to.
 *
 * Fails OPEN: if Redis is unreachable the distributor runs, which is exactly the behavior
 * before this gate existed. A Redis outage should not silently stop stream population.
 */
export const tryAcquireDistributorRun = async (userId: string, windowSeconds: number): Promise<boolean> => {
    if (!userId || !windowSeconds || windowSeconds <= 0) {
        return true;
    }

    try {
        // NX makes claim-and-check a single atomic op, so concurrent polls from the same
        // user (multiple devices, or a client retry) can't both win the window.
        const result = await redisEphemeralClient.set(
            `${DISTRIBUTOR_GATE_PREFIX}${userId}`,
            '1',
            'EX',
            windowSeconds,
            'NX',
        );
        return result === 'OK';
    } catch (err) {
        logSpan({
            level: 'warn',
            messageOrigin: 'REDIS_EPHEMERAL_ERROR',
            messages: ['Failed to check thought distributor gate; running ungated', (err as any)?.message],
            traceArgs: {
                'user.id': userId,
            },
        });
        return true;
    }
};

/**
 * Releases a user's distributor gate so the next request re-seeds their stream immediately.
 *
 * Called when a user switches content algorithms: the gate exists to stop the distributor
 * running on every notifications poll, but right after a switch that throttle is exactly
 * wrong — the user is waiting to see their new algorithm take effect and would otherwise sit
 * behind up to a full window (15 min by default) of the old ranking.
 *
 * Never rejects. A failure here degrades to "the gate expires on its own", which is a delay,
 * not a broken feed — and it must not be able to fail the settings save that triggered it.
 */
export const clearDistributorRun = async (userId: string): Promise<void> => {
    if (!userId) {
        return;
    }

    try {
        await redisEphemeralClient.del(`${DISTRIBUTOR_GATE_PREFIX}${userId}`);
    } catch (err) {
        logSpan({
            level: 'warn',
            messageOrigin: 'REDIS_EPHEMERAL_ERROR',
            messages: ['Failed to clear thought distributor gate; it will expire on its own', (err as any)?.message],
            traceArgs: {
                'user.id': userId,
            },
        });
    }
};

const REWARDS_EXCHANGE_PREFIX = 'rewards:exchange:';
// Long, because staff answer these by hand and the coins stay on the account until they do.
const REWARDS_EXCHANGE_TTL_SECONDS = 60 * 60;
const REWARDS_EXCHANGE_REDIS_TIMEOUT_MS = 2000;

const getRewardsExchangeKey = (userId: string, amount: unknown, provider: string) => `${REWARDS_EXCHANGE_PREFIX}${userId}:${provider}:${amount}`;

/**
 * Says whether this is the first time in an hour that the user asks for this exact exchange, so
 * a request sent again after its answer got lost doesn't e-mail staff twice (#3773).
 *
 * Fails OPEN, and after a short wait: with Redis down this client queues commands instead of rejecting
 * them, and a second e-mail is better than a request that hangs or never goes out.
 */
export const tryClaimRewardsExchange = async (userId: string, amount: unknown, provider: string): Promise<boolean> => {
    let timer: NodeJS.Timeout | undefined;
    try {
        const result = await Promise.race([
            redisEphemeralClient.set(getRewardsExchangeKey(userId, amount, provider), '1', 'EX', REWARDS_EXCHANGE_TTL_SECONDS, 'NX'),
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => reject(new Error('Redis did not answer in time')), REWARDS_EXCHANGE_REDIS_TIMEOUT_MS);
            }),
        ]);
        return result === 'OK';
    } catch (err) {
        logSpan({
            level: 'warn',
            messageOrigin: 'REDIS_EPHEMERAL_ERROR',
            messages: ['Failed to check for a repeated rewards exchange; sending it', (err as any)?.message],
            traceArgs: {
                'user.id': userId,
            },
        });
        return true;
    } finally {
        if (timer) {
            clearTimeout(timer);
        }
    }
};

/** Lets the user ask again at once when the request could not be sent. Not awaited; never rejects. */
export const releaseRewardsExchange = (userId: string, amount: unknown, provider: string): Promise<void> => redisEphemeralClient
    .del(getRewardsExchangeKey(userId, amount, provider))
    .then(() => undefined)
    .catch(() => undefined);

const APP_OPEN_XP_PREFIX = 'leaderboard:app-open:';
// Outlives the UTC day it counts, so a key never expires while its day is still running.
const APP_OPEN_XP_TTL_SECONDS = 2 * 24 * 60 * 60;

/**
 * Counts one app open toward a user's daily app-open XP and says whether it is within `limit`.
 * The key carries the UTC day, so the count re-arms at midnight UTC by itself. INCR is atomic,
 * so two devices opening at once can't both take the last slot.
 *
 * INCR and EXPIRE go in one MULTI so the key never exists without a TTL: as two separate calls,
 * a crash or a failed EXPIRE between them left a key that never expired. Re-arming the TTL on
 * every open is harmless — the key is dated, so a later expiry only delays its cleanup.
 *
 * Fails CLOSED: with Redis unreachable the open earns nothing. The worst a lost keyspace can
 * do is let a user earn `limit` more points that day, which is not worth a database ledger.
 */
export const tryClaimAppOpenXp = async (brandVariation: string, userId: string, utcDate: string, limit: number): Promise<boolean> => {
    if (!userId || !utcDate || limit <= 0) {
        return false;
    }

    try {
        const key = `${APP_OPEN_XP_PREFIX}${brandVariation}:${userId}:${utcDate}`;
        const results = await redisEphemeralClient.multi()
            .incr(key)
            .expire(key, APP_OPEN_XP_TTL_SECONDS)
            .exec();
        const [incrError, count] = results?.[0] || [new Error('App-open XP transaction was aborted'), null];
        if (incrError) {
            throw incrError;
        }
        return Number(count) <= limit;
    } catch (err) {
        logSpan({
            level: 'warn',
            messageOrigin: 'REDIS_EPHEMERAL_ERROR',
            messages: ['Failed to count app open; awarding no XP for it', (err as any)?.message],
            traceArgs: {
                'user.id': userId,
            },
        });
        return false;
    }
};

export const mintHandoffCode = async (code: string, entry: IHandoffEntry): Promise<void> => {
    if (!code || !entry?.userId || !entry?.targetBrand) {
        throw new Error('mintHandoffCode requires code, userId, and targetBrand');
    }
    await redisEphemeralClient.set(
        `${HANDOFF_PREFIX}${code}`,
        JSON.stringify(entry),
        'EX',
        HANDOFF_TTL_SECONDS,
    );
};

// Atomic single-use redemption. GETDEL was added to Redis 6.2; we fall back to a MULTI pipeline
// for older servers so the value is always pulled and deleted together.
export const redeemHandoffCode = async (code: string): Promise<IHandoffEntry | null> => {
    if (!code) return null;
    let raw: string | null = null;
    try {
        if (typeof (redisEphemeralClient as any).getdel === 'function') {
            raw = await (redisEphemeralClient as any).getdel(`${HANDOFF_PREFIX}${code}`);
        } else {
            const pipeline = redisEphemeralClient.multi();
            pipeline.get(`${HANDOFF_PREFIX}${code}`);
            pipeline.del(`${HANDOFF_PREFIX}${code}`);
            const results = await pipeline.exec();
            raw = (results?.[0]?.[1] as string) ?? null;
        }
    } catch (err) {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Failed to redeem handoff code', (err as any)?.message],
            traceArgs: {},
        });
        return null;
    }
    if (!raw) return null;
    try {
        return JSON.parse(raw) as IHandoffEntry;
    } catch {
        return null;
    }
};

export const cancelHandoffCode = async (code: string): Promise<void> => {
    if (!code) return;
    try {
        await redisEphemeralClient.del(`${HANDOFF_PREFIX}${code}`);
    } catch {
        // Best effort
    }
};

export default redisEphemeralClient;
