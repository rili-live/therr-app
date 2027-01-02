import RateLimit, { Options } from 'express-rate-limit';
import handleHttpError from '../../../utilities/handleHttpError';
import { getClientIpKey } from '../../../utilities/clientIp';
import { createRateLimiterRedisStore } from '../../../store/redisClient';

const limitReachedStatusCode = 429;
const limitReachedMessage = 'Too many attempts, please try again later.';

const buildRateLimiter = (msg, count = 1, minutes = 1, options: Partial<Options> = {}) => RateLimit({
    store: createRateLimiterRedisStore(`phone:${count}/${minutes}m`),
    windowMs: minutes * 60 * 1000, // 1 minutes
    max: process.env.NODE_ENV !== 'development' ? count : 10, // limit each IP to x requests per windowMs
    standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
    legacyHeaders: false, // Disable the `X-RateLimit-*` headers
    statusCode: limitReachedStatusCode,
    // IPv6 clients are keyed by /64, see `getClientIpKey`.
    keyGenerator: (req) => `${req.method}${req.path}${getClientIpKey(req)}`,
    handler: (req, res) => handleHttpError({
        res,
        message: msg,
        statusCode: limitReachedStatusCode,
    }),
    ...options,
});

// A 503 says "try again" and comes before any text is sent, so it gives the attempt back (#3955). That is
// written as a "success" to skip, because `skipFailedRequests` also gives the attempt back whenever the client
// hangs up early, and the text goes out all the same: hanging up each time would lift the limit.
const verifyPhoneLimiter = buildRateLimiter(limitReachedMessage, 2, 5, {
    skipSuccessfulRequests: true,
    requestWasSuccessful: (req, res) => res.statusCode === 503,
});
const verifyPhoneLongLimiter = buildRateLimiter(limitReachedMessage, 5, 24 * 60);

// Passwordless sign-in / sign-up. `start` sends an SMS on every call, so it is capped hard:
// each request costs real money and is the lever an abuser would pull for SMS pumping.
// `verify` is cheap but is the code-guessing surface, so it gets a looser per-IP cap and
// relies on the per-phone attempt counter in the router for the tight bound.
const phoneAuthStartLimiter = buildRateLimiter(limitReachedMessage, 3, 15);
const phoneAuthVerifyLimiter = buildRateLimiter(limitReachedMessage, 10, 15);

export {
    verifyPhoneLimiter,
    verifyPhoneLongLimiter,
    phoneAuthStartLimiter,
    phoneAuthVerifyLimiter,
};
