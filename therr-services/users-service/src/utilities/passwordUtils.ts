import * as bcrypt from 'bcrypt';
import logSpan from 'therr-js-utilities/log-or-update-span';
import translate from './translator';
import handleHttpError from './handleHttpError';
import { hashPassword, createUserToken, createRefreshToken } from './userHelpers';
import decryptIntegrationsAccess from './decryptIntegrationsAccess';
import Store from '../store';
import { sendPasswordChangeEmail } from '../api/email';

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
            return Promise.reject(new Error(translate(locale, 'errorMessages.auth.oneTimeExpired')));
        }
    }

    return Promise.resolve()
        // Only compare user password if one-time password is null or incorrect
        .then(() => isOtPasswordValid || (!!hashedPassword && bcrypt.compare(inputPassword, hashedPassword)));
};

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

    const idToken = createUserToken({
        ...dbUser,
        isSSO: false,
        integrations: {
            ...decryptIntegrationsAccess(dbUser?.integrationsAccess),
        },
    }, userOrgs, false, brandVariation);
    const refreshTokenData = createRefreshToken(dbUser.id, false, brandVariation, dbUser.tokenVersion);

    return {
        idToken,
        refreshToken: refreshTokenData.token,
    };
};

export {
    createSessionTokensAfterPasswordChange,
    updatePassword,
    validatePassword,
};
