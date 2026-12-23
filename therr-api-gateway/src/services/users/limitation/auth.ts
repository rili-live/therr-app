import RateLimit from 'express-rate-limit';
import handleHttpError from '../../../utilities/handleHttpError';
import { createRateLimiterRedisStore } from '../../../store/redisClient';

const limitReachedStatusCode = 429;
const limitReachedMessage = 'Too many login attempts, please try again later.';
const registerLimitReachedMessage = 'Too many requests to register.';
const forgotPasswordLimitReachedMessage = 'Too many password reset requests, please try again later.';
const resendVerificationLimitReachedMessage = 'Too many verification resend requests, please try again later.';
const refreshTokenLimitReachedMessage = 'Too many token refresh requests, please try again later.';
const feedbackLimitReachedMessage = 'Too many requests to send feedback.';
const rewardRequestLimitReachedMessage = 'Too many requests to exchange coins.';
const userConnectionLimitReachedMessage = 'Too many user connection requests';
const multiInviteLimitReachedMessage = 'Too many invite requests';
const findPeopleLimitReachedMessage = 'Too many contact lookup requests, please try again later.';
const subscribeLimitReachedMessage = 'Too many requests to subscribe.';
const unsubscribeLimitReachedMessage = 'Too many requests to unsubscribe.';
const iosInterestLimitReachedMessage = 'Too many requests.';
const emailPrecheckLimitReachedMessage = 'Too many email lookup requests, please try again later.';
const handoffMintLimitReachedMessage = 'Too many app handoff requests, please try again later.';
const pactMessageLimitReachedMessage = 'Too many messages, please slow down.';

const loginAttemptLimiter = RateLimit({
    store: createRateLimiterRedisStore('login'),
    windowMs: 5 * 60 * 1000, // 5 minutes
    max: process.env.NODE_ENV !== 'development' ? 10 : 25, // limit each IP to 10 requests per windowMs
    standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
    legacyHeaders: false, // Disable the `X-RateLimit-*` headers
    statusCode: limitReachedStatusCode,
    keyGenerator: (req) => `${req.method}${req.path}${req.ip}`,
    handler: (req, res) => handleHttpError({
        res,
        message: limitReachedMessage,
        statusCode: limitReachedStatusCode,
    }),
});

const buildRateLimiter = (msg, count = 1, minutes = 1) => RateLimit({
    store: createRateLimiterRedisStore(`auth:${count}/${minutes}m`),
    windowMs: minutes * 60 * 1000, // 1 minutes
    max: process.env.NODE_ENV !== 'development' ? count : 25, // limit each IP to x requests per windowMs
    standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
    legacyHeaders: false, // Disable the `X-RateLimit-*` headers
    statusCode: limitReachedStatusCode,
    keyGenerator: (req) => `${req.method}${req.path}${req.ip}`,
    handler: (req, res) => handleHttpError({
        res,
        message: msg,
        statusCode: limitReachedStatusCode,
    }),
});

// Contact lookup (#3632). The app sends one request per 500 contacts, all at once and up to 20 of them,
// so this fits a full address book plus two retries. Keyed by the signed-in user, so people behind one
// carrier IP do not use up each other's lookups. It stays capped because the route answers whether a
// phone number or email has an account.
const findPeopleLimiter = RateLimit({
    store: createRateLimiterRedisStore('find-people'),
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 60, // the same in development, where the shared limit of 25 would refuse a second full sync
    standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
    legacyHeaders: false, // Disable the `X-RateLimit-*` headers
    statusCode: limitReachedStatusCode,
    // `authenticate` sets x-userid on the request itself. The header is client-supplied, so it is never read here.
    keyGenerator: (req) => `${req['x-userid'] || req.ip}`,
    handler: (req, res) => handleHttpError({
        res,
        message: findPeopleLimitReachedMessage,
        statusCode: limitReachedStatusCode,
    }),
});

const registerAttemptLimiter = buildRateLimiter(registerLimitReachedMessage, 5, 60 * 12);
const forgotPasswordLimiter = buildRateLimiter(forgotPasswordLimitReachedMessage, 3, 15); // 3 requests per 15 minutes
const resendVerificationLimiter = buildRateLimiter(resendVerificationLimitReachedMessage, 3, 15); // 3 requests per 15 minutes
const refreshTokenLimiter = buildRateLimiter(refreshTokenLimitReachedMessage, 30, 5); // 30 requests per 5 minutes
const feedbackAttemptLimiter = buildRateLimiter(feedbackLimitReachedMessage);
const rewardRequestAttemptLimiter = buildRateLimiter(rewardRequestLimitReachedMessage, 1, 3);
const userConnectionLimiter = buildRateLimiter(userConnectionLimitReachedMessage, 10, 60); // 10 requests per hour (60 minutes)
const multiInviteLimiter = buildRateLimiter(multiInviteLimitReachedMessage, 1, 5);
const subscribeAttemptLimiter = buildRateLimiter(subscribeLimitReachedMessage);
const unsubscribeAttemptLimiter = buildRateLimiter(unsubscribeLimitReachedMessage, 3, 60);
// iOS dialog opens (#3542): public and unauthenticated, so capped per IP to keep one visitor (or a
// script) from inflating the demand count. A person reopening the dialog a few times still counts.
const iosInterestLimiter = buildRateLimiter(iosInterestLimitReachedMessage, 10, 60); // 10/hour/IP
// Generous enough for typed-then-blurred email behavior, tight enough to make enumeration unattractive.
const emailPrecheckLimiter = buildRateLimiter(emailPrecheckLimitReachedMessage, 10, 1); // 10/min/IP
const handoffMintLimiter = buildRateLimiter(handoffMintLimitReachedMessage, 10, 5); // 10 codes per 5 min/IP
// Pact chat sends. Keyed by method+path+IP like the rest, and the path carries the pact id, so
// this bounds a runaway client per pact without throttling someone in two conversations.
const pactMessageLimiter = buildRateLimiter(pactMessageLimitReachedMessage, 30, 1); // 30/min/pact/IP

export {
    loginAttemptLimiter,
    registerAttemptLimiter,
    forgotPasswordLimiter,
    resendVerificationLimiter,
    refreshTokenLimiter,
    rewardRequestAttemptLimiter,
    feedbackAttemptLimiter,
    userConnectionLimiter,
    multiInviteLimiter,
    findPeopleLimiter,
    subscribeAttemptLimiter,
    unsubscribeAttemptLimiter,
    iosInterestLimiter,
    emailPrecheckLimiter,
    handoffMintLimiter,
    pactMessageLimiter,
};
