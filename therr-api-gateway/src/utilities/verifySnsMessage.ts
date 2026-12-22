import axios from 'axios';
import * as crypto from 'crypto';

/**
 * Checks that an HTTP body really is an AWS SNS message, per
 * https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html
 *
 * - `invalid`: not a message Amazon signed (or not one of our topics). Refuse it for good.
 * - `unavailable`: the signing certificate could not be fetched, so nothing is known about the
 *   message. The caller should answer 5xx, which makes SNS deliver it again.
 */
export type SnsVerificationResult = { status: 'valid' }
    | { status: 'invalid'; reason: string }
    | { status: 'unavailable'; reason: string };

// The certificate has to come from SNS itself. The body names its own certificate, so a looser
// check would let the sender supply the key their forgery is verified against.
const SIGNING_CERT_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/;
const SIGNING_CERT_PATH = /^\/SimpleNotificationService-[A-Za-z0-9]+\.pem$/;
// SNS gives up on a delivery after 15 seconds.
const SIGNING_CERT_TIMEOUT_MS = 5000;
// AWS rotates the certificate rarely; the cap only stops the cache growing without limit.
const MAX_CACHED_CERTS = 10;

// The signed fields, in the order AWS signs them. `Subject` is left out when the message has none.
const NOTIFICATION_FIELDS = ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'];
const SUBSCRIPTION_FIELDS = ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];
const SIGNED_FIELDS_BY_TYPE = new Map<string, string[]>([
    ['Notification', NOTIFICATION_FIELDS],
    ['SubscriptionConfirmation', SUBSCRIPTION_FIELDS],
    ['UnsubscribeConfirmation', SUBSCRIPTION_FIELDS],
]);
const ALGORITHM_BY_SIGNATURE_VERSION = new Map<string, string>([
    ['1', 'RSA-SHA1'],
    ['2', 'RSA-SHA256'],
]);

const certCache = new Map<string, string>();

export const clearSnsCertCache = () => certCache.clear();

const getTrustedCertUrl = (rawUrl: unknown): string | null => {
    if (typeof rawUrl !== 'string') {
        return null;
    }

    try {
        const url = new URL(rawUrl);
        const isTrusted = url.protocol === 'https:'
            && !url.port
            && !url.username
            && !url.password
            && SIGNING_CERT_HOST.test(url.hostname)
            && SIGNING_CERT_PATH.test(url.pathname);

        // Rebuilt without a query or hash, so one certificate has one cache key
        return isTrusted ? `https://${url.hostname}${url.pathname}` : null;
    } catch (err) {
        return null;
    }
};

const fetchSigningCert = async (certUrl: string): Promise<string> => {
    const cached = certCache.get(certUrl);
    if (cached) {
        return cached;
    }

    const { data } = await axios.get(certUrl, {
        maxContentLength: 1024 * 20,
        maxRedirects: 0,
        responseType: 'text',
        timeout: SIGNING_CERT_TIMEOUT_MS,
    });

    if (certCache.size >= MAX_CACHED_CERTS) {
        certCache.clear();
    }
    certCache.set(certUrl, data);

    return data;
};

const buildStringToSign = (message: any, fields: string[]): string | null => {
    const present = fields.filter((field) => field !== 'Subject' || message.Subject != null);
    if (present.some((field) => typeof message[field] !== 'string')) {
        return null;
    }

    return present.map((field) => `${field}\n${message[field]}\n`).join('');
};

/**
 * `allowedTopicArns` matters as much as the signature: Amazon signs every customer's messages, so
 * a signature alone proves "sent through SNS", not "sent by our account". Empty means any topic.
 */
const verifySnsMessage = async (message: any, allowedTopicArns: string[] = []): Promise<SnsVerificationResult> => {
    const signedFields = SIGNED_FIELDS_BY_TYPE.get(message?.Type);
    const algorithm = ALGORITHM_BY_SIGNATURE_VERSION.get(message?.SignatureVersion);
    if (!signedFields || !algorithm || typeof message.Signature !== 'string') {
        return { status: 'invalid', reason: 'not-an-sns-message' };
    }

    const stringToSign = buildStringToSign(message, signedFields);
    if (!stringToSign) {
        return { status: 'invalid', reason: 'missing-signed-field' };
    }

    if (allowedTopicArns.length && !allowedTopicArns.includes(message.TopicArn)) {
        return { status: 'invalid', reason: 'unexpected-topic' };
    }

    const certUrl = getTrustedCertUrl(message.SigningCertURL);
    if (!certUrl) {
        return { status: 'invalid', reason: 'untrusted-certificate-url' };
    }

    let cert: string;
    try {
        cert = await fetchSigningCert(certUrl);
    } catch (err: any) {
        const status = err?.response?.status;
        // SNS has no such certificate: the URL was made up, and a redelivery would not change that
        if (status === 403 || status === 404) {
            return { status: 'invalid', reason: 'unknown-certificate' };
        }
        return { status: 'unavailable', reason: err?.message || 'certificate-fetch-failed' };
    }

    try {
        const isValid = crypto.createVerify(algorithm)
            .update(stringToSign, 'utf8')
            .verify(cert, message.Signature, 'base64');

        return isValid ? { status: 'valid' } : { status: 'invalid', reason: 'signature-mismatch' };
    } catch (err: any) {
        // What came back is not a certificate. Don't keep it, or every later message would fail too.
        certCache.delete(certUrl);
        return { status: 'unavailable', reason: err?.message || 'unreadable-certificate' };
    }
};

export default verifySnsMessage;
