import * as bcrypt from 'bcrypt';
import { ErrorCodes } from 'therr-js-utilities/constants';
import isValidPassword from 'therr-js-utilities/is-valid-password';
import logSpan from 'therr-js-utilities/log-or-update-span';
import translate from './translator';
import handleHttpError from './handleHttpError';
import { hashPassword, createUserToken, createRefreshToken } from './userHelpers';
import decryptIntegrationsAccess from './decryptIntegrationsAccess';
import Store from '../store';
import { sendPasswordChangeEmail } from '../api/email';
import { compareAppVersions, isValidAppVersion } from './appVersionPolicy';

export interface IValidatePasswordArgs {
    hashedPassword?: string;
    locale: string;
    oneTimePassword?: string;
    inputPassword;
    res;
}

export interface IUpdatePasswordArgs extends IValidatePasswordArgs {
    emailArgs: {
        email: string;
        userName: string;
    };
    newPassword: string;
    userId: string;
    whiteLabelOrigin: string
    brandVariation: string
}

const validatePassword = async ({
    hashedPassword,
    locale,
    oneTimePassword,
    inputPassword,
    res,
}: IValidatePasswordArgs) => {
    let isOtPasswordValid = false;

    // First check oneTimePassword if exists
    // TODO: Possible buggggg
    if (oneTimePassword) {
        const split = oneTimePassword.split(':');
        const expiresAtStr = split[split.length - 1];
        const otHashedPassword = oneTimePassword.substr(0, oneTimePassword.length - expiresAtStr.length - 1);
        const msExpiresAt = Number(expiresAtStr);
        try {
            isOtPasswordValid = await bcrypt.compare(inputPassword, otHashedPassword);
        } catch (e) {
            isOtPasswordValid = false;
        }
        if (isOtPasswordValid && msExpiresAt <= Date.now()) {
            // The code lets the login handler answer 403 instead of a generic 500 (#3629)
            return Promise.reject(Object.assign(
                new Error(translate(locale, 'errorMessages.auth.oneTimeExpired')),
                { errorCode: ErrorCodes.ONE_TIME_PASSWORD_EXPIRED },
            ));
        }
    }

    return Promise.resolve()
        // Only compare user password if one-time password is null or incorrect
        .then(() => isOtPasswordValid || (!!hashedPassword && bcrypt.compare(inputPassword, hashedPassword)));
};

/** Message of the error `updatePassword` rejects with when the new password breaks the sign-up rule. */
export const INVALID_NEW_PASSWORD = 'invalid-new-password';

/**
 * Resolves with the updated user row (credentials included: redact before sending it anywhere).
 */
const updatePassword = ({
    locale,
    hashedPassword,
    oneTimePassword,
    inputPassword,
    newPassword,
    res,
    emailArgs,
    userId,
    whiteLabelOrigin,
    brandVariation,
}: IUpdatePasswordArgs) => validatePassword({
    hashedPassword,
    inputPassword,
    locale,
    oneTimePassword,
    res,
})
    .then((isValid) => {
        if (isValid) {
            // After the current password, so this says nothing to someone who does not know it.
            if (!isValidPassword(newPassword)) {
                return Promise.reject(new Error(INVALID_NEW_PASSWORD));
            }

            return hashPassword(newPassword)
                // Also signs the account out of every other session (tokenVersion) and spends the
                // one-time password. The caller hands the current device new tokens.
                .then((hash) => Store.users.updatePasswordAndRevokeSessions(userId, hash))
                .then((updatedUsers) => {
                    // Best effort. The password has already changed by now, so a mail failure must
                    // not reach the caller as a failed change: that told the user their password was
                    // wrong, and withheld the new tokens their own device needs to stay signed in.
                    Promise.resolve().then(() => sendPasswordChangeEmail({
                        locale,
                        toAddresses: [emailArgs.email],
                        agencyDomainName: whiteLabelOrigin,
                        brandVariation,
                    }, {
                        email: emailArgs.email,
                        userName: emailArgs.userName,
                    })).catch((err) => {
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['Failed to send password change email', err?.message],
                            traceArgs: {
                                'user.id': userId,
                            },
                        });
                    });

                    return updatedUsers[0];
                });
        }

        return Promise.reject(new Error(translate(locale, 'errorMessages.auth.incorrectUserPass')));
    });

/**
 * New tokens for the device that just changed the password.
 *
 * The change bumped the row's tokenVersion, which revokes the tokens this device is holding along
 * with everyone else's. Clients that adopt these stay signed in; older builds that ignore them are
 * signed out at their next request, which is safe.
 *
 * `rememberMe` is not known here, so this mints the shorter lifetimes. The client's next refresh
 * sends its own `rememberMe` and gets the longer ones back.
 */
const createSessionTokensAfterPasswordChange = async (dbUser: any, brandVariation?: string) => {
    const userOrgs = await Store.userOrganizations.get({
        userId: dbUser.id,
    }).catch(() => []);

    const refreshTokenData = createRefreshToken(dbUser.id, false, brandVariation, dbUser.tokenVersion);
    const idToken = createUserToken({
        ...dbUser,
        isSSO: false,
        integrations: {
            ...decryptIntegrationsAccess(dbUser?.integrationsAccess),
        },
    }, userOrgs, false, brandVariation, refreshTokenData.jti);

    return {
        idToken,
        refreshToken: refreshTokenData.token,
    };
};

// `x-platform` values a mobile build sends: `Platform.OS` today, the literal 'mobile' before that.
const MOBILE_PLATFORMS = ['ios', 'android', 'mobile'];

/**
 * First mobile build, per brand, whose therr-react adopts the tokens `PUT /users/:id` answers a
 * password change with (#3376). Older builds spread the whole response into the `therrUser` record
 * they persist, so a refresh token handed to them ends up in user storage next to the profile
 * instead of under its own key, and stays there (#3389). They are signed out at their next request
 * either way, so withholding the tokens costs them nothing.
 *
 * Each is the version after the last one cut before #3376 merged (therr 3.18.8 on 2026-12-07,
 * habits 1.39.1 on niche/HABITS-general). A brand missing here gets no tokens on mobile.
 */
const SESSION_TOKEN_ADOPTION_MIN_VERSION: { [brand: string]: string } = {
    therr: '3.18.9',
    habits: '1.39.2',
};

/**
 * Whether a password-changing `PUT /users/:id` may put new session tokens in its response.
 * Web (and anything that is not a mobile build) ships with the server, so it always may.
 */
const canClientAdoptSessionTokens = (requestHeaders: any, brandVariation?: string): boolean => {
    const headers = requestHeaders || {};
    const platform = String(headers['x-platform'] || '').toLowerCase().trim();
    const isMobile = MOBILE_PLATFORMS.includes(platform) || !!headers['x-app-os'];
    if (!isMobile) {
        return true;
    }

    const minVersion = SESSION_TOKEN_ADOPTION_MIN_VERSION[brandVariation || ''];
    const appVersion = headers['x-app-version'];
    if (!minVersion || !isValidAppVersion(appVersion)) {
        return false;
    }

    return compareAppVersions(appVersion, minVersion) >= 0;
};

export {
    canClientAdoptSessionTokens,
    createSessionTokensAfterPasswordChange,
    updatePassword,
    validatePassword,
};
