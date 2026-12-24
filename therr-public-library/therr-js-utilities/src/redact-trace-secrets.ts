/**
 * Keeps credentials out of traces.
 *
 * Tracing records the full URL of every request, incoming and outgoing, and some of those URLs hold
 * a credential as a query parameter or a path segment. It is replaced before the trace is sent.
 *
 * Keep this file free of imports: each service loads it from `tracing.ts`, before instrumentation starts.
 */
export const REDACTED = 'XXREDACTEDXX';

// Compared in lower case with `-` and `_` removed, so `idToken`, `id_token` and `id-token` are one entry
const SECRET_NAMES = new Set([
    'accesstoken',
    'apikey',
    'appsecret',
    'clientsecret',
    'code',
    'fbexchangetoken',
    'idtoken',
    'inputtoken',
    'invitetoken',
    'key',
    'oauthtoken',
    'onetimepassword',
    'password',
    'refreshtoken',
    'signature',
    'token',
    'verificationcode',
    'xamzsecuritytoken',
    'xamzsignature',
    'xgoogsignature',
]);

const isSecretName = (name: string) => SECRET_NAMES.has(name.toLowerCase().replace(/[-_]/g, ''));

const QUERY_PARAM = /(^|[?&])([^=&?#/\s]+)=([^&#\s]+)/g;

// Routes that carry the credential as a path segment. The length check leaves ordinary sub-routes alone.
// `:` ends the segment because Google Play appends its verb there (`/tokens/<token>:acknowledge`).
// A challenge's join token (`/challenges/by-token/<token>`, `/c/<token>`) is left readable on purpose: it is
// the address of a public page that people post openly, and anyone who has it is meant to be able to join.
const PATH_TOKEN = /(\/(?:verify|tokens|invites|invite\/link|claim-pact)\/)[^/?#:\s]{16,}/g;

const JWT = /eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g;

/** Replaces the credentials in a URL, a path or a bare query string, and leaves the rest readable. */
export const redactUrlSecrets = (url: string): string => url
    .replace(QUERY_PARAM, (match, prefix, name) => (isSecretName(name) ? `${prefix}${name}=${REDACTED}` : match))
    .replace(PATH_TOKEN, `$1${REDACTED}`)
    .replace(JWT, REDACTED);

// Old and new OpenTelemetry names, so upgrading the instrumentation does not bring the leak back
const URL_ATTRIBUTES = ['http.url', 'http.target', 'url.full', 'url.path', 'url.query'];

/** `requestHook` for `@opentelemetry/instrumentation-http`. Runs for incoming and outgoing requests. */
export const redactSpanUrls = (span: { setAttribute: (key: string, value: string) => unknown }): void => {
    // `attributes` exists on the SDK's span but not on the API type the hook is given
    const attributes = (span as { attributes?: Record<string, unknown> }).attributes || {};

    URL_ATTRIBUTES.forEach((name) => {
        const value = attributes[name];
        if (typeof value !== 'string') {
            return;
        }
        const redacted = redactUrlSecrets(value);
        if (redacted !== value) {
            span.setAttribute(name, redacted);
        }
    });
};

const redactValue = (name: string, value: unknown): unknown => {
    // Field names are dotted (`request.param.token`); the last part is the parameter
    if (value && isSecretName(name.split('.').pop() || '')) {
        return REDACTED;
    }
    if (typeof value === 'string') {
        return redactUrlSecrets(value);
    }
    return value;
};

/** A copy of a parsed query (`req.query`) that is safe to put on a span. */
export const redactQuerySecrets = (query?: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(
    Object.entries(query || {}).map(([name, param]) => [name, redactValue(name, param)]),
);

/** `presendHook` for `honeycomb-beeline`, which the web servers use. */
export const redactEventSecrets = (event: { data?: Record<string, unknown> }): void => {
    const { data } = event;
    if (!data) {
        return;
    }

    // `request.*` describes the incoming request; `url` is an outgoing call
    Object.keys(data).filter((name) => name === 'url' || name.startsWith('request.')).forEach((name) => {
        const value = data[name];
        if (name === 'request.query' && value && typeof value === 'object') {
            // A copy: this is the live `req.query` that the route handler still reads
            data[name] = redactQuerySecrets(value as Record<string, unknown>);
            return;
        }
        data[name] = redactValue(name, value);
    });
};
