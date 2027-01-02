import logSpan from 'therr-js-utilities/log-or-update-span';
import { OAuth2Client } from 'google-auth-library';
import appleSignin from 'apple-signin-auth';
import {
    AccessLevels, BrandVariations, CurrentSocialValuations, ReferralRewards, UserConnectionTypes,
} from 'therr-js-utilities/constants';
import { isAchievementClassEnabledForBrand } from 'therr-js-utilities/config';
import isValidPassword from 'therr-js-utilities/is-valid-password';
import isValidSignupAge from 'therr-js-utilities/is-valid-signup-age';
import normalizePhoneNumber from 'therr-js-utilities/normalize-phone-number';
import normalizeEmail from 'normalize-email';
import normalizeEmailAsGateway from 'validator/lib/normalizeEmail';
import { getBrandContext } from 'therr-js-utilities/http';
import { internalRestRequest, InternalConfigHeaders } from 'therr-js-utilities/internal-rest-request';
import Store from '../../store';
import { sanitizeUserAcquisition } from '../../store/UserAcquisitionStore';
import { hashPassword } from '../../utilities/userHelpers';
import { validatePassword } from '../../utilities/passwordUtils';
import generateCode from '../../utilities/generateCode';
import TAGGABLE_USER_NAME_PATTERN from '../../utilities/taggableUserName';
import { sendVerificationEmail } from '../../api/email';
import generateOneTimePassword from '../../utilities/generateOneTimePassword';
import sendSSONewUserEmail from '../../api/email/sendSSONewUserEmail';
import sendNewUserInviteEmail from '../../api/email/for-social/sendNewUserInviteEmail';
import sendNewUserAdminNotificationEmail from '../../api/email/admin/sendNewUserAdminNotificationEmail';
import * as globalConfig from '../../../../../global-config';
import handleHttpError from '../../utilities/handleHttpError';
import { getMappedSocialSyncResults } from '../socialSync';
import { createOrUpdateAchievement } from './achievements';
import {
    asUsernameReferralCode,
    connectReferralInviter,
    findReferralInviterId,
    rewardReferralInviter,
} from './usernameReferral';
import { awardLeaderboardPoints } from './leaderboards';
import { LeaderboardXpValues } from '../../utilities/leaderboardHelpers';
import { isTestUserSignup } from '../../utilities/testUserDetection';
import { oAuthFacebook } from '../../api/oauth2';
import * as facebook from '../../api/facebook';

const googleOAuth2ClientId = `${globalConfig[process.env.NODE_ENV].googleOAuth2WebClientId}`;
const googleOAuth2Client = new OAuth2Client(googleOAuth2ClientId);
const googleOAuth2ClientIdAndroid = `${globalConfig[process.env.NODE_ENV].googleOAuth2WebClientIdAndroid}`;
const googleOAuth2ClientAndroid = new OAuth2Client(googleOAuth2ClientIdAndroid);
const googleOAuth2ClientIdiOS = `${globalConfig[process.env.NODE_ENV].googleOAuth2IosClientId}`;
const googleOAuth2ClientiOS = new OAuth2Client(googleOAuth2ClientIdiOS);
// Apple issues an identity token to the bundle id of the app that asked for it, so every brand with
// its own iOS app needs an entry here or its Sign in with Apple is refused (#3221).
const APPLE_SIGN_IN_BUNDLE_IDS = ['com.therr.mobile.Therr', 'com.therr.habits'];

interface IRequiredUserDetails {
    email: string;
    password?: string;
    firstName?: string;
    lastName?: string;
    phoneNumber?: string;
    userName?: string;
    isBusinessAccount?: boolean;
    isCreatorAccount?: boolean;
    isDashboardRegistration?: boolean;
    settingsEmailMarketing?: boolean;
    settingsEmailBusMarketing?: boolean;
    settingsBirthdate?: string;
    settingsLocale?: string;
    accessLevels?: string[];
}

export interface IUserByInviteDetails {
    fromName: string;
    fromEmail: string;
    toEmail: string;
}

/**
 * Everything about *how* a registration arrived, as opposed to *what* the user submitted.
 * Collected into one bag because the flags are mutually informative (each one relaxes some
 * part of the verification ceremony) and because a seven-argument positional signature had
 * become impossible to read at the call sites.
 */
export interface ICreateUserOptions {
    /** Registration came from an OAuth provider that already vouched for the email. */
    isSSO?: boolean;
    /** Account is being stubbed out on someone else's behalf (email invite). */
    userByInviteDetails?: IUserByInviteDetails;
    /** Registrant typed a friend's referral code. */
    hasInviteCode?: boolean;
    /** Magic invite-link token; proves control of whichever channel it was delivered on. */
    inviteToken?: string;
    /**
     * Registration arrived with proof of contact-channel ownership (e.g. a pact claim
     * token/code delivered to this exact email/phone). Treated like SSO for verification
     * purposes: access levels are granted up-front and no verification email is sent.
     */
    isPreVerified?: boolean;
    /**
     * The API gateway validated a texted one-time code for `userDetails.phoneNumber` before
     * this call (passwordless sign-up). Grants MOBILE_VERIFIED and admits the user to the
     * app immediately — but, unlike `isPreVerified`, the email is still unproven, so the
     * verification email is sent as usual.
     */
    isPhoneVerified?: boolean;
    /**
     * Where this signup came from — the `utm_*` / referrer record the web
     * clients captured on first landing (therr-react/utilities/attribution).
     *
     * Untrusted and advisory. It is sanitized by `sanitizeUserAcquisition`,
     * written fire-and-forget after the account exists, and grants nothing. A
     * bad or absent value costs a row of telemetry, never a registration.
     */
    userAcquisition?: any;
    /**
     * The app reported a Firebase Test Lab device (Google Play's pre-launch report). One of the
     * inputs to `main.users."isTestUser"`, a report label that grants and withholds nothing;
     * see utilities/testUserDetection.ts.
     */
    isTestDevice?: boolean;
}

interface IGetUserHelperArgs {
    isAuthorized: boolean;
    requestingUserId?: string;
    res: any;
    targetUserParams: {
        id?: string;
        userName?: string;
    };
}

const isBrandValid = (brand: string) => Object.values(BrandVariations).includes(brand as BrandVariations);

// Pull the list of brand names this user has actively logged into from the brandVariations
// JSONB array. Used by public profile pages to gate cross-app discovery CTAs.
// Excludes inactive memberships and any value not in the BrandVariations enum.
const deriveAppBrands = (brandVariations: any): string[] => {
    if (!Array.isArray(brandVariations)) return [];
    const seen = new Set<string>();
    brandVariations.forEach((entry: any) => {
        if (!entry || typeof entry.brand !== 'string') return;
        if (entry.isActive === false) return;
        if (!isBrandValid(entry.brand)) return;
        seen.add(entry.brand);
    });
    return Array.from(seen);
};

/**
 * Removed sensitive information from user response so we don't return it in REST responses
 */
const redactUserCreds = (dbUser) => {
    delete dbUser.password; // eslint-disable-line no-param-reassign
    delete dbUser.oneTimePassword; // eslint-disable-line no-param-reassign
    delete dbUser.integrationsAccess; // eslint-disable-line no-param-reassign
    delete dbUser.verificationCodes; // eslint-disable-line no-param-reassign

    return dbUser;
};

/**
 * The single definition of "these two users are connected".
 *
 * Deliberately identical to the predicate `UserConnectionsStore.searchUserConnections`
 * filters the connections list on (`requestStatus = 'complete' AND isConnectionBroken = false`).
 * The profile response used to answer a looser question — "is there any row that isn't
 * MIGHT_KNOW" — so a pending, denied, blocked or *broken* row all reported the profile as
 * connected even though the connections list had already dropped it. Two definitions of
 * connected on the same pair of users is what produced the mismatch between the two screens.
 */
const isCompletedConnection = (connection?: { [key: string]: any }) => !!connection
    && connection.requestStatus === UserConnectionTypes.COMPLETE
    && !connection.isConnectionBroken;

/**
 * True if the user profile setting is public or the requesting user is friends with the target user profile
 * @returns boolean
 */
const isUserInfoPublic = (user, connection) => connection?.isMe || user.settingsIsProfilePublic
    || isCompletedConnection(connection);

/**
 * True when the profile owner sent the viewer a connection request that is still awaiting the viewer's answer,
 * so the client can offer an accept action instead of a dead "Request Pending" label
 * @returns boolean
 */
const isIncomingConnectionRequest = (targetUserId, connection?: { [key: string]: any }) => !!connection
    && connection.requestStatus === UserConnectionTypes.PENDING
    && connection.requestingUserId === targetUserId;

const getUserProfileResponse = (userResult, friendship: undefined | { [key: string]: any }, connectionCount: number, socialSyncs) => {
    // Only select specific properties should be returned
    const sanitizedUserResult: any = {
        id: userResult.id,
        userName: userResult.userName,
        firstName: userResult.firstName,
        lastName: userResult.lastName,
        isBusinessAccount: userResult.isBusinessAccount,
        isCreatorAccount: userResult.isCreatorAccount,
        isSuperUser: userResult.isSuperUser,
        isBlocked: userResult.isBlocked,
        media: userResult.media, // TODO: Hide alt text if it includes first/lastname
        createdAt: userResult.createdAt,
        updatedAt: userResult.updatedAt,
        settingsBio: userResult.settingsBio,
        settingsWebsite: userResult.settingsWebsite,
        settingsIsAccountSoftDeleted: userResult.settingsIsAccountSoftDeleted,
    };

    // Public User Profile
    if (isUserInfoPublic(userResult, friendship)) {
        return {
            ...sanitizedUserResult,

            // More details
            // `isMe` carries no connection row; keep reporting your own profile as connected
            // so the client never offers you a Connect button pointed at yourself.
            isNotConnected: !friendship?.isMe && !isCompletedConnection(friendship),
            // Same predicate as `isNotConnected` above, for the same reason: a COMPLETE but
            // broken row would otherwise still report a connection *strength*, so mobile's
            // `connectionType > 0` checks kept drawing the connection-tier icon on a profile
            // the rest of this response now calls not connected.
            connectionType: isCompletedConnection(friendship)
                ? friendship?.type
                : 0,
            isPendingConnection: friendship
                ? (friendship.requestStatus === UserConnectionTypes.DENIED
                    || friendship.requestStatus === UserConnectionTypes.PENDING
                    || friendship.requestStatus === UserConnectionTypes.BLOCKED)
                : false,
            hasIncomingConnectionRequest: isIncomingConnectionRequest(userResult.id, friendship),
            connectionCount,
            socialSyncs,
            appBrands: deriveAppBrands(userResult.brandVariations),
        };
    }

    // Private User Profile
    const media = {
        ...(sanitizedUserResult?.media || {}),
    };

    if (media?.profilePicture?.altText) {
        media.profilePicture.altText = '';
    }

    return {
        id: sanitizedUserResult.id,
        userName: sanitizedUserResult.userName,
        firstName: sanitizedUserResult.settingsIsProfilePublic ? sanitizedUserResult.firstName : '',
        lastName: sanitizedUserResult.settingsIsProfilePublic ? sanitizedUserResult.lastName : '',
        settingsBio: sanitizedUserResult.settingsBio,
        settingsIsProfilePublic: sanitizedUserResult.settingsIsProfilePublic,
        media,

        // More details
        isNotConnected: true,
        isPendingConnection: friendship
            ? (friendship.requestStatus === UserConnectionTypes.DENIED
                || friendship.requestStatus === UserConnectionTypes.PENDING
                || friendship.requestStatus === UserConnectionTypes.BLOCKED)
            : false,
        hasIncomingConnectionRequest: isIncomingConnectionRequest(userResult.id, friendship),
        connectionCount,
        socialSyncs,
    };
};

/**
 * How the viewer stands to `target`, for what of their profile opens (`isUserInfoPublic`). Somebody the
 * target has blocked is a stranger here whatever their connection says, because blocking doesn't end
 * the connection (#3972). Unblocking brings the connection back as it was.
 */
const getUserFriendship = (
    isMe: boolean,
    target: { id: string; blockedUsers?: string[] | null },
    requestingUserId?: string,
): Promise<undefined | { [key: string]: any }> => {
    if (!requestingUserId) {
        return Promise.resolve(undefined);
    }

    if (isMe) {
        return Promise.resolve({ isMe: true });
    }

    if (Array.isArray(target.blockedUsers) && target.blockedUsers.includes(requestingUserId)) {
        return Promise.resolve(undefined);
    }

    return Store.userConnections.getUserConnections({
        acceptingUserId: target.id,
        requestingUserId,
    }, true).then((response) => response[0]);
};

const getUserHelper = ({
    isAuthorized,
    requestingUserId,
    targetUserParams,
    res,
}: IGetUserHelperArgs): Promise<any> => Store.users.getUserByConditions({ ...targetUserParams, settingsIsAccountSoftDeleted: false })
    .then((results) => {
        if (!results.length) {
            return handleHttpError({
                res,
                message: `No user found with the provided params: ${JSON.stringify(targetUserParams)}`,
                statusCode: 404,
            });
        }

        const userResult = results[0];

        if (!isAuthorized && !userResult.settingsIsProfilePublic) {
            return handleHttpError({
                res,
                message: 'NotAuthorized to view non-public users',
                statusCode: 400,
            });
        }

        const isMe = Boolean(isAuthorized && requestingUserId && requestingUserId === userResult.id);

        const userPromises: Promise<any>[] = [];
        const countPromise = Store.userConnections.countUserConnections(userResult.id, {
            requestStatus: UserConnectionTypes.COMPLETE,
        });
        const syncsPromise = Store.socialSyncs.getSyncs(userResult.id).then((syncResults) => getMappedSocialSyncResults(isMe, syncResults));
        const friendPromise: Promise<undefined | { [key: string]: any }> = getUserFriendship(isMe, userResult, requestingUserId);

        userPromises.push(friendPromise, countPromise, syncsPromise);

        return Promise.all(userPromises).then(([friendship, countResults, syncs]) => {
            const user = results[0];
            // Remove credentials from object
            redactUserCreds(user);

            // TODO: Only send particular information (based on user privacy settings)
            const userResponse = getUserProfileResponse(user, friendship, parseInt(countResults[0]?.count || 0, 10), syncs);
            return res.status(200).send(userResponse);
        });
    })
    .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' }));

// A username is letters (a-z), digits, underscores, and single periods between them, because that is all a tag can
// hold (`parseMentions` in therr-js-utilities): "@sam-smith" and "@sam." tag "sam", who may be someone else, and
// "@.sam" tags nobody. Someone who already has another kind of name keeps it, because the apps send the username
// with every profile save.
const TAGGABLE_USER_NAME = new RegExp(TAGGABLE_USER_NAME_PATTERN);

const isRefusedUserName = (userName?: string | null, currentUserName?: string | null): boolean => {
    if (!userName) {
        return false;
    }

    const nextUserName = userName.trim().toLowerCase();

    return !TAGGABLE_USER_NAME.test(nextUserName) && nextUserName !== currentUserName?.trim().toLowerCase();
};

// Access-level transitions for profile/settings saves.
// Returns a JSON-stringified accessLevels array when a transition applies, or
// undefined when the caller should leave accessLevels untouched.
//
// Two transitions, and they are independent:
//
// 1. Profile completion — EMAIL_VERIFIED_MISSING_PROPERTIES → EMAIL_VERIFIED.
//    The reverse demotion (EMAIL_VERIFIED → EMAIL_VERIFIED_MISSING_PROPERTIES)
//    was intentionally removed in commit f89e98805: a routine settings save
//    (e.g. theme change) round-trips name/phone fields and would re-evaluate
//    as "incomplete" against any existing-user row with a falsy required
//    field, demoting the user and bouncing them back to CreateProfile.
//
// 2. Phone change — revokes MOBILE_VERIFIED. That access level is evidence that
//    a *specific* number was verified via the SMS flow, so it cannot survive the
//    number being edited to an arbitrary new one through a plain profile save.
//    The save itself still succeeds; only the trust attached to the old number is
//    withdrawn, and the user re-earns it through the normal phone-verification
//    flow. Phone-gated actions (currently bulk `multi-invite`, gated on
//    MOBILE_VERIFIED at the gateway) return 403 until they do — which the mobile
//    PhoneContacts screen already surfaces as a "Verify Your Phone" toast.
const computeAccessLevelsAfterProfileUpdate = (
    existingAccessLevels: string[] | undefined,
    isMissingUserProps: boolean,
    isChangingPhoneNumber = false,
): string | undefined => {
    const next = new Set(existingAccessLevels || []);
    let hasChanged = false;

    if (isChangingPhoneNumber && next.delete(AccessLevels.MOBILE_VERIFIED)) {
        hasChanged = true;
    }

    if (!isMissingUserProps && next.delete(AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES)) {
        next.add(AccessLevels.EMAIL_VERIFIED);
        hasChanged = true;
    }

    return hasChanged ? JSON.stringify([...next]) : undefined;
};

// Access levels for a returning SSO login. The provider has verified the e-mail, so the user
// is at least EMAIL_VERIFIED_MISSING_PROPERTIES — but EMAIL_VERIFIED (full app access, skipping
// CreateProfile) only once the profile is complete. This used to be an if/else-if, which on a
// username-less user's *second* login (already holding MISSING_PROPERTIES) fell through to the
// else and granted EMAIL_VERIFIED, putting blank names on the leaderboard (#3033).
// Never demotes: a complete user who still holds MISSING_PROPERTIES keeps it alongside.
const computeSSOLoginAccessLevels = (
    existingAccessLevels: string[] | undefined,
    isMissingUserProps: boolean,
): string[] => {
    const next = new Set(existingAccessLevels || []);
    if (isMissingUserProps) {
        next.add(AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES);
    } else {
        next.add(AccessLevels.EMAIL_VERIFIED);
    }
    return [...next];
};

// A profile is considered "complete" (eligible for EMAIL_VERIFIED) once it has a
// username. Phone number and first/last name are intentionally NOT required here
// so new users — especially invited users — can reach the app immediately with
// minimal friction. Phone verification is deferred: it is prompted contextually
// and enforced only on phone-sensitive actions (e.g. sending invites), which are
// gated on MOBILE_VERIFIED at the API gateway rather than on EMAIL_VERIFIED.
// See onboarding friction review (2026-06) and deferred-phone-verification (2026-07).
const isUserProfileIncomplete = (updateArgs, existingUser?) => {
    if (!existingUser) {
        return !updateArgs?.userName;
    }

    // NOTE: The user update query does not nullify missing properties when the respective property already exists in the DB
    return !(updateArgs.userName || existingUser.userName);
};

// Registration XP for an invite placeholder (created by `createUserHelper` with
// `userByInviteDetails`, which skips the award because the invitee hasn't registered yet) is paid
// on the invitee's first sign-in instead (#3101). Two durable facts identify that sign-in:
//   - `hasAgreedToTerms === false` — only a placeholder is created without it, so a self-registered
//     or SSO-created account (paid at creation) never matches. CreateProfile sets it once agreed.
//   - `loginCount === 0` — the row before this session's bump, so the award happens once. The
//     looser `loginCount < 2` the first-login side effects use would pay twice.
// Strict comparisons: a partial row missing either column pays nothing.
const shouldPayClaimedInviteRegistrationXp = (userRow: any): boolean => (
    userRow?.hasAgreedToTerms === false && Number(userRow?.loginCount) === 0
);

const createUserHelper = (
    headers: InternalConfigHeaders,
    userDetails: IRequiredUserDetails,
    options: ICreateUserOptions = {},
) => {
    const {
        isSSO = false,
        userByInviteDetails,
        hasInviteCode = false,
        inviteToken,
        isPreVerified = false,
        isPhoneVerified = false,
        userAcquisition,
        isTestDevice = false,
    } = options;
    // Report label only. An invite placeholder is created from the *inviter's* device, so that
    // device says nothing about the invitee; their email still counts.
    const isTestUser = isTestUserSignup({
        email: userDetails.email,
        isTestDevice: !userByInviteDetails && isTestDevice,
    });
    // TODO: Supply user agent to determine if web or mobile
    const codeDetails = generateCode({ email: userDetails.email, type: 'email' });
    const verificationCode = { type: codeDetails.type, code: codeDetails.code };
    // Create a different/random permanent password as a placeholder.
    // Phone-first signups are passwordless by design — the user proved the handset and will
    // keep signing in with a texted code — so they get a placeholder too unless they chose
    // to set one during the email step.
    const shouldGeneratePassword = (isSSO || !!userByInviteDetails || (isPhoneVerified && !userDetails.password));
    const password = shouldGeneratePassword ? generateOneTimePassword(8) : (userDetails.password || '');
    const hasAgreedToTerms = !userByInviteDetails;
    let user;

    // Magic invite-link state, populated below once the token resolves.
    // matchedInvite is the pending invite this signup fulfills; the two
    // *ChannelVerified flags implement the "skip on the invited channel"
    // policy — the token proves control only of the contact point it was
    // delivered to.
    let matchedInvite: any;
    let emailChannelVerified = false;
    let phoneChannelVerified = false;

    if (!shouldGeneratePassword && !isValidPassword(password)) {
        throw new Error('invalid-password');
    }

    // Defense-in-depth: the API gateway already validates this, but enforce the
    // minimum signup age here too so no registration path can bypass it.
    if (userDetails.settingsBirthdate && !isValidSignupAge(userDetails.settingsBirthdate)) {
        throw new Error('invalid-birthdate');
    }

    const resolveInvitePromise = inviteToken
        ? Store.invites.getInviteByToken(inviteToken).catch(() => undefined)
        : Promise.resolve(undefined);

    return resolveInvitePromise
        .then((inviteRow: any) => {
            if (inviteRow && !inviteRow.isAccepted) {
                matchedInvite = inviteRow;
                const inviteEmail = inviteRow.email ? normalizeEmail(inviteRow.email) : '';
                if (inviteEmail && inviteEmail === normalizeEmail(userDetails.email)) {
                    emailChannelVerified = true;
                }
                if (inviteRow.phoneNumber && userDetails.phoneNumber
                    && normalizePhoneNumber(inviteRow.phoneNumber) === normalizePhoneNumber(userDetails.phoneNumber)) {
                    phoneChannelVerified = true;
                }
            }

            return Store.verificationCodes.createCode(verificationCode);
        })
        .then(() => hashPassword(password))
        .then((hash) => {
            const isMissingUserProps = isUserProfileIncomplete(userDetails);
            const userAccessLevels = new Set([
                AccessLevels.DEFAULT,
                ...(userDetails.accessLevels || []),
            ]);
            if (userDetails.isDashboardRegistration) {
                userAccessLevels.add(AccessLevels.DASHBOARD_SIGNUP);
            }
            // Phone-first signup: the texted code proved the handset, which is what admits
            // the user to the app. EMAIL_VERIFIED* is the gate `login` checks, so it is
            // granted here on the strength of the phone rather than the email — the email
            // itself is still unproven and still gets its verification message below.
            // Squatting a *registered* address remains impossible: the unique constraint on
            // main.users.email rejects the insert, exactly as on the password signup path.
            if (isSSO || isPreVerified || isPhoneVerified) {
                if (isMissingUserProps) {
                    userAccessLevels.add(AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES);
                } else {
                    userAccessLevels.add(AccessLevels.EMAIL_VERIFIED);
                }
            }
            // Trust the invited channel: an emailed token proves the email, an
            // SMS token proves the phone. We never grant a level for a channel
            // the token did not reach.
            if (emailChannelVerified) {
                userAccessLevels.add(isMissingUserProps
                    ? AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES
                    : AccessLevels.EMAIL_VERIFIED);
            }
            if (phoneChannelVerified || isPhoneVerified) {
                userAccessLevels.add(AccessLevels.MOBILE_VERIFIED);
            }
            const nowIso = new Date().toISOString();
            return Store.users.createUser({
                accessLevels: JSON.stringify([...userAccessLevels]),
                brandVariations: (headers['x-brand-variation'] && isBrandValid(headers['x-brand-variation']))
                    ? JSON.stringify([{
                        brand: headers['x-brand-variation'],
                        firstSeenAt: nowIso,
                        lastSeenAt: nowIso,
                        isActive: true,
                    }])
                    : undefined,
                email: userDetails.email,
                firstName: userDetails.firstName || undefined,
                hasAgreedToTerms,
                isBusinessAccount: userDetails.isBusinessAccount,
                isCreatorAccount: userDetails.isCreatorAccount,
                // Written only when true. Migrations run after the rollout
                // (docs/DEPLOY_PIPELINE.md § Migrations), so for a few minutes the new code
                // runs against a table without the column; naming it on every INSERT would
                // fail every signup in that window, not just a test one. The column's default
                // is false.
                ...(isTestUser ? { isTestUser: true } : {}),
                settingsEmailMarketing: userDetails.settingsEmailMarketing,
                settingsEmailBusMarketing: userDetails.settingsEmailBusMarketing,
                settingsBirthdate: userDetails.settingsBirthdate || undefined,
                settingsLocale: userDetails.settingsLocale || undefined,
                lastName: userDetails.lastName || undefined,
                password: hash,
                phoneNumber: userDetails.phoneNumber || undefined,
                userName: userDetails.userName || undefined,
                verificationCodes: JSON.stringify({
                    // A provider vouched for an SSO e-mail, and an invite link was opened from the invited
                    // one, so the code counts as used (`isEmailProven`). A pact claim (`isPreVerified`)
                    // doesn't count: it can match on the phone number alone.
                    [codeDetails.type]: (isSSO || emailChannelVerified) ? {} : { code: codeDetails.code },
                }),
            });
        })
        // TODO: RSERV-53 - Create userResource with default values (from library constant DefaultUserResources)
        .then(async (results) => {
            user = results[0];
            // Remove credentials from object
            redactUserCreds(user);

            // Marketing attribution. Fire-and-forget, and deliberately not
            // awaited: this row is the only place the campaign that produced a
            // signup is recorded, but it is still telemetry, and a failed
            // INSERT must never turn a successful registration into an error
            // the user sees.
            if (userAcquisition) {
                Store.userAcquisition.createAcquisition(sanitizeUserAcquisition(userAcquisition, {
                    userId: user.id,
                    brandVariation: headers['x-brand-variation'],
                })).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error while recording user acquisition'],
                        traceArgs: { 'error.message': err?.message, 'user.id': user.id },
                    });
                });
            }

            // Magic invite-link acceptance: mark the invite accepted, connect
            // the two users so the invitee lands in-app already connected, and
            // reward the inviter. A failure here must not break the
            // registration response. This sets isAccepted=true up front, so the
            // auth.ts first-login reward block (which only acts on
            // isAccepted=false invites) is skipped: no double reward. That
            // block can run in this same request (SSO and phone sign-ups), so
            // this one write is awaited; the rest are fire-and-forget.
            if (matchedInvite) {
                await Store.invites.updateInvite({ id: matchedInvite.id }, { isAccepted: true }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error while accepting invite on token signup'],
                        traceArgs: { 'error.message': err?.message, inviteId: matchedInvite.id },
                    });
                });

                Store.userConnections.createIfNotExist([{
                    requestingUserId: matchedInvite.requestingUserId,
                    acceptingUserId: user.id,
                    requestStatus: UserConnectionTypes.COMPLETE,
                }]).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error while auto-connecting invited user'],
                        traceArgs: { 'error.message': err?.message, inviteId: matchedInvite.id },
                    });
                });

                Store.users.updateUser({
                    settingsTherrCoinTotal: CurrentSocialValuations.invite,
                }, {
                    id: matchedInvite.requestingUserId,
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error while rewarding inviter on token signup'],
                        traceArgs: { 'error.message': err?.message, inviteId: matchedInvite.id },
                    });
                });
            }

            // Registration XP, so a new user shows up on this week's leaderboard straight away.
            // Paid once because the account is created once. Not for a placeholder account made
            // when someone else invites an unknown email — that person hasn't registered.
            // It is paid later, on the invitee's first sign-in (`shouldPayClaimedInviteRegistrationXp`, #3101).
            // Never throws: a failed award is logged inside. No rank-milestone detection: signing
            // up is not a climb, and must not push an engaged user off the podium (#3100).
            if (!userByInviteDetails) {
                awardLeaderboardPoints({
                    ...headers,
                    'x-userid': user.id,
                }, LeaderboardXpValues.registration, 'registration', { skipRankMilestones: true });
            }

            if (hasInviteCode) {
                createOrUpdateAchievement({
                    'x-userid': user.id,
                    ...headers,
                }, {
                    achievementClass: 'communityLeader',
                    achievementTier: '1_1',
                    progressCount: 1,
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error while crediting new user for invite signup'],
                        traceArgs: {
                            'error.message': err?.message,
                        },
                    });
                });

                // Award the new user (invitee) coins for signing up with an invite code
                Store.users.updateUser({
                    settingsTherrCoinTotal: ReferralRewards.inviteeCoins,
                }, {
                    id: user.id,
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error while awarding invitee referral coins'],
                        traceArgs: {
                            'error.message': err?.message,
                        },
                    });
                });
            }

            // TODO: Create organization and/or userOrganization
            // If user was invited by register and join an organizations, associate with the existing organization
            // Create a default organization for the user
            // TODO: whiteLabelOrigin
            if (userDetails.isBusinessAccount) {
                Store.organizations.create([{
                    creatorId: user.id,
                    name: '',
                    settingsGeneralBusinessType: 'other',
                }]).then(async ([organization]) => {
                    const userOrgs = [{
                        userId: user.id,
                        organizationId: organization.id,
                        inviteStatus: 'accepted',
                        accessLevels: [AccessLevels.ORGANIZATIONS_ADMIN],
                    }];

                    if (headers['x-therr-origin-host']) {
                        const whiteLabelOrg = await Store.organizations.get({
                            domain: headers['x-therr-origin-host'],
                            isAgency: true,
                        });

                        if (whiteLabelOrg?.length) {
                            userOrgs.push({
                                userId: user.id,
                                organizationId: whiteLabelOrg[0].id,
                                inviteStatus: 'accepted',
                                accessLevels: [AccessLevels.ORGANIZATIONS_SUBSCRIBER],
                            });
                        }
                    }

                    return Store.userOrganizations.create(userOrgs);
                }).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Failed to create default organization and userOrganization'],
                        traceArgs: {
                            'error.message': err?.message,
                        },
                    });
                });
            }

            // Fire and forget: Create initial achievement so user is aware of invite rewards.
            // Filter the seed list against the brand's enabled achievement classes — every
            // current class is Therr-themed, so a Habits/Teem registration seeds nothing
            // until those brands ship their own classes (see HABITS_PROJECT_BRIEF.md).
            const { brandVariation: registrationBrand } = getBrandContext(headers as Record<string, any>);
            const seedAchievements = [
                { achievementId: 'socialite_1_1', achievementClass: 'socialite', achievementTier: '1_1' },
                { achievementId: 'explorer_1_1', achievementClass: 'explorer', achievementTier: '1_1' },
                { achievementId: 'influencer_1_1', achievementClass: 'influencer', achievementTier: '1_1' },
                { achievementId: 'thinker_1_1', achievementClass: 'thinker', achievementTier: '1_1' },
            ]
                .filter((seed) => isAchievementClassEnabledForBrand(seed.achievementClass, registrationBrand))
                .map((seed) => ({ ...seed, userId: user.id, progressCount: 0 }));
            if (seedAchievements.length > 0) {
                Store.userAchievements.create(registrationBrand, seedAchievements).catch((err) => {
                    logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Error while creating socialite achievements during registration'],
                        traceArgs: {
                            'error.message': err?.message,
                        },
                    });
                });
            }

            if (isSSO || !!userByInviteDetails) {
                // TODO: RMOBILE-26: Centralize password requirements
                const msExpiresAt = Date.now() + (1000 * 60 * 60 * 6); // 6 hours
                const otPassword = generateOneTimePassword(8);

                return hashPassword(otPassword)
                    .then((hash) => Store.users.updateUser({
                        oneTimePassword: `${hash}:${msExpiresAt}`,
                    }, {
                        email: userDetails.email,
                    }))
                    // SSO USER AUTO-REGISTRATION ON FIRST LOGIN
                    .then(() => {
                        // Fire and forget
                        sendNewUserAdminNotificationEmail({
                            subject: userByInviteDetails ? '[New User] New User Registration by Invite' : '[New User] New User Registration',
                            toAddresses: [process.env.AWS_FEEDBACK_EMAIL_ADDRESS as any],
                            agencyDomainName: headers['x-therr-origin-host'] || '',
                            brandVariation: headers['x-brand-variation'] || '',
                            platform: headers['x-platform'],
                        }, {
                            name: userDetails.firstName && userDetails.lastName ? `${userDetails.firstName} ${userDetails.lastName}` : userDetails.email,
                            inviterEmail: userByInviteDetails?.fromEmail || '',
                            isTestUser,
                        }, {
                            isBusinessAccount: userDetails.isBusinessAccount,
                            isCreatorAccount: userDetails.isCreatorAccount,
                            isDashboardRegistration: userDetails.isDashboardRegistration,
                        });

                        if (isSSO) {
                            return sendSSONewUserEmail({
                                locale: headers['x-localecode'] || 'en-us',
                                toAddresses: [userDetails.email],
                                agencyDomainName: headers['x-therr-origin-host'] || '',
                                brandVariation: headers['x-brand-variation'] || '',
                            }, {
                                name: userDetails.email,
                                oneTimePassword: otPassword,
                            }, userDetails.isDashboardRegistration);
                        }

                        return sendNewUserInviteEmail({
                            subject: `${userByInviteDetails?.fromName} Invited You to Therr app`,
                            locale: headers['x-localecode'] || 'en-us',
                            toAddresses: [userByInviteDetails?.toEmail || ''],
                            agencyDomainName: headers['x-therr-origin-host'] || '',
                            brandVariation: headers['x-brand-variation'] || '',
                        }, {
                            fromName: userByInviteDetails?.fromName || '',
                            fromEmail: userByInviteDetails?.fromEmail || '',
                            toEmail: userByInviteDetails?.toEmail || '',
                            verificationCodeToken: codeDetails.token,
                            oneTimePassword: otPassword,
                        }, !!userDetails.isDashboardRegistration);
                    })
                    .then(() => user);
            }

            // Fire and forget
            sendNewUserAdminNotificationEmail({
                subject: '[New User] New User Registration',
                toAddresses: [process.env.AWS_FEEDBACK_EMAIL_ADDRESS as any],
                agencyDomainName: headers['x-therr-origin-host'] || '',
                brandVariation: headers['x-brand-variation'] || '',
                platform: headers['x-platform'],
            }, {
                name: userDetails.firstName && userDetails.lastName ? `${userDetails.firstName} ${userDetails.lastName}` : userDetails.email,
                isTestUser,
            }, {
                isBusinessAccount: userDetails.isBusinessAccount,
                isCreatorAccount: userDetails.isCreatorAccount,
                isDashboardRegistration: userDetails.isDashboardRegistration,
            });

            // Skip the verification round-trip when contact-channel ownership
            // is already proven:
            //  - emailChannelVerified: a magic invite-link token was emailed to
            //    this address and the account is marked email verified above.
            //  - isPreVerified: a pact claim secret was delivered to this exact
            //    email/phone — the same ownership proof a verification link
            //    provides. Skipping removes the leave-the-app-verify-return wall
            //    between an invitee and their friend's pact.
            //
            // Deliberately NOT including isPhoneVerified: a phone-first signup proved the
            // handset, not the address it typed afterwards. That user is let into the app
            // right away, but the email still has to earn its own confirmation.
            if (emailChannelVerified || isPreVerified) {
                return user;
            }

            // STANDARD USER REGISTRATION
            // TODO: If this bounces, update user email preferences and notify admin
            return sendVerificationEmail({
                locale: headers['x-localecode'] || 'en-us',
                toAddresses: [userDetails.email],
                agencyDomainName: headers['x-therr-origin-host'] || '',
                brandVariation: headers['x-brand-variation'] || '',
            }, {
                name: userDetails.firstName && userDetails.lastName ? `${userDetails.firstName} ${userDetails.lastName}` : userDetails.email,
                verificationCodeToken: codeDetails.token,
            }, userDetails.isDashboardRegistration).then(() => user);
        })
        .catch((error) => {
            console.log(error);
            // Delete user to allow re-registration
            if (user && user.id) {
                Store.users.deleteUsers({ id: user.id });
            }
            throw error;
        });
};

interface IValidateCredentials {
    locale: string;
    reqBody: {
        isSSO: boolean;
        isDashboard?: boolean;
        ssoProvider?: string;
        ssoPlatform?: string;
        nonce?: string;
        idToken: string;
        password: string;
        userPhoneNumber: string;
        userEmail: string;
        userFirstName: string;
        userLastName: string;
        /** Magic invite-link token, forwarded by the client on a first-time SSO sign-up (#3259). */
        inviteToken?: string;
        /** The inviter's username (share link / typed referral code), on a first-time SSO sign-up. */
        inviteCode?: string;
        /** Install / landing attribution, recorded only when this SSO sign-in creates the account (#3384). */
        userAcquisition?: any;
    };
    /** `userSearchResults` holds the caller's own account, read by the id in their access token. */
    isSignedIn?: boolean;
}

interface ISSOIdentity {
    email?: string;
    firstName?: string;
    lastName?: string;
}

/**
 * Who the sign-in provider itself says this is. `email` is only set when the provider vouches for it.
 * The e-mail in the request body is the client's word and must never decide which account is opened.
 */
const getSSOIdentity = async (ssoProvider: string | undefined, response: any): Promise<ISSOIdentity> => {
    if (ssoProvider === 'google') {
        const payload = response.getPayload();
        return { email: payload?.email_verified === true ? payload.email : undefined };
    }
    if (ssoProvider === 'apple') {
        // Apple sends this claim as a boolean or as a string.
        const isVerified = response.email_verified === true || response.email_verified === 'true';
        return { email: isVerified ? response.email : undefined };
    }
    if (ssoProvider === 'facebook-instagram') {
        const me = (await facebook.getMe(response.access_token))?.data;
        // getMe resolves a failed request to `{ errors }`, and `errors` is undefined when Facebook never
        // answered. That is an outage, not a person without an e-mail.
        if (!me || 'errors' in me) {
            throw new Error('Facebook profile request failed');
        }
        return { email: me?.email, firstName: me?.first_name, lastName: me?.last_name };
    }
    return {};
};

/**
 * The rewrite the gateway's validation applies to every e-mail it accepts (no Gmail dots, no "+tag").
 * The store normalizes once more before it saves or, here, looks one up.
 */
const toGatewayEmail = (email: string): string => normalizeEmailAsGateway(email) || email;

/**
 * The ways a provider's e-mail can be stored. Accounts made through Facebook were saved without the
 * gateway's rewrite, so the address as it is comes first.
 */
const getStoredSSOEmails = (email: string): string[] => [...new Set([normalizeEmail(email), normalizeEmail(toGatewayEmail(email))])];

const findUsersBySSOEmail = async (email: string): Promise<any[]> => {
    const [exactEmail, storedEmail] = getStoredSSOEmails(email);
    const exactMatches = await Store.users.getUserByConditions({ email: exactEmail });

    return exactMatches.length || !storedEmail
        ? exactMatches
        : Store.users.getUserByConditions({ email: storedEmail });
};

/**
 * Whether somebody has shown that the account's e-mail is theirs: they used the link sent to it, signed
 * up from an invite sent to it, or a sign-in provider vouched for it. Each clears the code on the row. Being let in is not enough,
 * because a phone-first sign-up is let in on the strength of the phone. SSO accounts made before
 * 2026-12-28 kept their code, so they count as unproven until their next SSO sign-in.
 */
const isEmailProven = (user: any): boolean => !user.verificationCodes?.email?.code
    && [AccessLevels.EMAIL_VERIFIED, AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES]
        .some((level) => user.accessLevels?.includes(level));

/**
 * The owner of the account's e-mail is here, and nobody has proven that e-mail before. Whoever set up the
 * account's other ways in may be someone else, so those stop working: password, phone number, sessions,
 * API keys and push devices. Rejects when a step fails, so that nobody is signed in half way. The account
 * itself changes last, because that is what marks the e-mail as proven: a retry then does it all again.
 */
const resetUnprovenAccount = async (user: any): Promise<any> => {
    await Promise.all([
        Store.userDeviceTokens.deleteAllForUserAcrossBrands(user.id),
        Store.apiKeys.invalidateAllForUser(user.id),
    ]);
    const [updated] = await Store.users.resetUnprovenCredentials(user.id, await hashPassword(generateOneTimePassword(16)));
    if (!updated) {
        throw new Error('Failed to reset the credentials of an account with an unproven e-mail');
    }
    logSpan({
        level: 'info',
        messageOrigin: 'API_SERVER',
        messages: ['Reset the credentials of an account with an unproven e-mail on SSO sign-in'],
        traceArgs: { 'user.id': user.id },
    });
    return updated;
};

/**
 * Resolves to `[isValid, userDetails, providerResponse, matchedUsers]`. For SSO, `matchedUsers` is the
 * account the provider's e-mail belongs to, looked up here (empty when this sign-in created it), and
 * `userSearchResults` is used only when `isSignedIn`. For SSO, `isValid` is false only when the provider
 * shares no verified e-mail; a token or a request that fails rejects.
 */
const validateCredentials = (headers: InternalConfigHeaders, userSearchResults, {
    locale,
    reqBody,
    isSignedIn = false,
}: IValidateCredentials, res): Promise<any[]> => {
    if (reqBody.isSSO) {
        let verifyTokenPromise;
        if (reqBody.ssoProvider === 'google') {
            if (!reqBody.ssoPlatform) {
                verifyTokenPromise = googleOAuth2Client.verifyIdToken({
                    idToken: reqBody.idToken,
                    audience: googleOAuth2ClientId, // Specify the CLIENT_ID of the app that accesses the backend
                    // Or, if multiple clients access the backend:
                    // [CLIENT_ID_1, CLIENT_ID_2, CLIENT_ID_3]
                });
            } else if (reqBody.ssoPlatform === 'android') {
                verifyTokenPromise = googleOAuth2ClientAndroid.verifyIdToken({
                    idToken: reqBody.idToken,
                    audience: googleOAuth2ClientIdAndroid,
                });
            } else if (reqBody.ssoPlatform === 'ios') {
                verifyTokenPromise = googleOAuth2ClientiOS.verifyIdToken({
                    idToken: reqBody.idToken,
                    // The app asks for a token issued to the web client. Builds from before IOS-07 (#3216)
                    // send one issued to the iOS client itself.
                    audience: [googleOAuth2ClientId, googleOAuth2ClientIdiOS],
                });
            }
        } else if (reqBody.ssoProvider === 'apple') {
            verifyTokenPromise = appleSignin.verifyIdToken(reqBody.idToken, {
                // Optional Options for further verification - Full list can be found
                // here https://github.com/auth0/node-jsonwebtoken#jwtverifytoken-secretorpublickey-options-callback
                audience: APPLE_SIGN_IN_BUNDLE_IDS,
                nonce: reqBody.nonce,
                ignoreExpiration: false, // default is false
            });
        } else if (reqBody.ssoProvider === 'facebook-instagram') {
            verifyTokenPromise = oAuthFacebook(reqBody.idToken, {
                isDashboard: reqBody.isDashboard,
                isSocialSync: false,
            });
        } else {
            verifyTokenPromise = Promise.reject(new Error('Unsupported SSO Provider'));
        }
        return verifyTokenPromise.then(async (response) => {
            // Someone already signed in is linking a provider to their own account, whose e-mail may
            // differ from the provider's. Their access token says which account it is.
            const ownAccount = isSignedIn && userSearchResults.length ? userSearchResults : undefined;
            const isLinkingFacebook = !!ownAccount && reqBody.ssoProvider === 'facebook-instagram';
            const identity = isLinkingFacebook ? {} : await getSSOIdentity(reqBody.ssoProvider, response);

            if (!identity.email && !isLinkingFacebook) {
                return [false, undefined];
            }

            const matchedUsers = ownAccount || await findUsersBySSOEmail(identity.email as string);

            if (!matchedUsers.length) { // First time SSO login
                // First-time SSO is a sign-up, so it honours the invite the e-mail form would
                // have (#3259): the invite-link token (accepted invite, inviter connection) and
                // a username referral (rewards both sides, connects them). The referral only
                // counts when the username exists, so an arbitrary code earns no coins. A
                // PACT-XXXX claim code is not handled here; the mobile pact-claim flow redeems
                // it after sign-in with its own identity check.
                const referralCode = asUsernameReferralCode(reqBody.inviteCode);
                const inviterId = referralCode ? await findReferralInviterId(referralCode) : undefined;
                const inviteToken = typeof reqBody.inviteToken === 'string' && reqBody.inviteToken
                    ? reqBody.inviteToken
                    : undefined;

                return createUserHelper(headers, {
                    // The account is created as verified, so only the provider's e-mail will do. The welcome
                    // e-mail with a one-time password goes to this address, so don't normalize it further:
                    // live.com addresses that differ only in dots are different people.
                    email: reqBody.ssoProvider === 'facebook-instagram'
                        ? identity.email as string
                        : toGatewayEmail(identity.email as string),
                    firstName: reqBody.userFirstName || identity.firstName,
                    lastName: reqBody.userLastName || identity.lastName,
                    // Create user with phonenumber equal to 'apple-sso'
                    // We can use this in the future to mark an account un-verified and still allow Apple SSO
                    phoneNumber: reqBody.userPhoneNumber || (reqBody.ssoProvider === 'apple' ? 'apple-sso' : undefined),
                }, {
                    isSSO: true,
                    hasInviteCode: !!inviterId,
                    inviteToken,
                    // A first-time SSO sign-in is a sign-up, so it records the same
                    // attribution row the e-mail and phone forms do (#3384). Without it,
                    // every Google/Apple signup looked identical to "not captured".
                    userAcquisition: reqBody.userAcquisition,
                }).then((user) => {
                    if (inviterId && user?.id && inviterId !== user.id) {
                        rewardReferralInviter(headers as any, inviterId);
                        connectReferralInviter(inviterId, user.id);
                    }
                    return [true, user, response, []];
                });
            }

            // Someone linking a provider with another e-mail proves nothing about their account's own.
            const isAccountEmail = !!identity.email && getStoredSSOEmails(identity.email).includes(matchedUsers[0].email);
            const user = isAccountEmail && !isEmailProven(matchedUsers[0])
                ? await resetUnprovenAccount(matchedUsers[0])
                : matchedUsers[0];

            // Verify user because they are using email SSO
            const isMissingUserProps = isUserProfileIncomplete(user, false);
            return [true, {
                ...user,
                accessLevels: computeSSOLoginAccessLevels(user.accessLevels, isMissingUserProps),
            }, response, matchedUsers];
        });
    }

    return validatePassword({
        hashedPassword: userSearchResults[0].password,
        inputPassword: reqBody.password,
        locale,
        oneTimePassword: userSearchResults[0].oneTimePassword,
        res,
    }).then((isSuccess) => [isSuccess, userSearchResults[0], undefined, userSearchResults]);
};

const getUserOrgsIdsFromHeaders = (userOrgs: { [key: string]: string[] }, accessFilter = 'read') => {
    const readAccessOrgIds = Object.keys(userOrgs).filter((key) => {
        if (accessFilter === 'read') {
            return (
                userOrgs[key].includes(AccessLevels.ORGANIZATIONS_ADMIN)
                    || userOrgs[key].includes(AccessLevels.ORGANIZATIONS_BILLING)
                    || userOrgs[key].includes(AccessLevels.ORGANIZATIONS_MANAGER)
                    || userOrgs[key].includes(AccessLevels.ORGANIZATIONS_READ)
            );
        }

        if (accessFilter === 'write') {
            return (
                userOrgs[key].includes(AccessLevels.ORGANIZATIONS_ADMIN)
                    || userOrgs[key].includes(AccessLevels.ORGANIZATIONS_MANAGER)
            );
        }

        if (accessFilter === 'billing') {
            return (userOrgs[key].includes(AccessLevels.ORGANIZATIONS_BILLING));
        }

        if (accessFilter === 'admin') {
            return (userOrgs[key].includes(AccessLevels.ORGANIZATIONS_ADMIN));
        }

        return false;
    });

    return readAccessOrgIds;
};

export {
    getUserFriendship,
    getUserHelper,
    isCompletedConnection,
    isUserInfoPublic,
    isRefusedUserName,
    isUserProfileIncomplete,
    computeAccessLevelsAfterProfileUpdate,
    computeSSOLoginAccessLevels,
    createUserHelper,
    validateCredentials,
    redactUserCreds,
    getUserOrgsIdsFromHeaders,
    shouldPayClaimedInviteRegistrationXp,
};
