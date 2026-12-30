import {
    body,
    oneOf,
    param,
    query,
} from 'express-validator';
import isValidSignupAge, { MINIMUM_SIGNUP_AGE } from 'therr-js-utilities/is-valid-signup-age';
import { SELECTABLE_CONTENT_ALGORITHMS } from 'therr-js-utilities/content-ranking';
import isMobilePhone from 'validator/lib/isMobilePhone';
import canonicalizePhoneNumber from '../../phone/canonicalizePhoneNumber';

/** What Apple sign-up stores in `phoneNumber` (users-service `createUserHelper`). Not a number. */
const APPLE_SSO_PHONE_PLACEHOLDER = 'apple-sso';

/**
 * Accepts a phone number in any spelling the profile can hold. `main.users.phoneNumber` is stored
 * in display format, and `isMobilePhone` rejects that spacing for most countries outside North
 * America ('+447911123456' passes, '+44 7911 123456' does not), so it only sees the number
 * without spaces. The parser covers what `isMobilePhone` has no rule for, such as Guatemala.
 *
 * The parser also reads letters ('+1317555ABCD'), extensions and leading words, so the characters are
 * checked first. users-service skips its accounts-per-number cap for a value that is not written like
 * a phone number (`isPhoneNumberLike`), and would then store it.
 */
const PHONE_CHARACTERS = /^\+?[\d\s\-().]+$/;
const isStoredPhoneNumber = (value: any) => typeof value === 'string'
    && (isMobilePhone(value.replace(/\s/g, ''), 'any')
        || (PHONE_CHARACTERS.test(value) && !!canonicalizePhoneNumber(value)));

export const createUserValidation = [
    // checkFalsy: SSO/dashboard registration may omit phone by sending ''. A bare .optional()
    // only skips undefined/null, so '' would fail isMobilePhone and 400 the signup. See the
    // same handling on updateUserValidation below.
    body('phoneNumber').optional({ checkFalsy: true }).isMobilePhone('any'),
    body('email').exists().isEmail().normalizeEmail(),
    // TODO: RMOBILE-26: Centralize password requirements
    // Optional only for the passwordless phone signup, which arrives with a signed
    // `phoneVerificationToken` and lets the user keep signing in with a texted code. Every
    // other path still requires a password; the users-service re-checks strength via
    // `isValidPassword` regardless of what gets through here.
    body('password')
        .if(body('phoneVerificationToken').not().exists({ checkFalsy: true }))
        .exists()
        .isString()
        .isLength({ min: 8 }),
    body('password')
        .optional({ checkFalsy: true })
        .isString()
        .isLength({ min: 8 }),
    // Short-lived proof of phone ownership minted by POST /v1/phone/register/verify.
    body('phoneVerificationToken').optional().isString(),
    // Asks for the session in the response. users-service honours it only beside a valid token above.
    body('shouldStartSession').optional().isBoolean(),
    body('rememberMe').optional().isBoolean(),
    // Birthdate is optional at the API boundary because SSO providers do not return it
    // (those users are prompted later). When supplied it must meet the minimum signup age.
    body('settingsBirthdate')
        .optional({ nullable: true })
        .isISO8601()
        .withMessage('invalid-birthdate')
        .bail()
        .custom((value) => isValidSignupAge(value))
        .withMessage(`must-be-at-least-${MINIMUM_SIGNUP_AGE}`),
    body('userName').optional().isString(),
    body('isBusinessAccount').optional().isBoolean(),
    body('isCreatorAccount').optional().isBoolean(),
    body('isDashboardRegistration').optional().isBoolean(),
    body('settingsEmailMarketing').optional().isBoolean(),
    body('settingsEmailBusMarketing').optional().isBoolean(),
    // Locale chosen on the pre-login language switcher (mobile/web). Persisted to the
    // new account so the user's first emails and app session match their selected language.
    body('settingsLocale').optional().isString().isIn(['en-us', 'es', 'fr-ca', 'en', 'fr']),
    body('inviteCode').optional().isString(),
    // Magic invite-link token. When present and valid, registration trusts the
    // contact channel the invite was delivered on (email -> email verified,
    // SMS -> phone verified), auto-accepts the invite, and connects the users.
    body('inviteToken').optional().isUUID(4),
    body('activationCode').optional().isString(),
    body('paymentSessionId').optional().isString(),
    // Marketing attribution captured on first landing. Only the shape is checked here —
    // the individual fields are attacker-controlled URL parameters and are truncated and
    // filtered to known columns by `sanitizeUserAcquisition` in the users-service, which
    // is the layer that actually has to be safe. Deliberately not stricter than this: a
    // 400 on telemetry would cost a real signup, which is the opposite of the trade we want.
    body('userAcquisition').optional().isObject(),
    // The mobile app sends `true` from a Firebase Test Lab device (Google Play's pre-launch
    // report). It only labels the account for reports (`main.users."isTestUser"`), so a
    // client lying about it gains nothing.
    body('isTestDevice').optional().isBoolean(),
];

export const changePasswordValidation = [
    body('oldPassword').exists().isString(),
    body('newPassword').exists().isString(),
    body('email').exists().isEmail().normalizeEmail(),
    body('userName').exists().isString(),
];

export const forgotPasswordValidation = [
    body('email').exists().isEmail().normalizeEmail(),
    body('isDashboardRegistration').optional().isBoolean(),
];

export const searchUsersValidation = [
    body('ids').optional(),
    body('query').optional().isString(),
    body('queryColumnName').optional().isIn(['firstName', 'lastName', 'userName']),
    body('limit').optional(),
    body('offset').optional(),
    body('withMedia').isBoolean().optional(),
];

/** Everything but a new post is about something, and the id of that thing decides who may be suggested. */
export const mentionSuggestionsValidation = [
    query('query').optional().isString().isLength({ max: 50 }),
    query('context').isString().bail().isIn(['post', 'reply', 'group', 'pact', 'direct-message']),
    query('contextId')
        .if(query('context').not().equals('post'))
        .isString()
        .bail()
        .isUUID(),
];

export const verifyUserAccountValidation = [
    oneOf([
        body('type').exists().isString().equals('email'),
        body('type').exists().isString().equals('mobile'),
    ]),
    param('token').exists().isString(),
];

export const resendVerificationValidation = [
    oneOf([
        body('type').exists().isString().equals('email'),
        body('type').exists().isString().equals('mobile'),
    ]),
    body('email').exists().isEmail().normalizeEmail(),
    body('isDashboardRegistration').optional().isBoolean(),
];

export const updateUserValidation = [
    param('id').exists().isUUID(4),
    // Clients send the stored profile back on every save, so whatever `main.users` can hold has to
    // pass here, or that person can never save again. That covers '' (SSO accounts, hence
    // `checkFalsy`), null (a name nobody entered, or a column never set, hence `nullable` below:
    // a bare `.optional()` only skips undefined) and the two phone spellings handled by
    // `isStoredPhoneNumber`. users-service leaves a column alone when it receives null.
    body('email').optional({ checkFalsy: true }).isEmail().normalizeEmail(),
    body('phoneNumber')
        .customSanitizer((value) => (value === APPLE_SSO_PHONE_PLACEHOLDER ? undefined : value))
        .optional({ checkFalsy: true })
        .custom(isStoredPhoneNumber),
    body('userName').optional({ nullable: true }).isString().trim()
        .isLength({ max: 50 }),
    body('firstName').optional({ nullable: true }).isString().trim()
        .isLength({ max: 100 }),
    body('lastName').optional({ nullable: true }).isString().trim()
        .isLength({ max: 100 }),
    body('isBusinessAccount').optional({ nullable: true }).isBoolean(),
    body('isCreatorAccount').optional({ nullable: true }).isBoolean(),
    body('settingsEmailMarketing').optional({ nullable: true }).isBoolean(),
    body('settingsEmailBusMarketing').optional({ nullable: true }).isBoolean(),
    body('settingsIsProfilePublic').optional({ nullable: true }).isBoolean(),
    // Turned into a real boolean: users-service ends every session on a truthy value (#3880), and the
    // text "false" is one.
    body('settingsIsAccountSoftDeleted').optional({ nullable: true }).isBoolean().toBoolean(),
    body('settingsPushMarketing').optional({ nullable: true }).isBoolean(),
    body('settingsPushBackground').optional({ nullable: true }).isBoolean(),
    // Validated against the *selectable* list, not the full ContentAlgorithms enum, so a
    // client cannot put itself onto an algorithm that has not been released yet (WANDER is
    // implemented but needs geo-aware map surfaces to be meaningful).
    //
    // Unlike settingsThemeName — which is unvalidated here and only ever picks a stylesheet —
    // this value selects a ranking profile whose constants are interpolated into ORDER BY
    // expressions downstream. It is constrained at the edge rather than trusted.
    body('settingsContentAlgorithm').optional({ nullable: true }).isIn(SELECTABLE_CONTENT_ALGORITHMS),
    body('shouldSendPushNotification').optional({ nullable: true }).isBoolean(),
];

export const blockUserValidation = [
    param('id').exists().isUUID(4),
];

export const reportUserValidation = [
    param('id').exists().isUUID(4),
    body('reason').optional().isString().trim()
        .isLength({ max: 500 }),
    query('reportType').optional().isString(),
];

export const deleteUserValidation = [
    param('id').exists().isUUID(4),
];

// The user id comes from the path, and the device token is resolved server-side,
// so the only things worth constraining are the two optional body fields. `dryRun`
// is validated as a boolean specifically so a stray string ("false") is rejected
// at the gateway rather than reaching the handler, where anything other than the
// literal `false` correctly means "dry run".
export const sendUserPushDiagnosticsTestValidation = [
    param('id').exists().isUUID(4),
    body('type').optional().isString().isLength({ max: 100 }),
    body('dryRun').optional().isBoolean(),
    // Forwarded to push-notifications-service so a by-user-id check can also
    // exercise the real `predictAndSendNotification` path rather than the raw one.
    body('viaProductionPath').optional().isBoolean(),
];
