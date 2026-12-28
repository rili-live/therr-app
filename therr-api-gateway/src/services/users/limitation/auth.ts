import RateLimit from 'express-rate-limit';
import handleHttpError from '../../../utilities/handleHttpError';
import { getClientIpKey } from '../../../utilities/clientIp';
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
const joinGroupLimitReachedMessage = 'Too many requests to join groups, please try again later.';
const mentionSuggestionsLimitReachedMessage = 'Too many requests for people to tag, please slow down.';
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
    keyGenerator: (req) => `${req.method}${req.path}${getClientIpKey(req)}`,
    handler: (req, res) => handleHttpError({
        res,
        message: limitReachedMessage,
        statusCode: limitReachedStatusCode,
    }),
});

// `x-userid` is read off the request, where `authenticate` puts it from the token. The header of the
// same name is set by the client, so keying on it would let a caller pick a fresh bucket every time.
const getUserOrIpKey = (req) => req['x-userid'] || getClientIpKey(req);

const buildRateLimiter = (msg, count = 1, minutes = 1, getCallerKey: (req) => string = getClientIpKey) => RateLimit({
    store: createRateLimiterRedisStore(`auth:${count}/${minutes}m`),
    windowMs: minutes * 60 * 1000, // 1 minutes
    max: process.env.NODE_ENV !== 'development' ? count : Math.max(count, 25), // limit each caller to x requests per windowMs
    standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
    legacyHeaders: false, // Disable the `X-RateLimit-*` headers
    statusCode: limitReachedStatusCode,
    keyGenerator: (req) => `${req.method}${req.path}${getCallerKey(req)}`,
    handler: (req, res) => handleHttpError({
        res,
        message: msg,
        statusCode: limitReachedStatusCode,
    }),
});

const registerAttemptLimiter = buildRateLimiter(registerLimitReachedMessage, 5, 60 * 12);
const forgotPasswordLimiter = buildRateLimiter(forgotPasswordLimitReachedMessage, 3, 15); // 3 requests per 15 minutes
const resendVerificationLimiter = buildRateLimiter(resendVerificationLimitReachedMessage, 3, 15); // 3 requests per 15 minutes
const refreshTokenLimiter = buildRateLimiter(refreshTokenLimitReachedMessage, 30, 5); // 30 requests per 5 minutes
const feedbackAttemptLimiter = buildRateLimiter(feedbackLimitReachedMessage);
const rewardRequestAttemptLimiter = buildRateLimiter(rewardRequestLimitReachedMessage, 1, 3);
// The people list has a Connect button per row, so a new user adding friends sends many in a minute.
// Keyed by user: by IP, people sharing a mobile carrier's address would share one allowance.
const userConnectionLimiter = buildRateLimiter(userConnectionLimitReachedMessage, 30, 60, getUserOrIpKey); // 30 per hour per user
// The contact list has an Invite button per row, so one person sends several of these in a row.
const multiInviteLimiter = buildRateLimiter(multiInviteLimitReachedMessage, 5, 5); // 5 requests per 5 minutes
// Contact lookup (#3632). The app sends one request per 500 contacts, all at once, for up to 10,000
// contacts: 20 per tap. This leaves room for a few retries. It stays capped because the route
// answers whether a phone number or email has an account.
const findPeopleLimiter = buildRateLimiter(findPeopleLimitReachedMessage, 60, 15, getUserOrIpKey); // 60 per 15 minutes per user
// Joining a group, not creating one: Discover has a Join button per row. Capped because every join
// notifies the group's owner.
const joinGroupLimiter = buildRateLimiter(joinGroupLimitReachedMessage, 30, 60, getUserOrIpKey); // 30 per hour per user
// The list that opens after `@` asks again as someone types, so one tag is several requests.
const mentionSuggestionsLimiter = buildRateLimiter(mentionSuggestionsLimitReachedMessage, 120, 1, getUserOrIpKey); // 120 per minute per user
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
    joinGroupLimiter,
    mentionSuggestionsLimiter,
    subscribeAttemptLimiter,
    unsubscribeAttemptLimiter,
    iosInterestLimiter,
    emailPrecheckLimiter,
    handoffMintLimiter,
    pactMessageLimiter,
};
