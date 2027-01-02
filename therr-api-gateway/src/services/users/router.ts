import express from 'express';
import jwt from 'jsonwebtoken';
import { body, param } from 'express-validator';
import { AccessLevels } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import * as globalConfig from '../../../../global-config';
import authenticateOptional from '../../middleware/authenticateOptional';
import authenticateSnsMessage from '../../middleware/authenticateSnsMessage';
import handleServiceRequest from '../../middleware/handleServiceRequest';
import {
    blacklistToken,
    getRefreshTokenUserId,
    invalidateApiKeyCache,
    retireRotatedRefreshToken,
    revokeAllUserRefreshTokens,
    revokeRefreshToken,
    revokeUserBrandRefreshTokens,
    setMinTokenVersion,
    storeRefreshToken,
} from '../../store/redisClient';
import { validate } from '../../validation';
import {
    authenticateUserValidation,
    authenticateUserTokenValidation,
} from './validation/auth';
import {
    createRewardsRequestValidation,
} from './validation/rewards';
import {
    blockUserValidation,
    changePasswordValidation,
    createUserValidation,
    deleteUserValidation,
    forgotPasswordValidation,
    reportUserValidation,
    resendVerificationValidation,
    mentionSuggestionsValidation,
    searchUsersValidation,
    sendUserPushDiagnosticsTestValidation,
    updateUserValidation,
    verifyUserAccountValidation,
} from './validation/users';
import {
    createUserConnectionValidation,
    inviteConnectionsValidation,
    updateUserConnectionTypeValidation,
    updateUserConnectionValidation,
} from './validation/userConnections';
import {
    sendFeedbackValidation,
    subscribersSignupValidation,
    iosInterestClickValidation,
} from './validation/subscribers';
import { recordPushOpenValidation, updateNotificationValidation } from './validation/notifications';
import {
    createDropValidation,
    dropIdValidation,
    openDropValidation,
} from './validation/drops';
import {
    feedbackAttemptLimiter,
    forgotPasswordLimiter,
    loginAttemptLimiter,
    refreshTokenLimiter,
    registerAttemptLimiter,
    resendVerificationLimiter,
    rewardRequestAttemptLimiter,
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
} from './limitation/auth';
import { createApiKeyValidation, revokeApiKeyValidation } from './validation/apiKeys';
import { createCheckoutSessionValidation } from './validation/payments';
import { createUpdateSocialSyncsValidation } from './validation/socialSyncs';
import {
    createThoughtValidation,
    getThoughtDetailsValidation,
    searchThoughtsValidation,
    deleteThoughtsValidation,
} from './validation/thoughts';
import CacheStore from '../../store';
import authorize, { AccessCheckType } from '../../middleware/authorize';
import { apiKeyCreateLimiter } from './limitation/apiKeys';
import authenticateUnsubscribe from '../../middleware/authenticateUnsubscribe';

const usersServiceRouter = express.Router();

// API Keys (management - requires JWT auth)
usersServiceRouter.post('/api-keys', apiKeyCreateLimiter, createApiKeyValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.get('/api-keys', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

usersServiceRouter.delete('/api-keys/:id', revokeApiKeyValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'delete',
}, (response) => {
    // Invalidate cached API key context on revocation
    if (response?.keyPrefix) {
        invalidateApiKeyCache(response.keyPrefix);
    }
}));

usersServiceRouter.delete('/api-keys', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'delete',
}, (response) => {
    // Invalidate all cached API key contexts on bulk revocation
    if (response?.revokedKeyPrefixes?.length) {
        response.revokedKeyPrefixes.forEach((prefix) => invalidateApiKeyCache(prefix));
    }
}));

// Achievements
usersServiceRouter.get('/users/achievements', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

// Open to signed-out callers (config/unauthenticatedPaths.ts), so `authenticate` never runs here. Optional auth
// tells users-service who is asking: connections see badges that strangers don't.
usersServiceRouter.get('/users/achievements/:userId/public', authenticateOptional, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

usersServiceRouter.post('/users/achievements/:id/claim', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// Leaderboards
usersServiceRouter.get('/users/leaderboards', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
// Dismissing an end-of-period placement (the celebration screen or the inline card).
// `periodStart` (YYYY-MM-DD, the Monday of the week) is the period id.
usersServiceRouter.post('/users/leaderboards/periods/:periodStart/acknowledge', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
// The app was opened. The users-service caps how many opens a day earn XP.
usersServiceRouter.post('/users/leaderboards/app-opens', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

/**
 * A password change answers with new tokens for the device that made it, minted at the user's new
 * token version. So does an SSO sign-in that resets an account whose e-mail nobody had proven.
 * Recording that version lets `authenticate` refuse every older access token now, rather than when it
 * expires. Responses without an idToken (any other profile update) are skipped.
 */
const recordPasswordChangeRevocation = (responseData) => {
    try {
        if (responseData?.idToken) {
            const decoded = jwt.decode(responseData.idToken) as { id?: string; tv?: number } | null;
            if (decoded?.id && decoded.tv) {
                setMinTokenVersion(decoded.id, decoded.tv);
            }
        }
    } catch (err) {
        // Non-critical: the refresh-time check in users-service still ends the old sessions
        logSpan({
            level: 'error',
            messageOrigin: 'API_GATEWAY_USERS_ROUTER',
            messages: ['Failed to record token version after password change'],
            traceArgs: { 'error.message': err instanceof Error ? err.message : String(err) },
        });
    }
};

/**
 * Records a refresh token users-service just minted, so per-device logout can revoke it (#3378).
 * users-service stamps every refresh token `trk`, which promises that the gateway recorded it, so
 * every route whose response carries a `refreshToken` must call this. Fail-open: a failure here
 * must never block a sign-in.
 */
export const trackIssuedRefreshToken = (responseData: any) => {
    try {
        if (responseData?.refreshToken) {
            const decoded = jwt.decode(responseData.refreshToken) as { jti?: string; id?: string; exp?: number; brand?: string } | null;
            if (decoded?.jti && decoded?.id && decoded?.exp) {
                const ttl = decoded.exp - Math.floor(Date.now() / 1000);
                if (ttl > 0) {
                    storeRefreshToken(decoded.id, decoded.jti, ttl, decoded.brand);
                }
            }
        }
    } catch (err) {
        // Non-critical: don't block login
    }
};

/**
 * For a response that may carry fresh tokens and end every older session: a password change, or a
 * sign-in (see recordPasswordChangeRevocation). Its refresh token is recorded like any login's.
 */
export const recordNewSession = (responseData) => {
    recordPasswordChangeRevocation(responseData);
    trackIssuedRefreshToken(responseData);
};

/**
 * Off until production Redis keeps its keys across a restart: it has no persistent volume today, so
 * enforcing would sign out every stamped session whenever the Redis pod restarts. While off, a refresh
 * that would have been refused is only logged, which is the read-out for turning it on.
 */
const isRefreshRevocationEnforced = () => process.env.REFRESH_TOKEN_REVOCATION_ENFORCED === 'true';

/**
 * True when a refresh token is one the gateway recorded (`trk`) and its key is gone, which means a
 * logout revoked it (or its rotation grace ran out). Tokens without the stamp predate tracking and
 * are never refused here. A Redis error counts as not revoked: this must never fail closed on an
 * outage. Signature and expiry are still checked by users-service.
 */
export const isTrackedRefreshTokenRevoked = async (refreshToken?: string): Promise<boolean> => {
    if (!refreshToken || typeof refreshToken !== 'string') return false;
    const decoded = jwt.decode(refreshToken) as { jti?: string; id?: string; brand?: string; trk?: number } | null;
    if (!decoded?.trk || !decoded.jti || !decoded.id) return false;

    try {
        const storedUserId = await getRefreshTokenUserId(decoded.jti, { brand: decoded.brand, userId: decoded.id });
        return storedUserId === null;
    } catch (err) {
        return false;
    }
};

/**
 * Refuses a revoked refresh token with 401, which the mobile interceptor answers by signing the
 * device out. Only while REFRESH_TOKEN_REVOCATION_ENFORCED is on; otherwise logs and lets it through.
 */
export const refuseRevokedRefreshToken = async (req, res, next) => {
    let isRevoked = false;
    try {
        isRevoked = await isTrackedRefreshTokenRevoked(req.body?.refreshToken);
    } catch (err) {
        isRevoked = false;
    }
    if (!isRevoked) {
        return next();
    }

    const isEnforced = isRefreshRevocationEnforced();
    logSpan({
        level: 'info',
        messageOrigin: 'API_GATEWAY_USERS_ROUTER',
        messages: [isEnforced ? 'Refused a revoked refresh token' : 'Would refuse a revoked refresh token (enforcement off)'],
        traceArgs: {
            'refreshToken.revoked': true,
            'refreshToken.enforced': isEnforced,
        },
    });
    if (!isEnforced) {
        return next();
    }
    return res.status(401).send({ statusCode: 401, message: 'Refresh token has been revoked' });
};

// Auth
// Optional auth when already logged in and using oauth2 providers
usersServiceRouter.post('/auth', authenticateOptional, loginAttemptLimiter, authenticateUserValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}, recordNewSession));

/**
 * A `scope=all` logout bumps the user's token version in users-service, which answers with the new
 * version. Recording it lets `authenticate` refuse every older access token now, on every device,
 * rather than when each expires. Only runs on a successful response, so a failed bump can never
 * leave a minimum version that the user's next login would be minted below.
 */
export const recordLogoutEverywhereRevocation = (responseData) => {
    try {
        if (responseData?.userId && responseData.tokenVersion > 0) {
            setMinTokenVersion(responseData.userId, Number(responseData.tokenVersion));
        }
    } catch (err) {
        // Non-critical: the refresh-time check in users-service still ends the old sessions
        logSpan({
            level: 'error',
            messageOrigin: 'API_GATEWAY_USERS_ROUTER',
            messages: ['Failed to record token version after logout everywhere'],
            traceArgs: { 'error.message': err instanceof Error ? err.message : String(err) },
        });
    }
};

/**
 * Deactivating an account ends every session (#3880): users-service bumps the token version and answers
 * `PUT /users/:id` with the updated row. Recording that version refuses the older access tokens now, in
 * both apps. A save on an active account records nothing.
 */
export const recordDeactivationRevocation = (responseData) => {
    if (responseData?.settingsIsAccountSoftDeleted === true) {
        recordLogoutEverywhereRevocation({ userId: responseData.id, tokenVersion: responseData.tokenVersion });
    }
};

// No body validation: the access token says who is logging out. Requiring `userName` refused everyone who
// has none yet (an SSO sign-up that logs out before finishing the profile) and left their tokens live (#3378).
usersServiceRouter.post('/auth/logout', async (req, res, next) => {
    // Blacklist the current access token on server-side logout
    try {
        const token = req.headers.authorization?.split(' ')[1];
        if (token) {
            const decoded = jwt.decode(token) as { jti?: string; exp?: number; id?: string; brand?: string; rjti?: string } | null;
            if (decoded?.jti && decoded?.exp) {
                const remainingTtl = decoded.exp - Math.floor(Date.now() / 1000);
                // Not for `scope=all`: users-service can still refuse or fail, and the app then keeps this
                // device signed in and offers a retry, which a blacklisted token could never complete.
                // When it succeeds, recordLogoutEverywhereRevocation refuses this token with all the others.
                if (remainingTtl > 0 && req.body?.scope !== 'all') {
                    await blacklistToken(decoded.jti, remainingTtl);
                }
                // Refresh-token revocation scope:
                //  - default, access token carries `rjti` (#3378): revoke only this device's refresh token,
                //    the one minted beside this access token. The user's other devices stay signed in.
                //  - default, no `rjti` (minted before it existed): per-brand, so logging out of one app
                //    does NOT log a user out of sister apps.
                //  - opt-in `scope=all`: revoke every refresh token for this user across all brands.
                //  - legacy tokens (no `brand` claim): fall back to the legacy "all" behavior so existing
                //    sessions continue to receive the safer cascade until they refresh into branded tokens.
                if (decoded.id) {
                    if (req.body?.scope === 'all' || !decoded.brand) {
                        await revokeAllUserRefreshTokens(decoded.id);
                    } else if (decoded.rjti) {
                        await revokeRefreshToken(decoded.rjti, { brand: decoded.brand, userId: decoded.id });
                    } else {
                        await revokeUserBrandRefreshTokens(decoded.id, decoded.brand);
                    }
                }
            }
        }
    } catch (err) {
        // Log but don't block logout if blacklisting fails
        logSpan({
            level: 'error',
            messageOrigin: 'API_GATEWAY_USERS_ROUTER',
            messages: ['Failed to blacklist token on logout'],
            traceArgs: { 'error.message': err instanceof Error ? err.message : String(err) },
        });
    }
    return next();
}, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}, recordLogoutEverywhereRevocation));

usersServiceRouter.post('/auth/user-token/validate', authenticateUserTokenValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.post('/auth/token/refresh', refreshTokenLimiter, refuseRevokedRefreshToken, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}, (responseData, reqBody) => {
    // Server-side refresh token rotation tracking (fail-open)
    try {
        // Retire the old refresh token after a short grace window rather than at once, so a retry
        // with it (a lost response, two refreshes racing) still succeeds.
        if (reqBody?.refreshToken) {
            const oldDecoded = jwt.decode(reqBody.refreshToken) as { jti?: string; id?: string; brand?: string } | null;
            if (oldDecoded?.jti) {
                retireRotatedRefreshToken(oldDecoded.jti, { brand: oldDecoded.brand, userId: oldDecoded.id });
            }
        }
        trackIssuedRefreshToken(responseData);
    } catch (err) {
        // Non-critical: log but don't block the refresh response
        logSpan({
            level: 'error',
            messageOrigin: 'API_GATEWAY_USERS_ROUTER',
            messages: ['Failed to track refresh token rotation'],
            traceArgs: { 'error.message': err instanceof Error ? err.message : String(err) },
        });
    }
}));

// Email pre-check for multi-app login UX. Always returns 200 with a generic shape to avoid
// account enumeration. Rate-limited per IP.
usersServiceRouter.post('/auth/email-precheck', emailPrecheckLimiter, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// Cross-app handoff. Mint and cancel require an authenticated session (the user is signed in to
// the source app). Redeem is unauthed because the short-lived single-use code IS the credential;
// it is exchanged for a fresh idToken+refreshToken stamped with the target brand.
usersServiceRouter.post('/auth/handoff/mint', handoffMintLimiter, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.post('/auth/handoff/redeem', loginAttemptLimiter, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}, trackIssuedRefreshToken)); // A successful handoff is a fresh login

usersServiceRouter.post('/auth/handoff/cancel', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// Rewards
usersServiceRouter.post('/rewards', rewardRequestAttemptLimiter, createRewardsRequestValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.get('/rewards/exchange-rate', validate, async (req, res, next) => {
    const cachedExchangeRate = await CacheStore.usersService.getExchangeRate();

    if (cachedExchangeRate) {
        return res.status(200).send({ exchangeRate: cachedExchangeRate, cached: true });
    }

    return next();
}, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}, (response) => CacheStore.usersService.setExchangeRate(response.exchangeRate)));

// Interests / User Interests
// Public: a signed-out install must still learn that it is too old to use. Reads only
// `x-app-version` / `x-app-os` / `x-brand-variation`; see users-service utilities/appVersionPolicy.ts.
usersServiceRouter.get('/app-version/policy', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

usersServiceRouter.get('/interests', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/users/interests/me', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/users/interests/me', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// Payments
// Both checkout routes use authenticateOptional and are exempted from `authenticate` in
// config/unauthenticatedPaths.ts. Buy-then-register is a supported path, so the buyer may
// hold no session either when starting checkout or when Stripe returns them to
// /payment-complete. Optional (not absent) auth so a signed-in buyer still arrives with
// x-userid, which both handlers prefer over the session's billing email.
//
// Registered before the `:id` route below — Express matches in registration
// order, and `sessions` would otherwise be read as an id.
usersServiceRouter.post('/payments/checkout/sessions', authenticateOptional, createCheckoutSessionValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.post('/payments/checkout/sessions/:id', authenticateOptional, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.post('/payments/customer-portal/sessions', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.post('/payments/webhook', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// Connections - order matters here for route matching
usersServiceRouter.post('/users/connections', userConnectionLimiter, createUserConnectionValidation, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// Bulk invite sends email/SMS to arbitrary external contacts — the clearest
// spam vector. With phone verification now deferred (users can reach
// EMAIL_VERIFIED with just a username), gate bulk invites on MOBILE_VERIFIED so
// only phone-verified accounts can fan out invitations. Single connection
// requests (/users/connections) remain ungated as a core social action.
//
// `authorize` runs before the limiter so a refusal for an unverified phone does not use up an invite:
// someone who verifies and retries straight away must not be met with a 429 (#3633).
usersServiceRouter.post('/users/connections/multi-invite', authorize(
    {
        type: AccessCheckType.ALL,
        levels: [AccessLevels.MOBILE_VERIFIED],
    },
), multiInviteLimiter, inviteConnectionsValidation, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// NOTE: Override size limit
usersServiceRouter.post('/users/connections/find-people', express.json({
    limit: '1000kb',
}), findPeopleLimiter, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.get('/users/connections/:requestingUserId', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

usersServiceRouter.get('/users/connections', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

usersServiceRouter.put('/users/connections', updateUserConnectionValidation, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));

usersServiceRouter.put('/users/connections/type', updateUserConnectionTypeValidation, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));

// Users
// A phone-first sign-up can answer with a session (`shouldStartSession`), so record its refresh token
usersServiceRouter.post('/users', registerAttemptLimiter, createUserValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}, trackIssuedRefreshToken));

// NOTE: `POST /users/:id` is deliberately registered at the BOTTOM of this file,
// after every literal `POST /users/<name>` route. Express matches in registration
// order, so registering it here would shadow /users/search, /users/forgot-password,
// etc. -- the param route matches first, `id` fails isUUID(4), and `validate`
// returns a 400 that looks like a client bug rather than a routing bug.

usersServiceRouter.get('/users/me', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

// The people the caller has blocked. Before '/users/:id', which would refuse "blocked" as an id.
usersServiceRouter.get('/users/blocked', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

// Push-delivery diagnostics. Declared before '/users/:id' so the more specific
// path is matched first, and gated to SUPER_ADMIN — it reports another user's
// device-registration state. See docs/PUSH_NOTIFICATIONS_DEBUGGING.md.
usersServiceRouter.get('/users/:id/push-diagnostics', authorize(
    {
        type: AccessCheckType.ALL,
        levels: [
            AccessLevels.SUPER_ADMIN,
        ],
    },
), handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

// Sends a real push by user id — resolves the device token server-side so
// verifying delivery never requires reading an FCM token off a handset.
usersServiceRouter.post('/users/:id/push-diagnostics/send-test', authorize(
    {
        type: AccessCheckType.ALL,
        levels: [
            AccessLevels.SUPER_ADMIN,
        ],
    },
), sendUserPushDiagnosticsTestValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.get('/users/by-phone/:phoneNumber', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

usersServiceRouter.get('/users/by-username/:userName', authenticateOptional, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

// PUBLIC: resolve a magic invite-link token to pre-fill signup data (pre-auth)
usersServiceRouter.get('/users/invites/:token', emailPrecheckLimiter, [param('token').exists().isUUID(4)], validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

usersServiceRouter.put('/users/:id/block', blockUserValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));

usersServiceRouter.put('/users/:id/unblock', blockUserValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));

usersServiceRouter.put('/users/:id/report', reportUserValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));

// `validate` is what turns the chain above into a 400 -- without it express-validator
// collects the errors and nothing ever reads them. Latent until 2026-08-14, because the
// route was shadowed by `PUT /users/:id` and never ran; un-shadowing it made the missing
// check live, so it is fixed here rather than left as the one route in this file that
// declares a body contract it does not enforce.
usersServiceRouter.put('/users/change-password', changePasswordValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}, recordNewSession));

usersServiceRouter.delete('/users/:id', deleteUserValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'delete',
}));

// People to suggest after `@`, by where the text is being written
usersServiceRouter.get('/users/mention-suggestions', mentionSuggestionsLimiter, mentionSuggestionsValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

usersServiceRouter.post('/users/search', searchUsersValidation, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.post('/users/search-pairings', searchUsersValidation, authorize(
    {
        type: AccessCheckType.ANY,
        levels: [
            // AccessLevels.DASHBOARD_SUBSCRIBER_BASIC, - pairings not included for this pricing package
            AccessLevels.DASHBOARD_SUBSCRIBER_PREMIUM,
            AccessLevels.DASHBOARD_SUBSCRIBER_PRO,
            AccessLevels.DASHBOARD_SUBSCRIBER_AGENCY,
        ],
    },
), handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.post('/users/forgot-password', forgotPasswordLimiter, forgotPasswordValidation, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.post('/users/verify/resend', resendVerificationLimiter, resendVerificationValidation, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// Verification auto-logs the user in, so its refresh token is recorded like a login's (#3378)
usersServiceRouter.post('/users/verify/:token', verifyUserAccountValidation, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}, trackIssuedRefreshToken));

// UserGroups
usersServiceRouter.get('/users-groups', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

usersServiceRouter.get('/users-groups/:id', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

usersServiceRouter.post('/users-groups', joinGroupLimiter, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.put('/users-groups/:id', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));

usersServiceRouter.delete('/users-groups/:id', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'delete',
}));

// Notifications
// There is no POST /users/notifications here on purpose. The body names the recipient, the sender and
// the text, so any signed-in person could write into anyone's list. Our own services create
// notifications by calling users-service directly.

// A tap on a push sent through the notification queue. Fire-and-forget from the device;
// see users-service recordPushOpen.
usersServiceRouter.post('/users/notifications/push-opens', recordPushOpenValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.get('/users/notifications/:notificationId', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

usersServiceRouter.get('/users/notifications', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

usersServiceRouter.put('/users/notifications/:notificationId', updateNotificationValidation, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));

// Social Sync
usersServiceRouter.post('/social-sync', createUpdateSocialSyncsValidation, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
// The four oauth2 callback routes must precede '/social-sync/:userId' -- they are
// literal siblings on the same method, and the param route matched all four first.
usersServiceRouter.get('/social-sync/oauth2-facebook', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/social-sync/oauth2-dashboard-facebook', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/social-sync/oauth2-instagram', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/social-sync/oauth2-tiktok', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/social-sync/:userId', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

// Subscribers
usersServiceRouter.post('/subscribers/send-feedback', authenticateOptional, feedbackAttemptLimiter, sendFeedbackValidation, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// `validate` was missing here, which made the isEmail() check in subscribersSignupValidation
// decorative: express-validator sanitizers mutate req.body in the chain itself, so the
// normalizeEmail() half always applied, but nothing read validationResult() and a malformed
// address was proxied through and inserted. The iOS waitlist dialogs on the two landing pages
// are a second writer to this endpoint and the table is the demand record, so the declared
// validation is now actually enforced.
usersServiceRouter.post('/subscribers/signup', subscribeAttemptLimiter, subscribersSignupValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// The iOS waitlist dialogs on habits.therr.com and www.therr.com post each opening here, beside
// GA4's ios_interest_click, which misses most of them (#3542). No auth and no personal data.
usersServiceRouter.post('/subscribers/ios-interest', iosInterestLimiter, iosInterestClickValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.post('/subscribers/unsubscribe', authenticateUnsubscribe, unsubscribeAttemptLimiter, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.get('/subscribers/preferences', authenticateUnsubscribe, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

// Thoughts
usersServiceRouter.post('/thoughts', createThoughtValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.post('/thoughts/:thoughtId/details', getThoughtDetailsValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.post('/thoughts/search', searchThoughtsValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

usersServiceRouter.delete('/thoughts', deleteThoughtsValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'delete',
}));

// User Organizations
usersServiceRouter.get('/users/organizations', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

// User Metrics
usersServiceRouter.get('/metrics/:contentUserId', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

// Emails
// Public, so the SNS signature is the only thing separating AWS from anyone else
usersServiceRouter.post('/emails/bounced', authenticateSnsMessage, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// HABITS — Habit Goals
usersServiceRouter.get('/habits/goals/templates', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/goals/public', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/goals/search', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/habits/goals', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.get('/habits/goals', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/goals/:id', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.put('/habits/goals/:id', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));

// HABITS — Pacts
usersServiceRouter.get('/habits/pacts/active', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/pacts/invites', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
// HABITS — Open pacts. Registered before '/habits/pacts/:id', which would otherwise read "open" as an id.
usersServiceRouter.get('/habits/pacts/open', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
// HABITS — Pact buddies: "pair me with someone on this habit". Also before '/habits/pacts/:id'.
// Bodies are validated in users-service (handlers/pactBuddies.ts).
usersServiceRouter.get('/habits/pacts/buddies', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/habits/pacts/buddies', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.delete('/habits/pacts/buddies/:requestId', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'delete',
}));
usersServiceRouter.get('/habits/pacts/:id', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/pacts', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/habits/pacts/bulk-invite', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.post('/habits/pacts/claim', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.post('/habits/pacts', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.put('/habits/pacts/:id/accept', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.put('/habits/pacts/:id/decline', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.put('/habits/pacts/:id/abandon', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.put('/habits/pacts/:id/complete', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.put('/habits/pacts/:id/renew', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.put('/habits/pacts/:id/continue-solo', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
// HABITS — the caller's own charity pledge on a pact. The body ({ amount, charityKey }) is
// validated in users-service against the shared `getPledgeInputError`, so the curated charity
// list has one definition rather than a second copy in a validator here.
usersServiceRouter.put('/habits/pacts/:id/pledge', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.delete('/habits/pacts/:id/pledge', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'delete',
}));
usersServiceRouter.put('/habits/pacts/:id/pledge/honour', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
// HABITS — Open pacts: the creator opens a pact to join requests and answers them; anyone
// else may ask to join an open one. Bodies are validated in users-service.
usersServiceRouter.put('/habits/pacts/:id/open', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.get('/habits/pacts/:id/join-requests', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/habits/pacts/:id/join-requests', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.delete('/habits/pacts/:id/join-requests/mine', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'delete',
}));
usersServiceRouter.put('/habits/pacts/:id/join-requests/:requestId/approve', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.put('/habits/pacts/:id/join-requests/:requestId/decline', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
// HABITS — Pact members (add/remove people from an existing pact)
usersServiceRouter.post('/habits/pacts/:id/members', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
// HABITS — a pact seat behind a share link, redeemed through '/habits/pacts/claim'.
usersServiceRouter.post('/habits/pacts/:id/link-seat', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.delete('/habits/pacts/:id/members/:userId', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'delete',
}));
// HABITS — the host hands the pact to another member (body: { userId }).
usersServiceRouter.put('/habits/pacts/:id/host', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
// The nudge route existed in the service, in PactsService and in the mobile
// PactsList screen, but was never registered here — so every "nudge" a user
// sent died at the gateway with nothing in the UI to say so.
usersServiceRouter.put('/habits/pacts/:id/nudge', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.delete('/habits/pacts/:id', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'delete',
}));

// HABITS — Pact Activities (sub-resource of pacts)
usersServiceRouter.get('/habits/pacts/:pactId/activities', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/habits/pacts/:pactId/activities', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// HABITS — Pact chat (docs/niche-sub-apps/habits/HABITS_PACT_CHAT_DESIGN.md). Members only;
// bodies are validated in users-service, which owns the membership check.
usersServiceRouter.get('/habits/pacts/:pactId/chat', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/habits/pacts/:pactId/chat/messages', pactMessageLimiter, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.put('/habits/pacts/:pactId/chat/read', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.put('/habits/pacts/:pactId/chat/reactions', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.put('/habits/pacts/:pactId/chat/messages/:messageId/report', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.put('/habits/pacts/:pactId/chat/mute', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));

// HABITS — Check-ins
usersServiceRouter.get('/habits/checkins/today', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/checkins/range', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/checkins/pact/:pactId', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
// Registered before `/habits/checkins/:id` so the two-segment path is matched
// by its own route rather than falling through the enumerated list to a 404.
// The gateway proxies only routes it names explicitly -- there is no wildcard --
// so a users-service route with no entry here is unreachable in production even
// though it exists, tests green, and shows in the diff.
usersServiceRouter.get('/habits/checkins/:id/proofs', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/checkins/:id', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/habits/checkins', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
// Promote a check-in's proof photo to a public post (main.thoughts)
usersServiceRouter.post('/habits/checkins/:id/share', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.put('/habits/checkins/:id/skip', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.put('/habits/checkins/:id', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.delete('/habits/checkins/:id', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'delete',
}));

// HABITS — Daily streak (app-level, across all habits; distinct from the per-habit streaks
// below). `/evaluate-all` is deliberately NOT registered here: it is the internal scheduled
// pass and must stay unreachable from the public internet.
usersServiceRouter.get('/habits/daily-streak/me', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/daily-streak/me/calendar', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/habits/daily-streak/me/celebrated', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// HABITS — Buddy Quest, the habit buddy's mini game. A won game pays one bonus point, at most
// once per local day (the server picks the day); the game itself runs on the device.
usersServiceRouter.post('/habits/buddy-quest/me/completed', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// HABITS — Weekly recap. Read-only view over the daily-streak ledger for one
// Monday–Sunday week; `weekStart` and `timeZone` ride along as query params.
usersServiceRouter.get('/habits/weekly-recap/me', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

// HABITS — Streaks
usersServiceRouter.get('/habits/streaks/active', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/streaks/milestones', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/streaks/habit/:habitGoalId', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/streaks/pact/:pactId', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/streaks/:id/history', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/streaks/:id', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/streaks', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.put('/habits/streaks/:id/grace', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
// Plus Streak Shield repair: 402 for free accounts (never 401/403 — the mobile interceptor logs out on those).
usersServiceRouter.post('/habits/streaks/:id/repair', [param('id').isUUID()], validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// HABITS — Tracked habits (including solo/personal habits)
// `eligibility` before any `:id` sibling; assertNoShadowedRoutes fails the boot
// if that ordering regresses.
usersServiceRouter.get('/habits/user-habits/eligibility', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/habits/user-habits', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/habits/user-habits', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.put('/habits/user-habits/:id/archive', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.put('/habits/user-habits/:id/restore', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.put('/habits/user-habits/:id/continue-solo', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
// Pause / resume. `timeZone` is the device zone, used only when the user has no saved one, to
// decide which local day the pause starts or ends on.
usersServiceRouter.put('/habits/user-habits/:id/pause', [
    body('timeZone').optional({ nullable: true }).isString().isLength({ max: 64 }),
], validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.put('/habits/user-habits/:id/resume', [
    body('timeZone').optional({ nullable: true }).isString().isLength({ max: 64 }),
], validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.put('/habits/user-habits/:id/notification-preferences', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
// A completed share of the invite link counts as one invite toward keeping the solo-grace habit (#3267).
usersServiceRouter.post('/habits/user-habits/:id/invite-shared', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// HABITS — Lifetime founder purchase (Google Play Billing)
usersServiceRouter.get('/habits/lifetime', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/habits/lifetime/verify', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// HABITS — Join-by-link challenges. Literal paths before `:id` siblings.
usersServiceRouter.post('/habits/challenges', [
    body('habitGoalId').isUUID(),
    body('durationDays').optional().isInt({ min: 1, max: 365 }),
    body('title').optional({ nullable: true }).isString().isLength({ max: 100 }),
], validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.get('/habits/challenges/mine', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
// PUBLIC (see config/unauthenticatedPaths.ts): the share link's page, before signup.
usersServiceRouter.get('/habits/challenges/by-token/:token', authenticateOptional, [
    param('token').matches(/^[A-Za-z0-9]{12}$/),
], validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/habits/challenges/by-token/:token/join', [
    param('token').matches(/^[A-Za-z0-9]{12}$/),
], validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.post('/habits/challenges/:id/leave', [param('id').isUUID()], validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.post('/habits/challenges/:id/cancel', [param('id').isUUID()], validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// HABITS — Founder unlock earned by bringing active friends (progress only; granted on check-in)
usersServiceRouter.get('/habits/referral-reward', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

// HABITS — Premium subscription ($6.99/month, Google Play Billing)
usersServiceRouter.get('/habits/premium', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/habits/premium/verify', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
// PUBLIC (see config/unauthenticatedPaths.ts): Google Play RTDN via Pub/Sub push. The
// users-service handler verifies the push's Google-signed OIDC token and re-reads every
// purchase from Play, so reaching it grants nothing.
usersServiceRouter.post('/habits/billing/rtdn', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

// HABITS — Journal
usersServiceRouter.get('/habits/journal', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/habits/journal', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.put('/habits/journal/:id', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}));
usersServiceRouter.delete('/habits/journal/:id', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'delete',
}));

// DROPS — a note or photo left at a place for one connection (docs/DROPS.md)
usersServiceRouter.get('/drops/received', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/drops/sent', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.get('/drops/:id', dropIdValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));
usersServiceRouter.post('/drops', createDropValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.post('/drops/:id/open', openDropValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));
usersServiceRouter.delete('/drops/:id', dropIdValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'delete',
}));

// Catch-all `/users/:id` param routes -- MUST stay last, one per method. Any
// literal `/users/<name>` route registered below this line is shadowed by its
// same-method catch-all and rejected with a 400 that reads like a client bug.
//
// GET and PUT were moved down here on 2026-08-14; before that they sat with the
// rest of the /users block and were silently swallowing four literal routes:
// GET /users/notifications, GET /users/organizations, PUT /users/change-password.
// `assertNoShadowedRoutes` (src/utilities/routeOrdering.ts) now fails the boot
// if this ordering regresses, so this comment is enforced rather than advisory.
usersServiceRouter.get('/users/:id', authenticateOptional, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'get',
}));

usersServiceRouter.put('/users/:id', updateUserValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'put',
}, (responseData) => {
    recordNewSession(responseData);
    recordDeactivationRevocation(responseData);
}));

usersServiceRouter.post('/users/:id', [param('id').exists().isUUID(4)], validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}`,
    method: 'post',
}));

export default usersServiceRouter;
