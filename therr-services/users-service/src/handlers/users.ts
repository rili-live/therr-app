import { RequestHandler } from 'express';
import {
    AccessLevels,
    COIN_PACKAGE_IDS,
    ErrorCodes,
    MetricNames,
    PushNotifications,
    UserConnectionTypes,
    getAvailablePhoneAccountTypes,
    getMaxAccountsPerPhone,
    getPhoneAccountType,
} from 'therr-js-utilities/constants';
import { validate as isUuid } from 'uuid';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { verifyPhoneVerificationToken } from 'therr-js-utilities/phone-verification-token';
import { getBrandContext, isTestAccount, parseHeaders } from 'therr-js-utilities/http';
import { internalRestRequest } from 'therr-js-utilities/internal-rest-request';
import handleHttpError from '../utilities/handleHttpError';
import * as globalConfig from '../../../../global-config';
import Store from '../store';
import translate from '../utilities/translator';
import {
    canClientAdoptSessionTokens,
    createSessionTokensAfterPasswordChange,
    INVALID_NEW_PASSWORD,
    updatePassword,
} from '../utilities/passwordUtils';
import syncDeviceTokenForBrand from '../utilities/syncDeviceTokenForBrand';
import handleContentAlgorithmChange from '../utilities/handleContentAlgorithmChange';
import sendEmailAndOrPushNotification, { resolveDeviceTokenForBrand } from '../utilities/sendEmailAndOrPushNotification';
import notifyAdminsOfReport from '../utilities/notifyAdminsOfReport';
import sendUserDeletedEmail from '../api/email/admin/sendUserDeletedEmail';
import sendSpaceClaimRequestEmail from '../api/email/admin/sendSpaceClaimRequestEmail';
import {
    createUserHelper, getUserHelper, isRefusedUserName, isUserProfileIncomplete, computeAccessLevelsAfterProfileUpdate, redactUserCreds,
} from './helpers/user';
import { resolveAccessLevelsForAccountEmail } from './helpers/checkoutSessionAccessLevels';
import { isClaimCodePreVerified, isMatchingInvitee } from './helpers/pactRedemption';
import { activatePactMembership } from './helpers/pactMembership';
import { issueUserSession } from './auth';
import {
    asUsernameReferralCode,
    connectReferralInviter,
    findReferralInviterId,
    rewardReferralInviter,
} from './helpers/usernameReferral';
import recordFunnelMetric from '../utilities/recordFunnelMetric';
import { isValidTimeZone, normalizePreferredReminderTimeInput } from '../utilities/localReminderSchedule';
import deleteUserMedia from './helpers/deleteUserMedia';
import requestToDeleteUserData from './helpers/requestToDeleteUserData';
import { notifyChallengeHandedOver, notifyPactHandedOver } from './helpers/handoverNotifications';
import { publishUserDeleted } from '../store/publishGroupAccessEnded';
import { checkIsMediaSafeForWork } from './helpers';
import { getAccessForCodeType } from '../store/InviteCodesStore';
import sendAdminUrgentErrorEmail from '../api/email/admin/sendAdminUrgentErrorEmail';
import sendClaimPendingReviewEmail from '../api/email/for-business/sendClaimPendingReviewEmail';
import sendClaimApprovedEmail from '../api/email/for-business/sendClaimApprovedEmail';
import {
    createOneTimePassword,
    verifyUserAccount,
    resendVerification,
} from './userVerification';

/**
 * Whether a `phoneNumber` value is an actual handset.
 *
 * Apple SSO signups deliberately write the sentinel `'apple-sso'` into that column
 * (`createUserHelper`), and every one of those rows carries the same value — so counting "the
 * accounts on this number" for it would return the entire Apple SSO cohort and refuse them all.
 */
const isPhoneNumberLike = (value?: string) => /^\+?[\d\s\-().]{7,}$/.test(`${value || ''}`);

/** Digits only, for comparing two spellings of the same number. See `phoneNumberMatchCandidates`. */
const toPhoneNumberDigits = (value?: string) => `${value || ''}`.replace(/[^\d]/g, '');

// CREATE
const createUser: RequestHandler = (req: any, res: any) => {
    const {
        locale,
        whiteLabelOrigin,
        brandVariation,
        platform,
    } = parseHeaders(req.headers);

    const {
        activationCode,
        paymentSessionId,
    } = req.body;

    // This is a honeypot hidden field to prevent spam
    if (req.body.website) {
        return handleHttpError({
            res,
            message: 'Invalid Registration',
            statusCode: 400,
            err: new Error(`Attempted spam registration with email ${req.body.email}`),
        });
    }

    if (isRefusedUserName(req.body.userName)) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.user.userNameNotAllowed'),
            statusCode: 400,
        });
    }

    const {
        inviteCode,
    } = req.body;

    // Passwordless sign-up: the API gateway texted a one-time code to this number and, on a
    // correct answer, minted a short-lived signed token naming it. An absent/expired/forged
    // token simply yields `undefined` here and registration proceeds as an ordinary
    // email+password signup — there is no path where a bad token grants anything.
    const verifiedPhoneNumber = verifyPhoneVerificationToken(req.body.phoneVerificationToken, 'register')?.phoneNumber;

    const registrationPhoneNumber = verifiedPhoneNumber || req.body.phoneNumber;

    return Promise.all([
        // E-mail and username uniqueness is absolute. Phone number is not: one number may hold
        // up to one account per type (personal/creator/business), capped per brand, so it gets
        // the dedicated check below instead of being OR'd into this lookup.
        Store.users.findUser({
            ...req.body,
            phoneNumber: undefined,
        }),
        isPhoneNumberLike(registrationPhoneNumber)
            ? Store.users.getAllByPhoneNumber(registrationPhoneNumber, ['id', 'isBusinessAccount', 'isCreatorAccount'])
            : Promise.resolve([]),
    ])
        .then(([findResults, existingPhoneAccounts]) => {
            if (findResults.length) {
                return handleHttpError({
                    res,
                    message: 'Username and e-mail must be unique. A user already exists.',
                    statusCode: 400,
                    errorCode: ErrorCodes.USER_EXISTS,
                });
            }

            if (existingPhoneAccounts.length) {
                const availableAccountTypes = getAvailablePhoneAccountTypes(existingPhoneAccounts, brandVariation);
                const requestedAccountType = getPhoneAccountType(req.body);

                if (!availableAccountTypes.includes(requestedAccountType)) {
                    return handleHttpError({
                        res,
                        message: getMaxAccountsPerPhone(brandVariation) > 1
                            ? `This phone number already has a ${requestedAccountType} account.`
                            : 'An account already exists for this phone number.',
                        statusCode: 400,
                        errorCode: ErrorCodes.TOO_MANY_ACCOUNTS,
                    });
                }
            }

            let getSubsAccessLvlsPromise: Promise<AccessLevels[]> = Promise.resolve([]);

            if (activationCode) {
                getSubsAccessLvlsPromise = Promise.all([
                    Store.inviteCodes.getInviteCodes({
                        code: activationCode,
                        isRedeemed: false,
                    }),
                    Store.inviteCodes.getInviteCodes({
                        userEmail: req.body.email,
                        isRedeemed: true,
                    }),
                ]).then(([validCodes, invalidCodes]) => {
                    if (invalidCodes.length) {
                        sendAdminUrgentErrorEmail({
                            subject: '[Urgent Error] Bad Activation Code',
                            toAddresses: [process.env.AWS_FEEDBACK_EMAIL_ADDRESS as any],
                            agencyDomainName: whiteLabelOrigin,
                            brandVariation,
                        }, {
                            errorMessage: 'Activation Code already used',
                        }, {
                            userEmail: req.body.email,
                            activationCode,
                        });
                        return [];
                    }

                    if (validCodes.length) {
                        // TODO: Better error logging
                        Store.inviteCodes.updateInviteCode({
                            id: validCodes[0].id,
                        }, {
                            isRedeemed: true,
                            userEmail: req.body.email,
                        }).catch((err) => {
                            sendAdminUrgentErrorEmail({
                                subject: '[Urgent Error] Activation Code Error',
                                toAddresses: [process.env.AWS_FEEDBACK_EMAIL_ADDRESS as any],
                                agencyDomainName: whiteLabelOrigin,
                                brandVariation,
                            }, {
                                errorMessage: `Failed to update activation code: ${err?.message}`,
                            }, {
                                userEmail: req.body.email,
                                activationCode,
                            });
                        });
                        return getAccessForCodeType(validCodes[0].redemptionType);
                    }

                    sendAdminUrgentErrorEmail({
                        subject: '[Urgent Error] Bad Activation Code',
                        toAddresses: [process.env.AWS_FEEDBACK_EMAIL_ADDRESS as any],
                        agencyDomainName: whiteLabelOrigin,
                        brandVariation,
                    }, {
                        errorMessage: 'Activation code not found',
                    }, {
                        userEmail: req.body.email,
                        activationCode,
                    });

                    return [];
                }).catch((err) => {
                    sendAdminUrgentErrorEmail({
                        subject: '[Urgent Error] Bad Activation Code',
                        toAddresses: [process.env.AWS_FEEDBACK_EMAIL_ADDRESS as any],
                        agencyDomainName: whiteLabelOrigin,
                        brandVariation,
                    }, {
                        errorMessage: `Error fetching activation codes: ${err?.message}`,
                    }, {
                        userEmail: req.body.email,
                        activationCode,
                    });
                    return [];
                });
            } else if (paymentSessionId) {
                // The dashboard sends this after a completed Stripe checkout
                // (`PaymentComplete.tsx` redirects to `/register?paymentSessionId=`), so the
                // plan the user just bought becomes an access level on the account being
                // created rather than waiting on the subscription webhook.
                //
                // Scoped to the address they paid with: a session id is a bearer token for a
                // purchase, not for an account, so without the match any registration quoting
                // a leaked id would inherit that subscription's plan. Mismatches resolve to
                // no levels and the registration still succeeds — see
                // `resolveAccessLevelsForAccountEmail`.
                getSubsAccessLvlsPromise = resolveAccessLevelsForAccountEmail(paymentSessionId, req.body.email, {
                    'user.email': req.body.email,
                    handler: 'createUser',
                });
            }

            // PACT-XXXX codes are pact-invite claims, not username referrals.
            // Pass the trimmed/uppercased code through so the post-create hook
            // can resolve it to a pending pact_members row.
            const pactClaimCode: string | null = (typeof inviteCode === 'string' && /^PACT-[A-Z0-9]{4}$/i.test(inviteCode))
                ? inviteCode.toUpperCase()
                : null;

            const referralCode = pactClaimCode ? null : asUsernameReferralCode(inviteCode);

            return getSubsAccessLvlsPromise.then(async (levels) => {
                // A registration carrying a valid PACT-XXXX claim whose
                // contact info matches the original invitee has already proven
                // channel ownership — grant verified access up-front and skip
                // the verification-email wall (the biggest drop-off point
                // between an invitee and their friend's pact).
                const isPreVerifiedByPactClaim = await isClaimCodePreVerified(pactClaimCode, {
                    email: req.body.email,
                    phoneNumber: req.body.phoneNumber,
                });

                return createUserHelper(
                    req.headers,
                    {
                        email: req.body.email,
                        password: req.body.password,
                        firstName: req.body.firstName,
                        isBusinessAccount: req.body.isBusinessAccount,
                        isCreatorAccount: req.body.isCreatorAccount,
                        isDashboardRegistration: req.body.isDashboardRegistration,
                        settingsEmailMarketing: req.body.settingsEmailMarketing,
                        settingsEmailBusMarketing: req.body.settingsEmailBusMarketing,
                        // Every registration form collects this and the gateway validates it
                        // (services/users/validation/users.ts), but it was missing from this
                        // whitelist, so `createUserHelper` always received `undefined`: no
                        // account has ever stored a birthdate, and the service's own age check
                        // -- guarded on the value being present -- never ran. Passing it through
                        // both persists the value and arms that second layer.
                        settingsBirthdate: req.body.settingsBirthdate,
                        settingsLocale: req.body.settingsLocale || locale,
                        lastName: req.body.lastName,
                        // Prefer the number inside the signed token over anything the client
                        // typed: the token is the only version we have actually texted.
                        phoneNumber: verifiedPhoneNumber || req.body.phoneNumber,
                        userName: req.body.userName,
                        accessLevels: levels,
                    },
                    {
                        hasInviteCode: !!inviteCode,
                        inviteToken: req.body.inviteToken,
                        isPreVerified: isPreVerifiedByPactClaim,
                        isPhoneVerified: !!verifiedPhoneNumber,
                        userAcquisition: req.body.userAcquisition,
                        // Firebase Test Lab device, reported by the mobile app. Report label only.
                        isTestDevice: req.body.isTestDevice === true,
                    },
                );
            }).then(async (user) => {
                let registrationSource = 'organic';
                if (pactClaimCode) {
                    registrationSource = 'pact-claim';
                } else if (inviteCode) {
                    registrationSource = 'referral-code';
                }
                recordFunnelMetric(MetricNames.FUNNEL_USER_REGISTERED, user?.id, {
                    brandVariation: brandVariation || '',
                    platform: platform || '',
                    source: registrationSource,
                });

                // Username-referral path (share link / "invite code" field):
                // the registrant explicitly entered the inviter's code, so
                // connect them immediately. Fire-and-forget — registration
                // must succeed even if the referral linkage fails. The inviter is
                // rewarded here too, so a refused sign-up earns nothing. By now the new
                // account can be found as well, so a code naming itself is ignored.
                // TODO: Send confirmation e-mail to inviter
                if (referralCode && user?.id) {
                    findReferralInviterId(referralCode).then((inviterId) => {
                        if (inviterId && inviterId !== user.id) {
                            rewardReferralInviter(req.headers, inviterId);
                            connectReferralInviter(inviterId, user.id);
                        }
                    });
                }

                if (pactClaimCode && user?.id) {
                    // Best-effort: link the new user to the pending pact_members
                    // row keyed by claimCode and activate it. Done out-of-band
                    // so a redemption failure can't break the registration
                    // response.
                    try {
                        const member = await Store.pactMembers.findByClaim({ code: pactClaimCode });
                        const memberIsRedeemable = !!member
                            && member.status === 'pending'
                            && (!member.claimTokenExpiresAt
                                || new Date(member.claimTokenExpiresAt).getTime() >= Date.now());

                        // Identity check: the PACT-XXXX code only redeems for
                        // the address the invite was sent to. Without this a
                        // leaked code would let a stranger claim the original
                        // invitee's slot in the pact.
                        let identityMatches = false;
                        if (memberIsRedeemable) {
                            if (member.userId === user.id) {
                                identityMatches = true;
                            } else {
                                const originalInviteeRows = await Store.users.findUser(
                                    { id: member.userId },
                                    ['email', 'phoneNumber'],
                                );
                                const originalInvitee = originalInviteeRows?.[0];
                                identityMatches = !!originalInvitee && isMatchingInvitee(
                                    { email: req.body.email, phoneNumber: req.body.phoneNumber },
                                    {
                                        email: originalInvitee.email,
                                        phoneNumber: originalInvitee.phoneNumber,
                                    },
                                );
                            }
                        }

                        if (memberIsRedeemable && identityMatches) {
                            if (member.userId !== user.id) {
                                await Store.pactMembers.rebindUserId(member.id, user.id);
                            }
                            const pact = await Store.pacts.getById(member.pactId);
                            // A completed or abandoned pact must not be resurrected.
                            if (pact && (pact.status === 'pending' || pact.status === 'active')) {
                                // Same effects as accepting in the app: member rows, streaks,
                                // tracked habit and connection, for the creator too when this
                                // is the first person to join.
                                await activatePactMembership(pact, user.id);

                                recordFunnelMetric(MetricNames.FUNNEL_PACT_INVITE_ACCEPTED, user.id, {
                                    brandVariation: brandVariation || '',
                                    via: 'signup-claim',
                                });

                                // Re-engage the inviter: their friend just joined and
                                // the pact is live. Fire-and-forget.
                                sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
                                    authorization: req.headers?.authorization,
                                    fromUser: { id: user.id, userName: user.userName || user.firstName || '' },
                                    locale,
                                    toUserId: pact.creatorUserId,
                                    type: PushNotifications.Types.pactAccepted,
                                    whiteLabelOrigin,
                                    brandVariation,
                                }).catch((notifyErr) => {
                                    logSpan({
                                        level: 'error',
                                        messageOrigin: 'API_SERVER',
                                        messages: ['Failed to notify pact creator of signup-time claim'],
                                        traceArgs: { 'error.message': notifyErr?.message, pactId: member.pactId },
                                    });
                                });
                            }
                        } else if (memberIsRedeemable && !identityMatches) {
                            logSpan({
                                level: 'warn',
                                messageOrigin: 'API_SERVER',
                                messages: ['Refused pact claim redemption: registrant does not match invitee'],
                                traceArgs: { pactClaimCode, newUserId: user.id },
                            });
                        }
                    } catch (err: any) {
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['Error redeeming pact claim code on signup'],
                            traceArgs: { 'error.message': err?.message, pactClaimCode },
                        });
                    }
                }

                // Phone-first sign-up signs straight in: the texted code already proved the
                // number, so a second code at Login bought nothing (#3012, B7). Only for the
                // account this request just created, and never for an e-mail sign-up, which must
                // verify its address first. Opt-in, so an app that would ignore the tokens
                // doesn't leave a session behind.
                if (verifiedPhoneNumber && req.body.shouldStartSession === true) {
                    try {
                        return await issueUserSession({
                            headers: req.headers,
                            // Not the whole body: the session step also reads `isSSO` and
                            // `billingEmail`, which a registration has no business setting.
                            body: { rememberMe: req.body.rememberMe === true },
                        }, res, {
                            userDetails: user,
                            userSearchResults: [user],
                            brandVariation,
                            platform,
                        });
                    } catch (err: any) {
                        // The account exists either way. Answer without tokens and the app
                        // falls back to its sign-in screen.
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['Failed to start a session for a phone sign-up'],
                            traceArgs: { 'error.message': err?.message, 'user.id': user.id },
                        });
                    }
                }

                return res.status(201).send(user);
            });
        })
        .catch((err) => {
            if (err?.message === 'invalid-password') {
                return handleHttpError({
                    err,
                    res,
                    message: translate(locale, 'errorMessages.auth.invalidPassword'),
                    statusCode: 400,
                });
            }

            // The gateway rejects an under-age birthdate first, so this fires only for a
            // caller that reached the service directly. It still has to answer 400 rather
            // than fall through to the generic 500 below: a rejected age is the client's
            // input being wrong, and the habits register page renders `body.message`
            // straight back to the user.
            if (err?.message === 'invalid-birthdate') {
                return handleHttpError({
                    err,
                    res,
                    message: translate(locale, 'errorMessages.auth.invalidBirthdate'),
                    statusCode: 400,
                });
            }

            return handleHttpError({
                err,
                res,
                message: 'SQL:USER_ROUTES:ERROR',
            });
        });
};

// READ
const getMe = (req, res) => {
    const userId = req.headers['x-userid'];
    const { brandVariation } = getBrandContext(req.headers);

    return Store.users.getUserByConditions({ id: userId, settingsIsAccountSoftDeleted: false })
        .then(async (results) => {
            if (!results.length) {
                return handleHttpError({
                    res,
                    message: `No user found with the provided params: ${JSON.stringify({ id: userId })}`,
                    statusCode: 404,
                });
            }

            const userResult = results[0];
            // Remove credentials from object
            redactUserCreds(userResult);

            // Multi-app isolation (Phase 2): the legacy users.deviceMobileFirebaseToken column
            // is overwritten whenever a second branded app (e.g. Habits) registers on the same
            // device, so it can point at another brand's app install. Consumers that read this
            // endpoint for push routing — notably background-location processing in
            // push-notifications-service, whose BackgroundGeolocation requests never carry the
            // x-user-device-token header — would then deliver this brand's notification to the
            // wrong app. Override with the brand-scoped token from main.userDeviceTokens (keyed
            // on the request's x-brand-variation). Resolves to null when this brand has no
            // registration — deliberately, so a consumer sends nothing rather than sending to
            // whichever app happened to write the shared column last.
            userResult.deviceMobileFirebaseToken = await resolveDeviceTokenForBrand(brandVariation, userId);

            return res.status(200).send(userResult);
        })
        .catch((err) => handleHttpError({
            err,
            res,
            message: 'SQL:USER_ROUTES:ERROR',
        }));
};

// READ
/**
 * Deliberately NOT brand-scoped. This is a profile-by-id lookup, which is reached from a
 * shared link rather than from discovery, so a Habits user opening a link to a Therr
 * profile should still see it. Brand scoping belongs on discovery and contact-matching
 * paths (searchUsers, searchUserPairings, findUsersByContactInfo), not here.
 */
const getUser = (req, res) => {
    const authHeader = req.headers.authorization; // undefined if user is not logged in
    const userId = req.headers['x-userid'];

    if (!!authHeader && !!userId && userId !== req.params.id) {
        Store.userConnections.incrementUserConnection(userId, req.params.id, 1)
            .catch((err) => console.log(err));
    }

    return getUserHelper({
        isAuthorized: !!authHeader,
        requestingUserId: userId,
        targetUserParams: {
            id: req.params.id,
        },
        res,
    });
};

// READ
/**
 * IMPORTANT - This should not return sensitive information. It is used exclusively to check for the existence
 * of a user by phone number.
 */
const getUserByPhoneNumber = (req, res) => {
    const userId = req.headers['x-userid'];
    const { phoneNumber } = req.params;
    const { brandVariation } = parseHeaders(req.headers);

    return Store.users.getUserById(userId, ['email', 'phoneNumber', 'isBusinessAccount', 'isCreatorAccount']).then((userSearchResults) => {
        if (!userSearchResults.length) {
            return handleHttpError({
                res,
                message: `No user found with id, ${userId}. User is required to verify phone number.`,
                statusCode: 400,
            });
        }

        return Store.users.getAllByPhoneNumber(phoneNumber, ['id', 'isBusinessAccount', 'isCreatorAccount']).then((results) => {
            const requestingUser = userSearchResults[0];
            // Re-verifying the number already on your own profile is not competing with
            // yourself for a slot, so your own row never counts against the cap.
            const otherAccounts = results.filter((result) => result.id !== userId);
            const availableAccountTypes = getAvailablePhoneAccountTypes(otherAccounts, brandVariation);

            if (!availableAccountTypes.includes(getPhoneAccountType(requestingUser))) {
                return res.status(400).send({
                    existingUsers: otherAccounts,
                    errorCode: ErrorCodes.TOO_MANY_ACCOUNTS,
                    statusCode: 400,
                });
            }

            return res.status(200).send({
                isSecondAccount: otherAccounts.length === 1,
                isThirdAccount: otherAccounts.length === 2,
                existingUsers: otherAccounts,
            });
        });
    }).catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));
};

// READ
/**
 * IMPORTANT - This is a public endpoint without optional authorization
 * Consider any and all implications of data that is returned
 *
 * Deliberately NOT brand-scoped, for the same reason as getUser above: this backs public,
 * SEO-indexed profile pages reached by direct link. Scoping it would 404 valid cross-brand
 * profile links. See getUser for where brand scoping does belong.
 */
const getUserByUserName = (req, res) => {
    const authHeader = req.headers.authorization; // undefined if user is not logged in
    const userId = req.headers['x-userid']; // undefined if user is not logged in
    const { userName } = req.params;
    // NOTE: authorization may be removed in future since these services are in a secure subnet
    const isAuthorized = authHeader || userId;

    return getUserHelper({
        isAuthorized,
        requestingUserId: userId,
        targetUserParams: {
            // Stored in lowercase, but phone keyboards capitalize: "@Sam" has to find "sam"
            userName: userName.toLowerCase(),
        },
        res,
    });
};

const getUsers: RequestHandler = (req: any, res: any) => Store.users.getUsers()
    .then((results) => {
        res.status(200).send(results.map((user) => {
            // Remove credentials from object
            redactUserCreds(user);
            return user;
        }));
    })
    .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));

const findUsers: RequestHandler = (req: any, res: any) => Store.users.findUsers({ ids: req.body.ids })
    .then((results) => {
        res.status(200).send(results.map((user) => {
            // Remove credentials from object
            redactUserCreds(user);
            return user;
        }));
    })
    .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));

const searchUsers: RequestHandler = (req: any, res: any) => {
    const userId = req.headers['x-userid']; // undefined if user is not logged in
    // Discovery is brand-scoped: identity-shared main.users has no brand column, so we
    // filter on brandVariations enrollment. getBrandContext defaults to THERR for legacy
    // tokens with no x-brand-variation header, matching the column's default membership.
    const { brandVariation } = getBrandContext(req.headers);
    const hideTestAccounts = !isTestAccount(req.headers);

    const {
        ids,
        query,
        queryColumnName,
        limit,
        offset,
    } = req.body;

    const actualLimit = limit || 21;
    const actualOffset = offset || 0;

    const mightKnowPromise = !query
        ? Store.userConnections.getMightKnowUserConnections(userId)
            .then((connections) => Store.users.findUsers({
                ids: connections
                    .map((con) => (con.requestingUserId === userId ? con.acceptingUserId : con.requestingUserId)),
                // Brand-scope People-You-May-Know too. Without this, the mightKnow list leaks
                // cross-brand accounts (contact-matched Therr users showing inside Habits) even
                // though the primary searchUsers results are already brand-scoped.
                brandVariation,
                hideTestAccounts,
            }))
        : Promise.resolve([]);

    // Run mightKnow and searchUsers in parallel for better latency
    const searchPromise = Store.users.searchUsers(userId, {
        ids,
        query,
        queryColumnName,
        limit: actualLimit,
        offset: actualOffset,
        brandVariation,
        hideTestAccounts,
    }, true, true);

    return Promise.all([mightKnowPromise, searchPromise])
        .then(([mightKnowResults, results]) => {
            res.status(200).send({
                results: results.map((user) => {
                    // Remove credentials from object
                    redactUserCreds(user);
                    return user;
                }),
                mightKnowResults: mightKnowResults.map((user) => ({
                    ...user,
                    isConnected: false,
                })),
                pagination: {
                    itemsPerPage: (actualLimit),
                    pageNumber: actualOffset + 1,
                },
            });
        }).catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));
};

/**
 * Fetches users that may be a good influencer match for the requesting user
 */
const searchUserPairings: RequestHandler = (req: any, res: any) => {
    const userId = req.headers['x-userid']; // undefined if user is not logged in
    // Brand-scoped for the same reason as its sibling searchUsers above: this is a
    // discovery surface, so without the filter a niche dashboard pairs its users with
    // accounts from another brand. getBrandContext defaults to THERR for legacy tokens.
    const { brandVariation } = getBrandContext(req.headers);
    const hideTestAccounts = !isTestAccount(req.headers);

    // TODO: Implement prediction algorithm to find users relevant to the requesting user

    const {
        ids,
        query,
        queryColumnName,
        limit,
        offset,
    } = req.body;

    const actualLimit = limit || 21;
    const actualOffset = offset || 0;

    return Store.users.searchUserSocials(userId, {
        ids,
        query,
        queryColumnName,
        limit: actualLimit,
        offset: actualOffset,
        brandVariation,
        hideTestAccounts,
    })
        .then((results) => {
            res.status(200).send({
                results: results.map((user) => {
                    // Remove credentials from object
                    redactUserCreds(user);
                    return user;
                }),
                pagination: {
                    itemsPerPage: (actualLimit),
                    pageNumber: actualOffset + 1,
                },
            });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));
};

// UPDATE
const updateUser = (req, res) => {
    const {
        locale,
        userId,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);

    return Store.users.getUserById(userId)
        .then((userSearchResults) => {
            const {
                email,
                password,
                oldPassword,
                userName,
                organization,
            } = req.body;

            if (!userSearchResults.length) {
                return handleHttpError({
                    res,
                    message: `No user found with id, ${userId}.`,
                    statusCode: 404,
                });
            }

            // Before anything is saved, since the password change below starts at once
            if (isRefusedUserName(userName, userSearchResults[0].userName)) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.user.userNameNotAllowed'),
                    statusCode: 400,
                });
            }

            // TODO: If password, validate and update password
            let passwordPromise: Promise<any> = Promise.resolve();

            let mediaPromise: Promise<boolean> = Promise.resolve(true);

            // Prevent unsafe media
            if (req.body.media?.profilePicture) {
                mediaPromise = checkIsMediaSafeForWork([req.body.media?.profilePicture]);
            }

            if (password && oldPassword) {
                passwordPromise = updatePassword({
                    hashedPassword: userSearchResults[0].password,
                    inputPassword: oldPassword,
                    locale,
                    oneTimePassword: userSearchResults[0].oneTimePassword,
                    res,
                    emailArgs: {
                        email,
                        userName,
                    },
                    newPassword: password,
                    userId,
                    whiteLabelOrigin,
                    brandVariation,
                }).catch((e) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['bad password update'],
                        traceArgs: {
                            'error.message': e?.message,
                            'error.response': e?.response?.data,
                        },
                    });
                    throw new Error(e?.message === INVALID_NEW_PASSWORD ? INVALID_NEW_PASSWORD : 'bad-password');
                });
            }

            let orgsPromise: Promise<any[]> = Promise.resolve([]);

            // TODO: Add organization to x-organizations header?
            if (organization) {
                if (organization.id) {
                    orgsPromise = Store.organizations.update(organization.id, {
                        creatorId: userId,
                        name: organization.name,
                        description: organization.description,
                        settingsGeneralBusinessType: organization.settingsGeneralBusinessType,
                    });
                } else {
                    orgsPromise = Store.organizations.count(userId).then((response) => {
                        if (response[0].count >= 5) {
                            return Promise.reject(new Error('max-organizations'));
                        }

                        return Store.organizations.create([{
                            creatorId: userId,
                            name: organization.name,
                            description: organization.description,
                            settingsGeneralBusinessType: organization.settingsGeneralBusinessType,
                        }]).then((orgsResult) => Store.userOrganizations.create([{
                            userId,
                            organizationId: orgsResult[0].id,
                            inviteStatus: 'accepted',
                            accessLevels: [AccessLevels.ORGANIZATIONS_ADMIN],
                        }]).then(() => orgsResult));
                    });
                }
            }

            const rawAutoRechargePackageId = req.body.autoRechargePackageId;
            if (rawAutoRechargePackageId !== undefined
                && rawAutoRechargePackageId !== null
                && !(typeof rawAutoRechargePackageId === 'string' && (COIN_PACKAGE_IDS as string[]).includes(rawAutoRechargePackageId))) {
                return handleHttpError({
                    res,
                    message: 'Invalid autoRechargePackageId',
                    statusCode: 400,
                });
            }
            const rawAutoRechargeThreshold = req.body.autoRechargeThresholdCoins;
            if (rawAutoRechargeThreshold !== undefined
                && rawAutoRechargeThreshold !== null
                && !(Number.isInteger(rawAutoRechargeThreshold) && rawAutoRechargeThreshold >= 0)) {
                return handleHttpError({
                    res,
                    message: 'Invalid autoRechargeThresholdCoins',
                    statusCode: 400,
                });
            }
            const rawAutoRechargeEnabled = req.body.autoRechargeEnabled;
            if (rawAutoRechargeEnabled !== undefined
                && rawAutoRechargeEnabled !== null
                && typeof rawAutoRechargeEnabled !== 'boolean') {
                return handleHttpError({
                    res,
                    message: 'Invalid autoRechargeEnabled',
                    statusCode: 400,
                });
            }

            // The user's IANA timezone. Rejected rather than coerced: this is the
            // only input to per-user reminder scheduling
            // (`utilities/localReminderSchedule.ts`), and a junk value stored here
            // is invisible — every digest run would quietly fall back to the
            // default zone and the user would keep receiving reminders at the
            // wrong hour with nothing reporting why.
            const rawTimezone = req.body.settingsTimezone;
            if (rawTimezone !== undefined && rawTimezone !== null && !isValidTimeZone(rawTimezone)) {
                return handleHttpError({
                    res,
                    message: 'Invalid settingsTimezone (expected an IANA timezone, e.g. America/New_York)',
                    statusCode: 400,
                });
            }

            // The user's chosen morning / evening habit reminder times (Friends with
            // Habits → Notifications). Rejected rather than coerced for the same reason
            // as the timezone: the scheduler ignores a value outside the window the
            // settings screen offers, so a bad one stored here would look saved and
            // silently do nothing. `null` (or '') clears the choice back to the default.
            const reminderTimeInputs = {
                settingsPreferredReminderTime: 'morning',
                settingsPreferredEveningReminderTime: 'evening',
            } as const;
            const reminderTimeUpdates: Record<string, string | null | undefined> = {};
            const invalidReminderTimeField = (Object.keys(reminderTimeInputs) as (keyof typeof reminderTimeInputs)[])
                .find((field) => {
                    if (req.body[field] === undefined) {
                        return false;
                    }
                    const normalized = normalizePreferredReminderTimeInput(req.body[field], reminderTimeInputs[field]);
                    if (!normalized.isValid) {
                        return true;
                    }
                    reminderTimeUpdates[field] = normalized.value;
                    return false;
                });
            if (invalidReminderTimeField) {
                return handleHttpError({
                    res,
                    message: `Invalid ${invalidReminderTimeField} (expected HH:MM within the offered range, or null)`,
                    statusCode: 400,
                });
            }

            // TODO: Don't allow updating phone number unless user phone number is already verified
            const updateArgs: any = {
                firstName: req.body.firstName,
                lastName: req.body.lastName,
                media: req.body.media,
                phoneNumber: req.body.phoneNumber,
                hasAgreedToTerms: req.body.hasAgreedToTerms,
                isBusinessAccount: req.body.isBusinessAccount,
                isCreatorAccount: req.body.isCreatorAccount,
                userName: req.body.userName,
                deviceMobileFirebaseToken: req.body.deviceMobileFirebaseToken,
                settingsBio: req.body.settingsBio,
                settingsEmailMarketing: req.body.settingsEmailMarketing,
                settingsEmailBusMarketing: req.body.settingsEmailBusMarketing,
                settingsEmailLikes: req.body.settingsEmailLikes,
                settingsEmailInvites: req.body.settingsEmailInvites,
                settingsEmailMentions: req.body.settingsEmailMentions,
                settingsEmailMessages: req.body.settingsEmailMessages,
                settingsEmailReminders: req.body.settingsEmailReminders,
                settingsEmailBackground: req.body.settingsEmailBackground,
                settingsThemeName: req.body.settingsThemeName,
                settingsIsProfilePublic: req.body.settingsIsProfilePublic,
                settingsIsLeaderboardEnabled: req.body.settingsIsLeaderboardEnabled,
                settingsContentAlgorithm: req.body.settingsContentAlgorithm,
                settingsPushMarketing: req.body.settingsPushMarketing,
                settingsPushBackground: req.body.settingsPushBackground,
                // The only two push preferences the server actually reads (the habits
                // digest: `settingsPushHabitReminders` mutes both daily slots,
                // `settingsPushStreakAlerts` the evening escalation). They were readable
                // before they were writable, so the mobile toggles that ship against them
                // spread the fields into this request and got a 200 with the values
                // dropped here — a save that reported success and changed nothing.
                settingsPushHabitReminders: req.body.settingsPushHabitReminders,
                settingsPushStreakAlerts: req.body.settingsPushStreakAlerts,
                // Leaderboard race alerts (rank lost / podium within reach). Mutes on `false` only.
                settingsPushLeaderboardAlerts: req.body.settingsPushLeaderboardAlerts,
                // Tagged in a post, reply or repost (`handlers/helpers/mentionNotifications.ts`). Mutes on `false` only.
                settingsPushMentions: req.body.settingsPushMentions,
                settingsLocale: req.body.settingsLocale,
                settingsTimezone: rawTimezone,
                settingsPreferredReminderTime: reminderTimeUpdates.settingsPreferredReminderTime,
                settingsPreferredEveningReminderTime: reminderTimeUpdates.settingsPreferredEveningReminderTime,
                settingsIsAccountSoftDeleted: req.body.settingsIsAccountSoftDeleted,
                shouldHideMatureContent: req.body.shouldHideMatureContent,
                autoRechargeEnabled: rawAutoRechargeEnabled,
                autoRechargeThresholdCoins: rawAutoRechargeThreshold,
                autoRechargePackageId: rawAutoRechargePackageId,
            };

            // A phone number holds at most one account of each type. `createUser` enforces that
            // at sign-up, but both halves of the pair stay editable afterwards — without this,
            // two accounts sharing a number could each edit their way to `business`, or an
            // account could move onto a number whose slot for its type is already filled.
            //
            // Deliberately only checked when the type or the number actually changes. Rows that
            // predate the cap (or were seeded around it) would otherwise fail every unrelated
            // profile save, locking their owners out of editing a bio.
            const currentUser = userSearchResults[0];
            // `undefined` means "leave as-is" here for the same reason it does in
            // `UsersStore.updateUser`, which only writes these when explicitly true or false.
            const nextAccountType = getPhoneAccountType({
                isBusinessAccount: req.body.isBusinessAccount ?? currentUser.isBusinessAccount,
                isCreatorAccount: req.body.isCreatorAccount ?? currentUser.isCreatorAccount,
            });
            const nextPhoneNumber = req.body.phoneNumber || currentUser.phoneNumber;
            const isChangingAccountType = nextAccountType !== getPhoneAccountType(currentUser);
            const isChangingPhoneNumber = toPhoneNumberDigits(nextPhoneNumber)
                !== toPhoneNumberDigits(currentUser.phoneNumber);

            const phoneAccountsPromise: Promise<any[]> = (isChangingAccountType || isChangingPhoneNumber)
                && isPhoneNumberLike(nextPhoneNumber)
                ? Store.users.getAllByPhoneNumber(nextPhoneNumber, ['id', 'isBusinessAccount', 'isCreatorAccount'])
                : Promise.resolve([]);

            const isMissingUserProps = isUserProfileIncomplete(updateArgs, userSearchResults[0]);
            const nextAccessLevels = computeAccessLevelsAfterProfileUpdate(
                userSearchResults[0].accessLevels,
                isMissingUserProps,
                isChangingPhoneNumber,
            );
            if (nextAccessLevels) {
                updateArgs.accessLevels = nextAccessLevels;
            }

            return Promise.all([passwordPromise, orgsPromise, mediaPromise, phoneAccountsPromise])
                .then(([passwordResult, orgsResult, isMediaSafeForWork, phoneAccounts]) => {
                    if (!isMediaSafeForWork) {
                        return handleHttpError({
                            res,
                            message: translate(locale, 'errorMessages.privacy.restrictedMedia'),
                            statusCode: 400,
                        });
                    }

                    // Empty unless the check above was warranted. Your own row never counts
                    // against you — it is the one being updated.
                    const otherPhoneAccounts = phoneAccounts.filter((account) => account.id !== userId);
                    if (otherPhoneAccounts.length
                        && !getAvailablePhoneAccountTypes(otherPhoneAccounts, brandVariation).includes(nextAccountType)) {
                        return handleHttpError({
                            res,
                            message: getMaxAccountsPerPhone(brandVariation) > 1
                                ? `This phone number already has a ${nextAccountType} account.`
                                : 'Another account already uses this phone number.',
                            statusCode: 400,
                            errorCode: ErrorCodes.TOO_MANY_ACCOUNTS,
                        });
                    }

                    return Store.users
                        .updateUser(updateArgs, {
                            id: userId,
                        })
                        .then(async (results) => {
                            const user = results[0];
                            // The password change (if any) has already committed, so this row
                            // carries its new tokenVersion. Mint before the credentials go. Mobile
                            // builds that predate token adoption would persist the refresh token
                            // inside their saved user record, so they get none (#3389).
                            // Nor does someone who deactivates in the same request, who is signed out everywhere (#3880).
                            const sessionTokens = passwordResult && !user.settingsIsAccountSoftDeleted
                                && canClientAdoptSessionTokens(req.headers, brandVariation)
                                ? await createSessionTokensAfterPasswordChange(user, brandVariation)
                                : {};
                            // Remove credentials from object
                            redactUserCreds(user);

                            // Phase 2 dual-write to brand-scoped token table. Fire-and-forget; legacy column above stays authoritative until cutover.
                            syncDeviceTokenForBrand(req.headers, user.id, req.body.deviceMobileFirebaseToken);

                            // Fire-and-forget: a failure here leaves a stale ordering that the
                            // next distributor run corrects. It must never fail the settings
                            // save the user actually asked for.
                            handleContentAlgorithmChange(
                                req.headers,
                                userId,
                                currentUser.settingsContentAlgorithm,
                                req.body.settingsContentAlgorithm,
                            );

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

                            // TODO: Investigate security issue
                            // Lockdown updateUser
                            return res.status(202).send({
                                ...user,
                                ...sessionTokens,
                                id: userId,
                                organizations: orgsResult,
                                userOrganizations: userOrgs,
                            }); // Precaution, always return correct request userID to prevent pollution
                        });
                });
        })
        .catch((err) => {
            if (err?.message?.includes('users_username_unique')) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.user.uniqueUserName'),
                    statusCode: 400,
                });
            }
            if (err?.message === INVALID_NEW_PASSWORD) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.auth.invalidPassword'),
                    statusCode: 400,
                });
            }
            if (err?.message === 'bad-password') {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.user.invalidUserNamePassword'),
                    statusCode: 400,
                });
            }
            if (err?.message === 'max-organizations') {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.user.maxOrgs'),
                    statusCode: 400,
                });
            }

            return handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' });
        });
};

/**
 * Deliberately NOT brand-scoped, and it should stay that way. The handler already 403s
 * unless the route param equals the caller's own id, so the update is keyed on the single
 * identity row of the person making the request — `main.users` has no brand column, and
 * membership lives in the `brandVariations` JSONB array.
 *
 * Adding a brandContainment predicate here would be actively wrong: a user whose
 * `brandVariations` array has not yet picked up the brand they are signed in under would
 * match zero rows, and this update reports success without reading rowCount, so their
 * location would silently stop being recorded. There is no cross-brand read to leak.
 */
const updateLastKnownLocation = (req, res) => {
    const {
        locale,
        userId,
    } = parseHeaders(req.headers);
    const {
        latitude,
        longitude,
    } = req.body;

    if (userId !== req.params.id) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.user.misMatchUserIDs'),
            statusCode: 400,
        });
    }

    return Store.users
        .updateUser({
            lastKnownLatitude: latitude,
            lastKnownLongitude: longitude,
        }, {
            id: userId,
        }).then(() => res.status(200).send({
            latitude,
            longitude,
        })).catch((e) => handleHttpError({
            res,
            message: e.message,
            statusCode: 500,
        }));
};

const updatePhoneVerification = (req, res) => Store.users.findUser({ id: req.params.id })
    .then((userSearchResults) => {
        const userId = req.headers['x-userid'];

        if (!userSearchResults.length) {
            return handleHttpError({
                res,
                message: 'User not found',
                statusCode: 404,
            });
        }

        const userAccessLevels = new Set(userSearchResults[0].accessLevels || []);
        userAccessLevels.add(AccessLevels.MOBILE_VERIFIED);

        return Store.users
            .updateUser({
                // remove duplicates using Set()
                accessLevels: JSON.stringify([...userAccessLevels]),
                phoneNumber: req.body.phoneNumber,
            }, {
                id: userId,
            }).then((results) => {
                const user = results[0];
                // Remove credentials from object
                redactUserCreds(user);
                res.status(200).send({ ...user, id: userId });
            });
    }).catch((e) => handleHttpError({
        res,
        message: e.message,
        statusCode: 400,
    }));

/**
 * Increments the caller's TherrCoin balance. Internal-only: `PUT /users/:id/coins` is not
 * registered in the api-gateway router, and its sole caller is reactions-service's
 * `sendUserCoinUpdateRequest`, which sends `settingsTherrCoinTotal` and nothing else.
 *
 * This resolves the "Investigate security issue / Lockdown updateUser" markers that sat here.
 * The handler used to assemble the same broad `updateArgs` as `updateUser` — `phoneNumber`,
 * `userName`, `media`, `deviceMobileFirebaseToken`, `accessLevels` — but without any of
 * `updateUser`'s guards: no accounts-per-phone cap, no media-safety check, no username
 * uniqueness handling. It was a second, weaker write path onto the same columns, reachable by
 * anything that could reach the service port. It is now scoped to the one field its caller
 * sends, so the broad path no longer exists to be locked down.
 *
 * The password branch went with it: no caller has ever sent `password`/`oldPassword` here, and
 * `updateUserPassword` below is the real, gateway-registered path for that.
 */
const updateUserCoins = (req, res) => {
    const { userId } = parseHeaders(req.headers);

    return Store.users.getUserById(userId, ['id', 'settingsPushBackground'])
        .then((userSearchResults) => {
            if (!userSearchResults.length) {
                return handleHttpError({
                    res,
                    message: `No user found with id, ${userId}.`,
                    statusCode: 404,
                });
            }

            // NOTE: `UsersStore.updateUser` treats `settingsTherrCoinTotal` as a *delta* — it
            // calls `.increment()` on the column, and skips anything not `> 0`. The previous
            // code passed `userSearchResults[0] + req.body.settingsTherrCoinTotal`: the whole
            // user row, not the column, so the sum stringified to "[object Object]<delta>",
            // failed the `> 0` guard, and no coins were ever awarded through this route.
            // Negative valuations are still dropped by that same store-side guard — a
            // pre-existing behaviour, left alone here so this fix doesn't start applying
            // penalties that have never applied.
            const coinDelta = Number(req.body.settingsTherrCoinTotal);

            // IMPORTANT: Only reward users who opt-in to background push notifications
            // TODO: Weight reward based on settingsPushTopics opt-in (Each with its own valuation)
            // TODO: increment/decrement should be stored on block-chain for auditability
            if (!Number.isFinite(coinDelta) || coinDelta === 0 || !userSearchResults[0].settingsPushBackground) {
                return res.status(202).send({ id: userId });
            }

            return Store.users
                .updateUser({ settingsTherrCoinTotal: coinDelta }, {
                    id: userId,
                })
                .then((results) => {
                    const user = results[0];
                    // Remove credentials from object
                    redactUserCreds(user);

                    return res.status(202).send({ ...user, id: userId }); // Precaution, always return correct request userID to prevent pollution
                });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));
};

// The list lives on the caller's own row. The request body still carries the app's copy of it, which
// is ignored: that copy can be out of date, and nothing in it is new to the server.
const blockUser = (req, res) => {
    const userId = req.headers['x-userid'];

    return Store.users.findUser({ id: req.params.id }, ['id'])
        .then((findResults) => {
            if (!findResults.length) {
                return handleHttpError({
                    res,
                    message: 'User not found',
                    statusCode: 404,
                });
            }

            // The id as stored: the filters compare text, and the one in the path may be in capitals.
            const blockedUserId = findResults[0].id;
            if (blockedUserId === userId) {
                return handleHttpError({
                    res,
                    message: 'You cannot block yourself',
                    statusCode: 400,
                });
            }

            return Store.users.addBlockedUser(userId, blockedUserId)
                .then((rows) => res.status(200).send({ blockedUsers: rows[0].blockedUsers }));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));
};

/**
 * Takes a person off the caller's block list. The person isn't looked up first, so one who has
 * deleted their account can still be taken off. Unblocking someone who isn't on the list is fine.
 */
const unblockUser = (req, res) => {
    const userId = req.headers['x-userid'];

    return Store.users.removeBlockedUser(userId, req.params.id.toLowerCase())
        .then((rows) => {
            if (!rows.length) {
                return handleHttpError({
                    res,
                    message: 'User not found',
                    statusCode: 404,
                });
            }

            return res.status(200).send({ blockedUsers: rows[0].blockedUsers });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));
};

/**
 * The people the caller has blocked, the latest first. Someone who has deleted their account is left
 * out: there is nobody to unblock. Not limited to one app, because the block list isn't either.
 *
 * Anyone can be blocked by id, so a private profile shows here what it shows elsewhere: no name.
 * `blockedUsers` is the list itself, for the app to replace a copy that another app has made stale.
 */
const getBlockedUsers = async (req, res) => {
    const userId = req.headers['x-userid'];

    try {
        const [me] = await Store.users.findUser({ id: userId }, ['blockedUsers']);
        const ids: string[] = (Array.isArray(me?.blockedUsers) ? me.blockedUsers : []).filter((id) => isUuid(id));
        const people = ids.length
            ? await Store.users.findUsers({ ids }, [
                'id', 'userName', 'firstName', 'lastName', 'media', 'settingsIsProfilePublic', 'settingsIsAccountSoftDeleted',
            ])
            : [];
        const byId = new Map(people.map((person) => {
            const {
                id, userName, firstName, lastName, media, settingsIsProfilePublic, settingsIsAccountSoftDeleted,
            } = person;
            const isNamed = settingsIsProfilePublic && !settingsIsAccountSoftDeleted;
            return [id, {
                id,
                userName,
                firstName: isNamed ? firstName : '',
                lastName: isNamed ? lastName : '',
                media: media?.profilePicture
                    ? { profilePicture: { ...media.profilePicture, altText: isNamed ? media.profilePicture.altText : '' } }
                    : {},
            }];
        }));

        return res.status(200).send({
            blockedUsers: ids,
            users: ids.map((id) => byId.get(id)).filter(Boolean).reverse(),
        });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' });
    }
};

const reportUser = (req, res) => Store.users.findUser({ id: req.params.id }, ['id', 'wasReportedBy'])
    .then((findResults) => {
        if (!findResults.length) {
            return handleHttpError({
                res,
                message: 'User not found',
                statusCode: 404,
            });
        }

        const [reportedUser] = findResults;
        const reporterId = req.headers['x-userid'];
        const isRepeat = Array.isArray(reportedUser.wasReportedBy) && reportedUser.wasReportedBy.includes(reporterId);

        return Store.users.addReporter(reportedUser.id, reporterId)
            .then(() => {
                if (!isRepeat) {
                    notifyAdminsOfReport(req.headers, { contentType: 'user', contentId: reportedUser.id });
                }

                return res.status(200).send();
            });
    })
    .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REPORTABLE_CONTENT_TYPES = ['direct-message', 'group-message', 'group', 'moment', 'space', 'thought', 'event'];
const REPORT_REASONS = ['spam', 'scam', 'offensive', 'other'];

/**
 * Service-to-service only: messages-service and reactions-service call this once per new report.
 * They hold the report itself; this adds it to the author's record, when the caller knows the
 * author, and emails the admins. Values end up in an HTML email, so all of them are checked.
 */
const contentReported: RequestHandler = (req: any, res: any) => {
    const {
        contentId, contentType, reason, reportedUserId,
    } = req.body || {};
    const reporterId = req.headers['x-userid'];

    if (!reporterId
        || !REPORTABLE_CONTENT_TYPES.includes(contentType)
        || !UUID_PATTERN.test(String(contentId || ''))
        || (reportedUserId && !UUID_PATTERN.test(String(reportedUserId)))) {
        return handleHttpError({ res, message: 'contentType and contentId are required', statusCode: 400 });
    }

    return Promise.resolve(reportedUserId ? Store.users.addReporter(reportedUserId, reporterId) : undefined)
        .then(() => {
            notifyAdminsOfReport(req.headers, {
                contentType,
                contentId,
                reportedUserId,
                reason: REPORT_REASONS.includes(reason) ? reason : undefined,
            });

            return res.status(200).send({ contentId, isReported: true });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));
};

// UPDATE PASSWORD
const updateUserPassword = (req, res) => Store.users.findUser({ id: req.headers['x-userid'] })
    .then((findResults) => {
        const {
            locale,
            userId,
            whiteLabelOrigin,
            brandVariation,
        } = parseHeaders(req.headers);
        const {
            email,
            newPassword,
            userName,
        } = req.body;

        if (!findResults.length) {
            return handleHttpError({
                res,
                message: 'User not found',
                statusCode: 404,
            });
        }

        return updatePassword({
            hashedPassword: findResults[0].password,
            inputPassword: req.body.oldPassword,
            locale,
            oneTimePassword: findResults[0].oneTimePassword,
            res,
            emailArgs: {
                email,
                userName,
            },
            newPassword,
            userId,
            whiteLabelOrigin,
            brandVariation,
        })
            .then(async (updatedUser) => {
                // The change ended every session, this device's included. Hand it new ones.
                const sessionTokens = await createSessionTokensAfterPasswordChange(updatedUser, brandVariation);
                return res.status(200).send(sessionTokens);
            })
            .catch((err) => handleHttpError({
                res,
                message: err?.message === INVALID_NEW_PASSWORD
                    ? translate(locale, 'errorMessages.auth.invalidPassword')
                    : translate(locale, 'User/password combination is incorrect'),
                statusCode: 400,
            }));
    })
    .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));

// DELETE
const deleteUser = (req, res) => {
    const {
        userName,
        userId,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);

    // User should only be able to delete self
    if (userId !== req.params.id) {
        return handleHttpError({
            res,
            message: `Unable to delete user, ${req.params.id}. Does not match requester ID`,
            statusCode: 400,
        });
    }

    return Store.users.deleteAccount(req.params.id)
        .then(({ deletedUser, handedOverPacts, handedOverChallenges }) => {
            // Their other devices would otherwise go on receiving live messages (#3684)
            publishUserDeleted({ userId });

            // Not awaited, and neither of them throws: the people who took these over are told later
            const isFromTestAccount = isTestAccount(req.headers);
            handedOverPacts.forEach((pact) => notifyPactHandedOver(pact, userId, isFromTestAccount));
            handedOverChallenges.forEach((challenge) => notifyChallengeHandedOver(challenge, userId, isFromTestAccount));

            // Notifications live in this service, so they are deleted directly rather than
            // over the internal fan-out. Both are unscoped by brand — the identity row is
            // gone, so there is no brand under which the rows should survive.
            const localDeletes = Promise.all([
                Store.notifications.deleteByUserId(userId),
                Store.notificationQueue.deleteByUserId(userId),
            ]).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Failed to delete user notifications'],
                    traceArgs: {
                        'error.message': err?.message,
                        'error.origin': 'deleteUser',
                        'user.deletedId': userId,
                    },
                });
            });

            // A thought that is still there still shows its photo, so a failure here also skips the
            // storage cleanup below.
            const thoughtsErased = Store.thoughts.eraseByUserId(userId).then(() => true).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: [`Failed to erase user thoughts, so their media is kept (deleted user: ${userId})`],
                    traceArgs: {
                        'error.message': err?.message,
                        'error.origin': 'deleteUser',
                        'user.deletedId': userId,
                    },
                });
                return false;
            });

            // Deliberately not awaited before responding: the account row is already gone,
            // so the user's deletion has taken effect regardless of how long the fan-out
            // takes. Failures are logged per-service rather than surfaced to the client.
            // Media goes last: files still used by a surviving space or group are kept, and that
            // can only be told once the person's own content is gone.
            localDeletes
                .then(() => requestToDeleteUserData(req.headers))
                .then(() => thoughtsErased)
                .then((isErased) => (isErased ? deleteUserMedia(req.headers) : undefined));

            sendUserDeletedEmail({
                subject: '😞 User Account Deleted',
                toAddresses: [process.env.AWS_FEEDBACK_EMAIL_ADDRESS as any],
                agencyDomainName: whiteLabelOrigin,
                brandVariation,
            }, {
                userDetails: {
                    id: userId,
                    userName,
                    ...deletedUser,
                },
            });

            return res.status(200).send({
                message: `User with id, ${req.params.id}, was successfully deleted`,
            });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));
};

const requestSpace: RequestHandler = (req: any, res: any) => {
    const {
        locale,
        userId,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    // TODO: Supply user agent to determine if web or mobile
    const {
        address,
        longitude,
        latitude,
        title,
        notificationMsg,
        description,
    } = req.body;

    return Store.users.getUserById(userId)
        .then((users) => {
            if (!users.length) {
                return handleHttpError({
                    res,
                    message: 'User not found',
                    statusCode: 404,
                });
            }

            redactUserCreds(users[0]);

            const user = users[0];

            // Fire-and-forget the claim-request notification emails. These are
            // best-effort admin/business notifications and must NOT gate the HTTP
            // response. Previously they were awaited via Promise.all before the
            // 200 was sent, so any AWS SES latency (slow/unreachable endpoint, SDK
            // retry backoff) blocked the response. With no client-side request
            // timeout on mobile, that surfaced as the "request a space" submit
            // hanging indefinitely. Respond immediately; log email failures.
            Promise.all([
                sendClaimPendingReviewEmail({
                    subject: 'Business Space Request in Review',
                    locale,
                    toAddresses: [user.email],
                    agencyDomainName: whiteLabelOrigin,
                    brandVariation,
                    recipientIdentifiers: {
                        id: user.id,
                        accountEmail: user.email,
                    },
                }, {
                    spaceName: title || notificationMsg,
                }),
                sendSpaceClaimRequestEmail({
                    subject: '[Urgent Request] User Claimed a Space',
                    toAddresses: [process.env.AWS_FEEDBACK_EMAIL_ADDRESS as any],
                    agencyDomainName: whiteLabelOrigin,
                    brandVariation,
                }, {
                    address,
                    longitude,
                    latitude,
                    title: title || notificationMsg,
                    description,
                    userId,
                }),
            ]).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Failed to send space claim request emails'],
                    traceArgs: {
                        'error.message': err?.message,
                        'user.id': userId,
                    },
                });
            });

            return res.status(200).send({
                message: 'Request sent to admin',
                user: {
                    accessLevels: user.accessLevels,
                    isBusinessAccount: user.isBusinessAccount,
                    email: user.email,
                },
            });
        })
        .catch((err) => handleHttpError({
            err,
            res,
            message: 'SQL:USER_ROUTES:ERROR',
        }));
};

const approveSpaceRequest: RequestHandler = (req: any, res: any) => {
    const {
        locale,
        userId,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    // TODO: Supply user agent to determine if web or mobile
    const {
        address,
        longitude,
        latitude,
        title,
        notificationMsg,
        description,
        id: spaceId,
        fromUserId,
        requestedByUserId,
        isClaimPending,
    } = req.body;

    // maps-service sends the space row as it was BEFORE approval. A pending row whose
    // requester is not its owner is a consumer's "Request a Space" suggestion (created
    // under the super admin): on approval it is published as unclaimed inventory and the
    // requester owns nothing, so the "your business space is live" wording is wrong for
    // them. Everything else — a business's own dashboard request, or a claim on an
    // existing space — is a claim.
    const isConsumerRequest = !!isClaimPending && !!requestedByUserId && requestedByUserId !== fromUserId;

    return Store.users.getUserById(requestedByUserId || fromUserId)
        .then((users) => {
            if (!users.length) {
                return handleHttpError({
                    res,
                    message: 'User not found',
                    statusCode: 404,
                });
            }

            redactUserCreds(users[0]);

            return sendClaimApprovedEmail({
                subject: isConsumerRequest ? 'Your suggested space is now live' : 'Approved: Business Space Request',
                locale,
                toAddresses: [users[0].email],
                agencyDomainName: whiteLabelOrigin,
                brandVariation,
                recipientIdentifiers: {
                    id: users[0].id,
                    accountEmail: users[0].email,
                },
            }, {
                spaceName: title || notificationMsg,
                spaceId,
                variant: isConsumerRequest ? 'request' : 'claim',
            }).then(() => users[0]);
        })
        .then((user) => res.status(200).send({
            message: 'Request approved by admin',
            user: {
                id: user.id,
            },
        }))
        .catch((err) => handleHttpError({
            err,
            res,
            message: 'SQL:USER_ROUTES:ERROR',
        }));
};

// Internal (service-to-service): clears a user's stored FCM device token when
// the push-notifications-service confirms it's no longer registered with FCM.
// Matches on (userId, token) so we don't clobber a freshly rotated token.
const clearUserDeviceToken: RequestHandler = (req, res) => {
    const { userId, deviceToken } = req.body || {};
    if (!userId || !deviceToken) {
        return handleHttpError({
            res,
            message: 'userId and deviceToken are required',
            statusCode: 400,
        });
    }
    // The two writes are independent on purpose. The brand-scoped row is the one push
    // routing reads (resolveDeviceTokenForBrand); the legacy users column routes nothing.
    // These used to run in sequence with the brand-scoped delete chained after the legacy
    // update, so when the legacy update failed — a NOT NULL violation on every call from
    // April to 2026-10-27 — the row that actually mattered was never deleted, every send
    // to an uninstalled app 502'd, and that was about half of all habits queue rows.
    // Token strings are unique to a device install regardless of brand, so deletion by
    // token alone is safe.
    return Promise.allSettled([
        Store.users.clearDeviceToken(userId, deviceToken),
        Store.userDeviceTokens.deleteByToken(deviceToken),
    ])
        .then(([legacyResult, brandScopedResult]) => {
            const legacyCleared = legacyResult.status === 'fulfilled' && (legacyResult.value as any[])?.length > 0;
            const brandScopedRowsDeleted = brandScopedResult.status === 'fulfilled' ? brandScopedResult.value : 0;
            const failure = [legacyResult, brandScopedResult]
                .find((result): result is PromiseRejectedResult => result.status === 'rejected');

            logSpan({
                level: failure ? 'error' : 'info',
                messageOrigin: 'API_SERVER',
                messages: [failure ? 'Partially cleared invalid FCM device token' : 'Cleared invalid FCM device token'],
                traceArgs: {
                    'user.id': userId,
                    'pushNotification.tokenCleared': legacyCleared,
                    'pushNotification.tokenRowsDeleted': brandScopedRowsDeleted,
                    'error.message': failure?.reason?.message,
                },
            });

            // Only a failure of the routing table's delete is a failed cleanup: the dead
            // token would still be resolved for the next send.
            if (brandScopedResult.status === 'rejected') {
                return handleHttpError({ err: brandScopedResult.reason, res, message: 'SQL:USER_ROUTES:ERROR' });
            }
            return res.status(200).send({ cleared: legacyCleared || brandScopedRowsDeleted > 0 });
        });
};

// Diagnostics (SUPER_ADMIN at the gateway): does this user have a device token
// registered, and under which brand?
//
// This is the link in the push chain that fails most quietly. `syncDeviceTokenForBrand`
// is fire-and-forget by design, so a failed write leaves no trace in the user-facing
// response; and the brand it files under comes from the client's `x-brand-variation`
// header, so a mismatched build registers a perfectly valid token that push routing
// will never look up.
//
// Token values are never returned — only a fingerprint (prefix + length), which is
// enough to confirm the device the user is holding matches the row, and useless to
// anyone who intercepts the response.
const getUserPushDiagnostics: RequestHandler = (req, res) => {
    const { id } = req.params;
    const { brandVariation } = getBrandContext(req.headers);

    return Promise.all([
        Store.users.findUser({ id }, ['id', 'deviceMobileFirebaseToken', 'settingsLocale']),
        Store.userDeviceTokens.getAllTokensForUserAcrossBrands(id),
    ])
        .then(([userResults, tokenRows]) => {
            const user = userResults?.[0];
            if (!user) {
                return handleHttpError({
                    res,
                    message: 'User not found',
                    statusCode: 404,
                });
            }

            const fingerprint = (token?: string | null) => (token
                ? { prefix: String(token).slice(0, 12), length: String(token).length }
                : null);

            const rows = (tokenRows || []).map((row: any) => ({
                brandVariation: row.brandVariation,
                platform: row.platform,
                updatedAt: row.updatedAt,
                createdAt: row.createdAt,
                token: fingerprint(row.token),
            }));

            const brandsRegistered = Array.from(new Set(rows.map((r) => r.brandVariation)));

            return res.status(200).send({
                userId: id,
                // The brand this request was made under, for comparison against
                // brandsRegistered — a user who only appears under 'therr' will
                // never receive a 'habits' push, and vice versa.
                requestedBrand: String(brandVariation || ''),
                isRegisteredForRequestedBrand: brandsRegistered.includes(String(brandVariation)),
                brandsRegistered,
                deviceTokens: rows,
                legacy: {
                    // Pre-Phase-2 column. Push routing falls back to it when no
                    // brand-scoped row exists, which means a user can receive
                    // pushes for the *wrong* brand while looking correctly
                    // unregistered above.
                    hasDeviceMobileFirebaseToken: !!user.deviceMobileFirebaseToken,
                    token: fingerprint(user.deviceMobileFirebaseToken),
                },
                settingsLocale: user.settingsLocale || null,
            });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));
};

// Diagnostics (SUPER_ADMIN at the gateway): send a real test push to a user by id.
//
// The push-notifications-service test endpoint takes a raw FCM device token, which
// nothing in the system hands you — the diagnostics endpoints deliberately return
// only a fingerprint, and reading one off a handset means adb/Xcode. This variant
// resolves the brand-scoped token server-side, so verifying delivery needs only a
// user id and takes seconds.
//
// It resolves the token through the same `resolveDeviceTokenForBrand` the real
// notification path uses, so a token this can't find is a token production can't
// find either — a negative result here is itself the diagnosis.
const sendUserPushDiagnosticsTest: RequestHandler = (req, res) => {
    const { id } = req.params;
    const {
        authorization,
        brandVariation,
        locale,
    } = parseHeaders(req.headers);

    const { type, dryRun, viaProductionPath } = req.body || {};
    // Normalized here rather than relying on a destructure default, which only
    // fills in for `undefined` — an explicit `null` would otherwise be forwarded
    // as a falsy value and turn the safe default into a real push to a handset.
    const isDryRun = dryRun !== false;

    return Store.users.findUser({ id }, ['id'])
        .then(async (userResults: any[]) => {
            const user = userResults?.[0];
            if (!user) {
                return handleHttpError({ res, message: 'User not found', statusCode: 404 });
            }

            const deviceToken = await resolveDeviceTokenForBrand(brandVariation as string, id);

            if (!deviceToken) {
                // Not an error condition to paper over — this IS the answer when a
                // user reports missing pushes, and it stops the caller chasing FCM.
                return res.status(200).send({
                    sent: false,
                    reason: 'no-device-token',
                    message: `No device token is registered for user ${id} under brand `
                        + `"${brandVariation}". The app has never completed FCM registration for `
                        + 'this brand — check OS notification permission and that the build\'s '
                        + 'CURRENT_BRAND_VARIATION matches. Nothing would reach this device.',
                });
            }

            return internalRestRequest({ headers: req.headers as any }, {
                method: 'post',
                url: `${globalConfig[process.env.NODE_ENV].basePushNotificationsServiceRoute}`
                    + '/notifications/diagnostics/send-test',
                headers: {
                    authorization,
                    'x-localecode': locale,
                    'x-userid': id,
                },
                data: {
                    deviceToken, type, dryRun: isDryRun, viaProductionPath,
                },
            })
                .then((response: any) => res.status(200).send({ sent: true, ...response.data }))
                // A non-2xx from the push service is a real diagnostic result, not a
                // gateway failure — forward its body verbatim so the FCM error code survives.
                .catch((err: any) => res.status(err?.response?.status || 502).send(
                    err?.response?.data || { sent: false, reason: 'push-service-unreachable', message: err?.message },
                ));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));
};

export {
    createUser,
    getMe,
    getUser,
    getUserByPhoneNumber,
    getUserByUserName,
    getUserPushDiagnostics,
    sendUserPushDiagnosticsTest,
    getUsers,
    findUsers,
    searchUsers,
    searchUserPairings,
    updateUser,
    updateLastKnownLocation,
    updatePhoneVerification,
    updateUserCoins,
    blockUser,
    unblockUser,
    getBlockedUsers,
    reportUser,
    updateUserPassword,
    deleteUser,
    createOneTimePassword,
    verifyUserAccount,
    resendVerification,
    requestSpace,
    approveSpaceRequest,
    clearUserDeviceToken,
    contentReported,
};
