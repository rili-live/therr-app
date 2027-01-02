import { randomBytes } from 'crypto';
import { RequestHandler } from 'express';
import * as bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import {
    AccessLevels, BrandVariations, ErrorCodes, MetricNames, OAuthIntegrationProviders, hasValidStandardClaims,
} from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import normalizePhoneNumber from 'therr-js-utilities/normalize-phone-number';
import { parseHeaders } from 'therr-js-utilities/http';
import normalizeEmail from 'normalize-email';
import handleHttpError from '../utilities/handleHttpError';
import Store from '../store';
import { createUserToken, createRefreshToken, getTokenVersion } from '../utilities/userHelpers';
import translate from '../utilities/translator';
import { redactUserCreds, shouldPayClaimedInviteRegistrationXp, validateCredentials } from './helpers/user';
import { awardLeaderboardPoints } from './helpers/leaderboards';
import { LeaderboardXpValues } from '../utilities/leaderboardHelpers';
import { applyCheckoutSessionAccessLevels } from './helpers/checkoutSessionAccessLevels';
import recordFunnelMetric from '../utilities/recordFunnelMetric';
import { acceptInvitesOnFirstLogin } from './helpers/inviteAcceptance';
import TherrEventEmitter from '../api/TherrEventEmitter';
import decryptIntegrationsAccess from '../utilities/decryptIntegrationsAccess';
import { shouldRecordBrandLastSeen } from '../utilities/brandLastSeen';
import {
    mintHandoffCode,
    redeemHandoffCode,
    cancelHandoffCode,
} from '../store/redisClient';

// Multi-app brand check. Used to gate writes to user.brandVariations on login (so a malicious
// x-brand-variation header can't pollute the JSONB array) and to validate handoff endpoints'
// targetBrand / requestedBrand inputs.
const isKnownBrand = (brand: any): boolean => typeof brand === 'string'
    && (Object.values(BrandVariations) as string[]).includes(brand);

// As shown to the person signing in
const SSO_PROVIDER_NAMES: { [ssoProvider: string]: string } = {
    apple: 'Apple',
    'facebook-instagram': 'Facebook',
    google: 'Google',
};

// calling normalizeEmail on a userName will have no change
const userNameOrEmailOrPhone = (user) => normalizeEmail(user.userName?.trim() || user.userEmail?.trim() || user.email?.trim()?.replace(/\s/g, '') || '')
    || normalizePhoneNumber(
        user.userName?.trim()?.replace(/\s/g, '')
            || user.userEmail?.trim()?.replace(/\s/g, '')
            || user.phoneNumber?.trim()?.replace(/\s/g, '') || '',
    );

// Used to disguise customer info, but be consistent for same input string
const basicHash = (input: string) => {
    let hash = 0;
    let i;
    let chr;
    if (input.length === 0) return hash;
    for (i = 0; i < input.length; i += 1) {
        chr = input.charCodeAt(i);
        // eslint-disable-next-line no-bitwise
        hash = ((hash << 5) - hash) + chr;
        // eslint-disable-next-line no-bitwise
        hash |= 0; // Convert to 32bit integer
    }
    return hash;
};

/**
 * Everything that happens *after* a caller has proven who they are: mint the id/refresh
 * tokens, run the first-login side effects, bump the audit columns, and shape the response.
 *
 * Factored out of `login` so the passwordless phone flow (`loginWithVerifiedPhone` below) and
 * phone-first registration (`createUser`) produce a byte-identical session payload instead of a
 * near-copy that drifts. Credential
 * checking stays with the callers — this function assumes it has already happened.
 *
 * `userSearchResults` is the pre-auth DB lookup and may be empty (first-time SSO, where the
 * user row was created during validation); it is used only to reproduce the original
 * first-login heuristics and logging.
 */
const issueUserSession = async (req: any, res: any, {
    userDetails,
    userSearchResults,
    oauthResponseData,
    brandVariation,
    platform,
}: {
    userDetails: any;
    userSearchResults: any[];
    oauthResponseData?: any;
    brandVariation: string;
    platform: string;
}) => {
    const user = {
        ...userDetails,
        isSSO: !!req.body.isSSO,
        integrations: {
            ...decryptIntegrationsAccess(userDetails?.integrationsAccess),
        },
    };
    if (oauthResponseData?.access_token) {
        // TODO: Store access_tokens encrypted in DB (integrationsAccess) for fetching
        // TODO: Fetch stored access_tokens and return in integrations object
        const DEFAULT_60_DAYS_AS_SECONDS = 60 * 60 * 24 * 60; // 60 days
        user.integrations[OAuthIntegrationProviders.FACEBOOK] = {
            user_access_token: oauthResponseData.access_token,
            user_access_token_expires_at: Date.now() + ((oauthResponseData?.expires_in || DEFAULT_60_DAYS_AS_SECONDS) * 1000),
        };
    }
    const userNameEmailPhone = userNameOrEmailOrPhone(userDetails);

    const userEmail = userDetails.email?.trim() || ''; // DB response values should already be normalized
    const userPhone = userDetails.phoneNumber?.trim()?.replace(/\s/g, ''); // DB response values should already be normalized
    const userOrgs = await Store.userOrganizations.get({
        userId: user.id,
    }).catch((err) => {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: [err?.message, 'Failed to fetch user organizations for idToken'],
            traceArgs: {
                issue: '',
                port: process.env.USERS_SERVICE_API_PORT,
                'process.id': process.pid,
            },
        });
        return [];
    });

    const refreshTokenData = createRefreshToken(user.id, req.body.rememberMe, brandVariation, user.tokenVersion);
    const idToken = createUserToken(user, userOrgs, req.body.rememberMe, brandVariation, refreshTokenData.jti);
    const userHash = basicHash(userNameEmailPhone);

    logSpan({
        level: 'info',
        messageOrigin: 'API_SERVER',
        messages: ['user login success'],
        traceArgs: {
            'user.isSSO': req.body.isSSO,
            'user.loginCount': !userSearchResults?.length ? 1 : userSearchResults[0].loginCount,
            'user.hash': userHash,
            'user.id': userDetails.id,
        },
    });

    /**
     * Seed the user's content stream for the new session. Deferred via setImmediate so it
     * never delays the login response, and ungated (unlike the notifications-poll caller) so a
     * fresh session always re-seeds.
     *
     * `x-userid` is set explicitly rather than inherited from `req.headers`. Login is an
     * unauthenticated route — the gateway's `authenticateOptional` leaves the header empty on a
     * fresh sign-in, and `internalRestRequest` forwards it verbatim, so reactions-service's
     * `createOrUpdateMultiThoughtReactions` rejected the whole batch with a 401 that
     * `createReactions` caught and logged. The seed silently never happened. That header is
     * also the identity the reaction rows are written under, and what the distributor resolves
     * the user's content algorithm from, so it has to name the user who just authenticated.
     *
     * This runs here rather than at the lookup in `login` because that point precedes
     * `validateCredentials`: seeding there fired on failed attempts and let anyone trigger a
     * run for any account by submitting its email.
     */
    setImmediate(() => {
        TherrEventEmitter.runThoughtDistributorAlgorithm({
            ...req.headers,
            'x-userid': userDetails.id,
        }, [userDetails.id], 'createdAt', 10);
    });

    // Fire and forget — first-login invite redemption. Marks every
    // matching pending invite accepted, rewards each inviter, and
    // guarantees a COMPLETE userConnection between inviter and this
    // new user (the viral-loop contract: the friend you invited is
    // in your connections the moment they first sign in).
    if (!userSearchResults?.length || userSearchResults[0].loginCount < 2) {
        recordFunnelMetric(MetricNames.FUNNEL_USER_FIRST_LOGIN, userDetails.id, {
            brandVariation: brandVariation || '',
            platform: platform || '',
        });

        // An invitee's account was created as a placeholder by their inviter, with no registration
        // XP; this is the moment they register, so pay it now (#3101). Fire and forget, never throws.
        if (shouldPayClaimedInviteRegistrationXp(userDetails)) {
            awardLeaderboardPoints({
                ...req.headers,
                'x-userid': userDetails.id,
            }, LeaderboardXpValues.registration, 'registration (claimed invite)', { skipRankMilestones: true });
        }

        acceptInvitesOnFirstLogin(req.headers, {
            id: userDetails.id,
            email: userEmail ? normalizeEmail(userEmail.trim()) : undefined,
            phoneNumber: userPhone || undefined,
            firstName: userDetails.firstName,
            lastName: userDetails.lastName,
        }).catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: [err?.message, 'Failed to process first-login invite acceptance'],
                traceArgs: {
                    'user.id': userDetails.id,
                    port: process.env.USERS_SERVICE_API_PORT,
                    'process.id': process.pid,
                },
            });
        });
    }

    const updateArgs: any = {
        accessLevels: JSON.stringify([...new Set(user.accessLevels)]),
        loginCount: user.loginCount + 1,
        lastLoginAt: new Date(),
        integrationsAccess: user.integrations,
    };
    // Signing in is how a deactivated account comes back: the app says it can be reactivated at any
    // time, and has no other way to do it (#3849). Not a blocked one, which would become visible again.
    if (userDetails.settingsIsAccountSoftDeleted && !userDetails.isBlocked) {
        updateArgs.settingsIsAccountSoftDeleted = false;
    }

    // `billingEmail` is accepted from the login body and no client sends it today, so an
    // attacker was free to claim any address here. That matters because `payments.ts`
    // attributes an incoming Stripe checkout to an account via `getUserByEmail(billingEmail)`
    // and falls back to `user.billingEmail` when emailing receipts — claiming someone else's
    // address redirects their subscription and their billing mail.
    //
    // Own address: always allowed. Any other address: only if no other account already holds
    // it as either its login email or its billing email. The write is dropped rather than
    // failing the login, since a caller who never meant to set it should still get a session.
    if (req.body.billingEmail) {
        const requestedBillingEmail = normalizeEmail(`${req.body.billingEmail}`.trim());

        if (requestedBillingEmail === user.email) {
            updateArgs.billingEmail = requestedBillingEmail;
        } else {
            const conflictingUsers = await Store.users.getUserByConditions(
                { email: requestedBillingEmail },
                { billingEmail: requestedBillingEmail },
                undefined,
                ['id'],
            ).catch(() => [{ id: 'unknown' }]); // Fail closed: a lookup error must not grant the claim

            const conflict = conflictingUsers.find((u) => `${u.id}` !== `${user.id}`);

            if (conflict) {
                logSpan({
                    level: 'warn',
                    messageOrigin: 'API_SERVER',
                    messages: ['Rejected billingEmail claim already held by another account'],
                    traceArgs: {
                        'user.id': user.id,
                        'user.conflictingId': conflict.id,
                        port: process.env.USERS_SERVICE_API_PORT,
                        'process.id': process.pid,
                    },
                });
            } else {
                updateArgs.billingEmail = requestedBillingEmail;
            }
        }
    }

    return Store.users.updateUser(updateArgs, {
        id: user.id,
    }).then((userResponse) => {
        const finalUser = userResponse[0];
        // Remove credentials from object
        redactUserCreds(finalUser);
        // Track which apps a user actually uses. Fire-and-forget: a failure here
        // must not block the login response, but we want to log it for observability.
        // Skip DASHBOARD_THERR for non-business accounts so dashboard sign-ins don't
        // pollute consumer brand membership records.
        // Only track brands we recognize. Without this guard a malicious client could
        // submit `x-brand-variation: <anything>` to pollute the user's brandVariations
        // array (no SQL injection — it's parameterized — but it would let an attacker
        // grow the JSONB array unboundedly via repeated logins under different bogus
        // values, an integrity / DoS angle).
        const shouldTrackBrand = isKnownBrand(brandVariation)
            && !(brandVariation === BrandVariations.DASHBOARD_THERR && !finalUser?.isBusinessAccount);
        if (shouldTrackBrand) {
            Store.users.upsertBrandVariation(user.id, brandVariation).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Failed to upsert brandVariations on login'],
                    traceArgs: {
                        'user.id': user.id,
                        'brand.variation': brandVariation,
                    },
                });
            });
        }
        // TODO: Save, Encrypt, and return stored user integrations
        // const storedIntegrations = encryptIntegrationsAccess(access);
        return res.status(201).send({
            ...finalUser,
            idToken,
            refreshToken: refreshTokenData.token,
            integrations: user.integrations || {},
            rememberMe: req.body.rememberMe,
            userOrganizations: userOrgs,
        });
    });
};

// Authenticate user
const login: RequestHandler = (req: any, res: any) => {
    const {
        authorization: authHeader,
        locale,
        userId,
        whiteLabelOrigin,
        brandVariation,
        platform,
    } = parseHeaders(req.headers);

    // Sent by the dashboard when an existing account completes a Stripe checkout
    // (`PaymentComplete.tsx` redirects to `/login?paymentSessionId=`). Applied below, once
    // credentials have actually been proven — never off the unauthenticated lookup.
    const { paymentSessionId } = req.body;

    // NOTE: When a phone number is attached to more than one account, password login still
    // resolves to whichever row the OR-lookup returns first. The passwordless flow below
    // (`phoneAccountLookup` + `loginWithVerifiedPhone`) is the path that lets the user pick.
    const userNameEmailPhone = userNameOrEmailOrPhone(req.body);

    const userHash = userNameEmailPhone ? basicHash(userNameEmailPhone) : undefined;
    let getUsersPromise;

    /**
     * This ensures that already authenticated users associate any oauth2 integrations with their already logged in account.
     * It also prevents creating a new account if the oauth2 user's email does not match the logged in user's email
     */
    if (userId && authHeader) {
        // TODO: Test security concerns like a DDOS attack
        // We should verify the auth bearer token first
        // Consider making this an optionally authed endpoint in API gateway
        getUsersPromise = Store.users.getUserByConditions({ id: userId });
    } else if (req.body.isSSO) {
        // `validateCredentials` finds the account by the e-mail in the provider's verified token. The
        // request body can name anyone.
        getUsersPromise = Promise.resolve([]);
    } else {
        getUsersPromise = userNameEmailPhone
            ? Store.users
                .getUserByConditions(
                    { userName: userNameEmailPhone },
                    { email: userNameEmailPhone },
                    { phoneNumber: userNameEmailPhone },
                )
            : Promise.resolve([]);
    }

    return getUsersPromise
        .then((userSearchResults) => {
            if (userSearchResults.length) {
                // NOTE: the thought distributor used to run here. This point is reached by a
                // bare username/email/phone lookup, before `validateCredentials` — so it fired
                // on failed attempts too, and anyone could trigger a seed for any account by
                // submitting its email. It now runs in `issueUserSession`, past that gate.
                if (req.body.isDashboard && !userSearchResults[0].isBusinessAccount) {
                    // TODO: Disallow login to dashboard for non-business users
                }
            }

            if (!userSearchResults.length && !req.body.isSSO) {
                logSpan({
                    level: 'warn',
                    messageOrigin: 'API_SERVER',
                    messages: ['user auth failed: user not found'],
                    traceArgs: {
                        'user.hash': userHash,
                    },
                });
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.auth.noUserFound'),
                    statusCode: 404,
                });
            }

            if (!req.body.isSSO
                && !(userSearchResults[0]?.accessLevels?.includes(AccessLevels.EMAIL_VERIFIED)
                    || userSearchResults[0]?.accessLevels?.includes(AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES))) {
                logSpan({
                    level: 'warn',
                    messageOrigin: 'API_SERVER',
                    messages: ['user auth failed: user not verified'],
                    traceArgs: {
                        'user.hash': userHash,
                    },
                });
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.auth.accountNotVerified'),
                    statusCode: 401,
                    errorCode: ErrorCodes.NOT_VERIFIED,
                });
            }

            return validateCredentials(req.headers, userSearchResults, {
                locale,
                isSignedIn: !!(userId && authHeader),
                reqBody: {
                    isSSO: req.body.isSSO,
                    isDashboard: req.body.isDashboard,
                    ssoProvider: req.body.ssoProvider,
                    ssoPlatform: req.body.ssoPlatform,
                    nonce: req.body.nonce,
                    idToken: req.body.idToken,
                    password: req.body.password,
                    userPhoneNumber: req.body.userPhoneNumber,
                    userEmail: req.body.userEmail,
                    userFirstName: req.body.userFirstName,
                    userLastName: req.body.userLastName,
                    // Only read on a first-time SSO sign-up (#3259): the invite-link token and the
                    // inviter's username the e-mail form would have sent.
                    inviteToken: req.body.inviteToken,
                    inviteCode: req.body.inviteCode,
                    // Only read when the SSO sign-in creates the account (#3384).
                    userAcquisition: req.body.userAcquisition,
                },
            }, res).then(async ([isValid, userDetails, oauthResponseData, matchedUsers]) => {
                if (isValid) {
                    const subscribedUserDetails = paymentSessionId
                        ? await applyCheckoutSessionAccessLevels(paymentSessionId, userDetails)
                        : userDetails;

                    return issueUserSession(req, res, {
                        userDetails: subscribedUserDetails,
                        userSearchResults: matchedUsers,
                        oauthResponseData,
                        brandVariation,
                        platform,
                    });
                }

                if (req.body.isSSO) {
                    logSpan({
                        level: 'warn',
                        messageOrigin: 'API_SERVER',
                        messages: ['user auth failed: no verified e-mail from the SSO provider'],
                        traceArgs: {
                            'user.ssoProvider': req.body.ssoProvider,
                        },
                    });

                    return handleHttpError({
                        res,
                        message: translate(locale, 'errorMessages.auth.ssoEmailMissing', {
                            provider: SSO_PROVIDER_NAMES[req.body.ssoProvider],
                        }),
                        statusCode: 401,
                        errorCode: ErrorCodes.SSO_EMAIL_MISSING,
                    });
                }

                logSpan({
                    level: 'warn',
                    messageOrigin: 'API_SERVER',
                    messages: ['user auth failed: incorrect password'],
                    traceArgs: {
                        'user.hash': userHash,
                    },
                });

                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.auth.incorrectUserPass'),
                    statusCode: 401,
                });
            });
        })
        .catch((err) => {
            if (err?.errorCode === ErrorCodes.ONE_TIME_PASSWORD_EXPIRED) {
                logSpan({
                    level: 'warn',
                    messageOrigin: 'API_SERVER',
                    messages: ['user auth failed: one-time password expired'],
                    traceArgs: {
                        'user.hash': userHash,
                    },
                });
                return handleHttpError({
                    res,
                    message: err.message,
                    statusCode: 403,
                    errorCode: ErrorCodes.ONE_TIME_PASSWORD_EXPIRED,
                });
            }

            return handleHttpError({ err, res, message: 'SQL:AUTH_ROUTES:ERROR' });
        });
};

// PASSWORDLESS PHONE AUTH
//
// The SMS round-trip itself lives in the API gateway (it owns Twilio and the Redis code
// cache). By the time either handler below runs, the gateway has already proven the caller
// controls the phone number — these two are the account-side half of that flow.

/**
 * The accounts a phone number can sign in to. Deactivated ones only when the number has no active
 * account, so someone who started a new account keeps going straight to it (#3849).
 */
const getSignInAccountsByPhone = async (phoneNumber: string, returning?: string[]): Promise<any[]> => {
    const active = await Store.users.getAllByPhoneNumber(phoneNumber, returning);
    return active?.length ? active : Store.users.getAllByPhoneNumber(phoneNumber, returning, true);
};

/**
 * Minimal, non-sensitive account list for a phone number.
 *
 * The gateway calls this twice: before texting a code (to decide whether a code is worth
 * sending at all) and after validating one (to build the account picker when a number has
 * several accounts). It returns only what a picker needs to render — never credentials,
 * email, or access levels. Blocked accounts are omitted so they neither appear in the picker
 * nor make a number look "registered" to the sign-up flow. A deactivated account is listed only
 * for a sign-in (`isSignIn`), and only when the number has no active one.
 */
const phoneAccountLookup: RequestHandler = (req: any, res: any) => {
    const rawPhoneNumber = `${req.body?.phoneNumber || ''}`.trim().replace(/\s/g, '');
    const phoneNumber = rawPhoneNumber ? normalizePhoneNumber(rawPhoneNumber) : '';

    if (!phoneNumber) {
        return res.status(200).send({ accountCount: 0, accounts: [] });
    }

    // Sign-up asks without `isSignIn`: a deactivated account must not block a new one.
    const getAccounts = req.body?.isSignIn === true ? getSignInAccountsByPhone : Store.users.getAllByPhoneNumber;

    return getAccounts(phoneNumber, [
        'id',
        'userName',
        'firstName',
        'lastName',
        'media',
        'isBusinessAccount',
        'isCreatorAccount',
        'isBlocked',
    ])
        .then((results) => {
            const accounts = (results || [])
                .filter((account) => !account.isBlocked)
                .map(({ isBlocked, ...account }) => account); // eslint-disable-line @typescript-eslint/no-unused-vars

            return res.status(200).send({
                accountCount: accounts.length,
                accounts,
            });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:AUTH_ROUTES:ERROR' }));
};

/**
 * Signs a user in on the strength of a verified phone number — no password involved.
 *
 * Trust boundary: this endpoint is internal (users-service is not publicly routable) and is
 * reachable only via the gateway's `/phone/auth/*` routes, which will not call it until a
 * texted one-time code has been matched. It therefore performs NO credential check of its
 * own; it re-validates only that the requested account really is attached to the phone
 * number, so a compromised or buggy caller still cannot pivot to an arbitrary account.
 *
 * `userId` is required whenever the number resolves to more than one account: we refuse to
 * guess which of a user's personal / creator / business accounts they meant.
 */
const loginWithVerifiedPhone: RequestHandler = (req: any, res: any) => {
    const {
        locale,
        brandVariation,
        platform,
    } = parseHeaders(req.headers);
    const rawPhoneNumber = `${req.body?.phoneNumber || ''}`.trim().replace(/\s/g, '');
    const phoneNumber = rawPhoneNumber ? normalizePhoneNumber(rawPhoneNumber) : '';
    const requestedUserId = req.body?.userId;

    if (!phoneNumber) {
        return handleHttpError({
            res,
            message: 'A phone number is required',
            statusCode: 400,
        });
    }

    return getSignInAccountsByPhone(phoneNumber)
        .then((userSearchResults) => {
            if (!userSearchResults.length) {
                logSpan({
                    level: 'warn',
                    messageOrigin: 'API_SERVER',
                    messages: ['phone auth failed: user not found'],
                    traceArgs: {
                        'user.hash': basicHash(phoneNumber),
                    },
                });
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.auth.noUserFound'),
                    statusCode: 404,
                });
            }

            // Re-bind the requested account to the proven phone number rather than trusting
            // the caller's id outright. `find` over the phone-scoped result set means an id
            // for some other account simply isn't there.
            const userDetails = requestedUserId
                ? userSearchResults.find((user) => user.id === requestedUserId)
                : userSearchResults[0];

            if (!userDetails) {
                return handleHttpError({
                    res,
                    message: 'Requested account is not associated with this phone number',
                    statusCode: 403,
                });
            }

            if (!requestedUserId && userSearchResults.length > 1) {
                return handleHttpError({
                    res,
                    message: 'Multiple accounts are associated with this phone number; a userId is required',
                    statusCode: 400,
                });
            }

            if (userDetails.isBlocked) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.auth.accountNotVerified'),
                    statusCode: 403,
                });
            }

            // Same verification gate password login enforces. An account that has never
            // confirmed its email cannot slip in through the SMS door — phone-first signups
            // are granted the missing-properties level at creation precisely so they can.
            if (!(userDetails.accessLevels?.includes(AccessLevels.EMAIL_VERIFIED)
                || userDetails.accessLevels?.includes(AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES))) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.auth.accountNotVerified'),
                    statusCode: 401,
                    errorCode: ErrorCodes.NOT_VERIFIED,
                });
            }

            // The SMS round-trip just proved this number, so persist that fact. `issueUserSession`
            // writes the merged set back to the row as part of its normal audit update.
            const accessLevels = new Set([
                ...(userDetails.accessLevels || []),
                AccessLevels.MOBILE_VERIFIED,
            ]);

            return issueUserSession(req, res, {
                userDetails: {
                    ...userDetails,
                    accessLevels: [...accessLevels],
                },
                userSearchResults,
                brandVariation,
                platform,
            });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:AUTH_ROUTES:ERROR' }));
};

// Logout user
//
// `scope: 'all'` ("log out everywhere") bumps the caller's tokenVersion, which makes users-service
// refuse every refresh token minted before it, on every device and brand. The user is the one the
// gateway decoded from the access token (`x-userid`), never the `userName` in the body, so a
// signed-in user cannot sign someone else out. A default (per-device) logout changes nothing here.
// The user is the one the gateway read from the access token, never the body: `userName` is empty until
// an SSO sign-up finishes its profile, and it is the caller's word (#3378).
const logout: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];
    if (!userId) {
        return handleHttpError({
            res,
            message: 'User not found',
            statusCode: 404,
        });
    }

    try {
        const results = await Store.users.getByIdSimple(userId);
        if (!results.length) {
            return handleHttpError({
                res,
                message: 'User not found',
                statusCode: 404,
            });
        }

        if (req.body?.scope === 'all') {
            const [revoked] = await Store.users.revokeAllSessions(userId);
            if (revoked) {
                return res.status(200).send({ userId: revoked.id, tokenVersion: revoked.tokenVersion });
            }
        }

        return res.status(204).send(req.request);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:AUTH_ROUTES:ERROR' });
    }
};

// Refresh access token using a refresh token
const refreshToken: RequestHandler = async (req: any, res: any) => {
    const { refreshToken: reqRefreshToken, rememberMe } = req.body;

    if (!reqRefreshToken) {
        return handleHttpError({
            res,
            message: 'Refresh token is required',
            statusCode: 400,
        });
    }

    try {
        const decoded = jwt.verify(reqRefreshToken, process.env.JWT_SECRET || '') as any;

        if (decoded.type !== 'refresh') {
            return handleHttpError({
                res,
                message: 'Invalid token type',
                statusCode: 403,
            });
        }

        // Reject forged/foreign refresh tokens whose iss/aud claims don't match.
        // Legacy refresh tokens (no iss/aud) still pass and upgrade on rotation.
        if (!hasValidStandardClaims(decoded)) {
            return handleHttpError({
                res,
                message: 'Invalid refresh token',
                statusCode: 403,
            });
        }

        const userResults = await Store.users.getUsers({ id: decoded.id });
        if (!userResults.length) {
            return handleHttpError({
                res,
                message: 'User not found',
                statusCode: 404,
            });
        }

        const user = userResults[0];

        if (user.isBlocked) {
            return handleHttpError({
                res,
                message: 'User is blocked',
                statusCode: 403,
            });
        }

        // A password change bumps the user's tokenVersion, which ends every session minted before
        // it. Without this, a stolen refresh token outlived the password change for good: each
        // refresh rotates it into a new 30/90-day token. 401, like an expired refresh token, so
        // clients take their existing "session over, sign in again" path.
        if (getTokenVersion(decoded.tv) < getTokenVersion(user.tokenVersion)) {
            return handleHttpError({
                res,
                message: 'Session has been revoked',
                statusCode: 401,
            });
        }

        // Deactivating ends every session, so this is one from before it did (#3880). Refused rather than
        // reactivated: a refresh runs in the background, and only the person signing in may undo it.
        if (user.settingsIsAccountSoftDeleted) {
            return handleHttpError({
                res,
                message: 'Account is deactivated',
                statusCode: 401,
            });
        }

        // Ensure user still has a verified email (consistent with login check)
        if (!(user.accessLevels?.includes(AccessLevels.EMAIL_VERIFIED)
            || user.accessLevels?.includes(AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES))) {
            return handleHttpError({
                res,
                message: 'Account is not verified',
                statusCode: 401,
            });
        }

        const userOrgs = await Store.userOrganizations.get({
            userId: user.id,
        }).catch(() => []);

        const userWithIntegrations = {
            ...user,
            isSSO: false,
            integrations: {
                ...decryptIntegrationsAccess(user?.integrationsAccess),
            },
        };

        // Brand stickiness on refresh: the refresh token represents a session for the brand it
        // was originally issued under. We re-stamp the new id+refresh tokens with that same brand.
        // For pre-multi-app refresh tokens that have no `brand` claim, opportunistically upgrade
        // using the current request's brand-variation header.
        const { brandVariation: refreshHeaderBrand } = parseHeaders(req.headers);
        const stickyBrand = decoded.brand || refreshHeaderBrand;

        // A refresh is an app open. Record it as a return visit for the session's brand, at most
        // once per user per UTC day (#3063); otherwise lastSeenAt only moved on interactive logins.
        // Fire-and-forget: a failed write must never fail the refresh.
        // Same guard as login: only known brands, and the dashboard only for business accounts,
        // so a bogus header on a legacy (brand-less) refresh token cannot grow the JSONB array.
        const shouldTrackRefreshBrand = isKnownBrand(stickyBrand)
            && !(stickyBrand === BrandVariations.DASHBOARD_THERR && !user.isBusinessAccount);
        if (shouldTrackRefreshBrand && shouldRecordBrandLastSeen(user.brandVariations, stickyBrand)) {
            Store.users.upsertBrandVariation(user.id, stickyBrand).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [err?.message, 'Failed to record brand lastSeenAt on token refresh'],
                    traceArgs: {
                        'user.id': user.id,
                        'brand.variation': stickyBrand,
                    },
                });
            });
        }

        const newRefreshTokenData = createRefreshToken(user.id, rememberMe, stickyBrand, user.tokenVersion);
        const newIdToken = createUserToken(userWithIntegrations, userOrgs, rememberMe, stickyBrand, newRefreshTokenData.jti);

        redactUserCreds(userWithIntegrations);

        return res.status(200).send({
            ...userWithIntegrations,
            idToken: newIdToken,
            refreshToken: newRefreshTokenData.token,
            userOrganizations: userOrgs,
        });
    } catch (err: any) {
        if (err.name === 'TokenExpiredError') {
            return handleHttpError({
                res,
                err,
                message: 'Refresh token has expired',
                statusCode: 401,
            });
        }

        return handleHttpError({
            res,
            err,
            message: 'Invalid refresh token',
            statusCode: 403,
        });
    }
};

const verifyToken: RequestHandler = (req: any, res: any) => {
    try {
        const decodedToken = jwt.verify(req.body.idToken, process.env.JWT_SECRET || '');
        return res.status(200).send(decodedToken);
    } catch (err: any) {
        if (err.name === 'TokenExpiredError') {
            return handleHttpError({
                res,
                err,
                message: err.message,
                statusCode: 401,
            });
        }

        return handleHttpError({ err, res, message: 'SQL:AUTH_ROUTES:ERROR' });
    }
};

// Pre-computed dummy bcrypt hash. Used to keep precheck timing constant when no user exists,
// so the response time itself doesn't reveal whether the email is registered. The salt is fixed
// (precomputed once at module load) so we don't pay a fresh hash cost on every cold start.
const PRECHECK_DUMMY_HASH = bcrypt.hashSync('precheck-timing-equalizer', 12);

// Email pre-check: tells the client to render the universal "continue" UI (password field +
// SSO buttons + magic-link option, all visible). Deliberately returns a single neutral hint
// regardless of account state so the response cannot be used to enumerate registered emails.
// We still do the DB lookup and a bcrypt compare to keep timing constant with future variants
// that might attach state to the result.
const emailPrecheck: RequestHandler = async (req: any, res: any) => {
    const { locale } = parseHeaders(req.headers);
    const rawEmail = (req.body?.email || '').toString();
    const email = normalizeEmail(rawEmail.trim());

    try {
        const userResults = email
            ? await Store.users.getUserByConditions({ email })
            : [];
        const user = userResults?.[0];

        // Always run bcrypt against the user hash if present, otherwise the dummy hash. Equalizes
        // wall-clock time so an attacker cannot infer existence from the response latency.
        await bcrypt.compare('precheck-timing-equalizer', user?.password || PRECHECK_DUMMY_HASH);
    } catch (err: any) {
        // Lookup or bcrypt failure must NOT alter the response — falling through gives the same
        // shape an attacker would see for any input. Log so we can spot a regression internally.
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: [err?.message, 'email-precheck DB/bcrypt failure (response unchanged)'],
            traceArgs: {},
        });
    }

    // Single neutral hint for everyone. The client renders the full continuation UI and lets the
    // user pick how to proceed; the actual /auth call decides what works. This is the only
    // enumeration-resistant shape — any per-account branching here leaks existence.
    return res.status(200).send({
        status: 'continue',
        hint: 'continue',
        message: translate(locale, 'authMessages.emailPrecheckGeneric'),
    });
};

// Cross-app handoff. The source app (where the user is signed in) mints a single-use code bound
// to a target brand. The target app, opened via universal link, redeems that code for fresh
// tokens stamped with the target brand. This is the first-party analog of OAuth's authorization
// code flow — but without the consent screen ceremony, since both apps are owned by us and the
// user has already authenticated to the source app.

const mintHandoff: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];
    const rawSourceBrand = (req.headers['x-brand-variation'] as string) || '';
    const targetBrand = (req.body?.targetBrand || '').toString();
    const deviceFingerprint = req.body?.deviceFingerprint
        ? String(req.body.deviceFingerprint).slice(0, 256)
        : undefined;

    if (!userId) {
        return handleHttpError({ res, message: 'Unauthorized', statusCode: 401 });
    }
    if (!isKnownBrand(targetBrand)) {
        return handleHttpError({ res, message: 'Invalid targetBrand', statusCode: 400 });
    }
    // Source brand is informational (it's stored on the Redis entry; redemption only enforces
    // targetBrand), but accepting arbitrary strings would let a caller embed garbage into the
    // record — we'd surface that on logs and analytics. Drop unknown values.
    const sourceBrand = isKnownBrand(rawSourceBrand) ? rawSourceBrand : '';
    if (sourceBrand && sourceBrand === targetBrand) {
        return handleHttpError({ res, message: 'Source and target brand cannot match', statusCode: 400 });
    }

    // 128 bits of entropy → 22 url-safe chars. Big enough that brute-force is hopeless within the
    // 60s TTL even at the per-IP rate limit. Never log the code itself.
    const code = randomBytes(16).toString('base64url');

    try {
        await mintHandoffCode(code, {
            userId,
            sourceBrand,
            targetBrand,
            deviceFingerprint,
            issuedAt: Date.now(),
        });
    } catch (err: any) {
        return handleHttpError({
            res, err, message: 'Failed to mint handoff code', statusCode: 500,
        });
    }

    return res.status(200).send({ code, expiresInSeconds: 60, targetBrand });
};

const redeemHandoff: RequestHandler = async (req: any, res: any) => {
    const { locale } = parseHeaders(req.headers);
    const code = (req.body?.code || '').toString();
    const requestedBrand = (req.body?.brand || '').toString();
    const headerBrand = (req.headers['x-brand-variation'] as string) || '';

    if (!code || !requestedBrand) {
        return handleHttpError({ res, message: 'code and brand are required', statusCode: 400 });
    }
    // Reject when the request brand isn't a recognized variant. Without this guard, the body
    // alone could carry an arbitrary string into downstream code paths.
    if (!isKnownBrand(requestedBrand)) {
        return handleHttpError({ res, message: 'Invalid brand', statusCode: 400 });
    }
    // Require the x-brand-variation header AND require it to match the body. Legitimate niche
    // apps always set the header via their axios interceptor — its absence indicates a forged
    // or misconfigured caller. Without this check, an attacker stripping the header could pass
    // a body-only `brand` value the redeeming environment doesn't actually represent.
    if (!headerBrand || headerBrand !== requestedBrand) {
        return handleHttpError({ res, message: 'Brand mismatch', statusCode: 403 });
    }

    let entry;
    try {
        entry = await redeemHandoffCode(code);
    } catch (err: any) {
        return handleHttpError({
            res, err, message: 'Failed to redeem handoff code', statusCode: 500,
        });
    }

    if (!entry) {
        // Either expired, never issued, or already redeemed. Same response either way to avoid
        // leaking which case it is.
        return handleHttpError({ res, message: 'Invalid or expired code', statusCode: 410 });
    }

    if (entry.targetBrand !== requestedBrand) {
        return handleHttpError({ res, message: 'Code is not valid for this brand', statusCode: 403 });
    }

    try {
        const userResults = await Store.users.getUserByConditions({ id: entry.userId });
        if (!userResults?.length) {
            return handleHttpError({ res, message: 'User not found', statusCode: 404 });
        }
        const dbUser = userResults[0];
        if (dbUser.isBlocked) {
            return handleHttpError({ res, message: 'User is blocked', statusCode: 403 });
        }
        // The code can be older than the deactivation, and it is not a sign-in (#3880)
        if (dbUser.settingsIsAccountSoftDeleted) {
            return handleHttpError({ res, message: 'Account is deactivated', statusCode: 403 });
        }

        const userOrgs = await Store.userOrganizations.get({ userId: dbUser.id }).catch(() => []);

        const userWithIntegrations = {
            ...dbUser,
            isSSO: false,
            integrations: {
                ...decryptIntegrationsAccess(dbUser?.integrationsAccess),
            },
        };

        const refreshTokenData = createRefreshToken(dbUser.id, false, requestedBrand, dbUser.tokenVersion);
        const idToken = createUserToken(userWithIntegrations, userOrgs, false, requestedBrand, refreshTokenData.jti);

        // Track that this user is now active in the target brand. Fire-and-forget.
        Store.users.upsertBrandVariation(dbUser.id, requestedBrand).catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: [err?.message, 'Failed to upsert brandVariations on handoff redeem'],
                traceArgs: { 'user.id': dbUser.id, 'brand.variation': requestedBrand },
            });
        });

        redactUserCreds(userWithIntegrations);

        return res.status(200).send({
            ...userWithIntegrations,
            idToken,
            refreshToken: refreshTokenData.token,
            integrations: userWithIntegrations.integrations || {},
            userOrganizations: userOrgs,
        });
    } catch (err: any) {
        return handleHttpError({
            res, err, message: translate(locale, 'errorMessages.auth.incorrectUserPass'), statusCode: 500,
        });
    }
};

const cancelHandoff: RequestHandler = async (req: any, res: any) => {
    const userId = req.headers['x-userid'];
    const code = (req.body?.code || '').toString();

    if (!userId) {
        return handleHttpError({ res, message: 'Unauthorized', statusCode: 401 });
    }
    if (!code) {
        return handleHttpError({ res, message: 'code is required', statusCode: 400 });
    }

    try {
        await cancelHandoffCode(code);
        return res.status(200).send({ status: 'cancelled' });
    } catch (err: any) {
        return handleHttpError({
            res, err, message: 'Failed to cancel handoff code', statusCode: 500,
        });
    }
};

export {
    issueUserSession,
    login,
    logout,
    refreshToken,
    verifyToken,
    emailPrecheck,
    phoneAccountLookup,
    loginWithVerifiedPhone,
    mintHandoff,
    redeemHandoff,
    cancelHandoff,
};
