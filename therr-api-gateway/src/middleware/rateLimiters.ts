import RateLimit from 'express-rate-limit';
import handleHttpError from '../utilities/handleHttpError';
import { createRateLimiterRedisStore } from '../store/redisClient';

const limitReachedStatusCode = 429;
const limitReachedMessage = 'Too many requests, please try again later.';
const serviceLimitReachedMessage = 'Too many service requests, please try again later.';

// Both limiters below key on `req.ip`, the Cloudflare server's address, and not on the visitor's
// (`getClientIpKey`). therr.com renders its pages through this API from one or two cluster addresses,
// at up to 370 requests a minute, so a true per-address limit would refuse our own pages (#3674).

// TODO: Add store fallback to prevent single source of failure
const genericRateLimiter = RateLimit({
    store: createRateLimiterRedisStore('generic'),
    windowMs: 1 * 60 * 1000, // 1 minutes
    max: 300, // limit each IP to 300 requests per windowMs (5 req/s)
    standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
    legacyHeaders: false, // Disable the `X-RateLimit-*` headers
    statusCode: limitReachedStatusCode,
    handler: (req, res) => handleHttpError({
        res,
        message: limitReachedMessage,
        statusCode: limitReachedStatusCode,
    }),
});

const serviceRateLimiter = (maxRequests = 200) => RateLimit({
    store: createRateLimiterRedisStore(`service:${maxRequests}`),
    windowMs: 10 * 1000, // 10 seconds
    max: maxRequests, // limit each IP to 200 requests per windowMs
    standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
    legacyHeaders: false, // Disable the `X-RateLimit-*` headers
    statusCode: limitReachedStatusCode,
    handler: (req, res) => handleHttpError({
        res,
        message: serviceLimitReachedMessage,
        statusCode: limitReachedStatusCode,
    }),
});

export {
    genericRateLimiter,
    serviceRateLimiter,
};
