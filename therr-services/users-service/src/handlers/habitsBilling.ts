import { RequestHandler } from 'express';
import { OAuth2Client } from 'google-auth-library';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../store';
import { getPackageName, isGooglePlayConfigured } from '../api/googlePlay';
import {
    adoptLinkedSubscription,
    reconcileSubscription,
    voidPurchaseToken,
} from './helpers/subscriptionReconcile';

/**
 * Google Play Real-Time Developer Notifications (#3274).
 *
 * Play publishes every subscription and refund event to a Pub/Sub topic
 * (therr-infra-terraform), whose push subscription POSTs here through the
 * gateway (`/v1/users-service/habits/billing/rtdn`, unauthenticated at the
 * gateway — Pub/Sub has no Therr session). What this endpoint does with an event
 * is exactly what the daily digest pass does, for one token and within seconds;
 * the digest stays as the floor for any notification that never arrives.
 *
 * TRUST
 *
 * Nothing in the body is believed. The push carries a Google-signed OIDC token
 * for a service account we name, checked against the audience we configured;
 * anything else is 401 before the body is read. Even a genuine notification is
 * only a hint about which token changed: the handler re-reads the purchase from
 * the Play Developer API and acts on that, so a forged or replayed body can at
 * worst make us re-read a purchase.
 *
 * Unset `HABITS_RTDN_AUDIENCE` or `HABITS_RTDN_SERVICE_ACCOUNT_EMAIL` fails
 * closed with 503 (Pub/Sub retries; the digest still reconciles daily).
 *
 * RESPONSE CODES ARE PUB/SUB ACKS
 *
 * A 2xx acknowledges the message; anything else is redelivered with backoff for
 * up to the subscription's retention. So a message that can never succeed (bad
 * JSON, another package, a notification kind we ignore) is acknowledged with
 * 204, and only a transient failure (Play or the DB unavailable) answers 500.
 * Every path is idempotent, so a redelivery costs a Play read, never a write.
 */

/** `subscriptionNotification.notificationType` values used here. */
export const RTDN_SUBSCRIPTION_REVOKED = 12;

const oidcClient = new OAuth2Client();

const verifyPushToken = async (authorization: string | undefined): Promise<boolean> => {
    const audience = process.env.HABITS_RTDN_AUDIENCE;
    const expectedEmail = process.env.HABITS_RTDN_SERVICE_ACCOUNT_EMAIL;
    const idToken = (authorization || '').replace(/^Bearer\s+/i, '');

    if (!audience || !expectedEmail || !idToken) {
        return false;
    }

    try {
        const ticket = await oidcClient.verifyIdToken({ idToken, audience });
        const payload = ticket.getPayload();
        return !!payload && payload.email === expectedEmail && payload.email_verified === true;
    } catch {
        return false;
    }
};

const decodeMessage = (body: any): any | undefined => {
    const data = body?.message?.data;
    if (typeof data !== 'string') {
        return undefined;
    }
    try {
        return JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
    } catch {
        return undefined;
    }
};

const getProductId = (): string => process.env.HABITS_PREMIUM_PRODUCT_ID || 'habits_premium_monthly';

const handlePlayBillingNotification: RequestHandler = async (req: any, res: any) => {
    if (!process.env.HABITS_RTDN_AUDIENCE || !process.env.HABITS_RTDN_SERVICE_ACCOUNT_EMAIL || !isGooglePlayConfigured()) {
        return res.status(503).send({ error: 'rtdn-not-configured' });
    }

    if (!(await verifyPushToken(req.headers.authorization))) {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Rejected a Play billing notification without a valid Pub/Sub OIDC token'],
            traceArgs: {},
        });
        return res.status(401).send({ error: 'unauthorized' });
    }

    const notification = decodeMessage(req.body);
    const messageId = req.body?.message?.messageId;

    if (!notification) {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Acknowledged an undecodable Play billing notification'],
            traceArgs: { 'pubsub.messageId': messageId },
        });
        return res.status(204).send();
    }

    if (notification.packageName && notification.packageName !== getPackageName()) {
        return res.status(204).send();
    }

    try {
        let outcome = 'ignored';
        const subscriptionNotification = notification.subscriptionNotification;
        const voided = notification.voidedPurchaseNotification;

        if (voided?.purchaseToken) {
            outcome = await voidPurchaseToken(voided.purchaseToken);
        } else if (subscriptionNotification?.purchaseToken) {
            const token = subscriptionNotification.purchaseToken;
            const row = await Store.subscriptionPurchases.getByPurchaseToken(token);

            if (subscriptionNotification.notificationType === RTDN_SUBSCRIPTION_REVOKED) {
                outcome = await voidPurchaseToken(token);
            } else if (row) {
                outcome = await reconcileSubscription(row);
            } else if ((subscriptionNotification.subscriptionId || getProductId()) === getProductId()) {
                outcome = await adoptLinkedSubscription(token, getProductId());
            }
        }
        // oneTimeProductNotification: a founder purchase is recorded by the client's
        // verify call, and its refund arrives as voidedPurchaseNotification.
        // testNotification: nothing to do but acknowledge.

        logSpan({
            level: 'info',
            messageOrigin: 'API_SERVER',
            messages: ['Handled a Play billing notification'],
            traceArgs: {
                'pubsub.messageId': messageId,
                'rtdn.notificationType': subscriptionNotification?.notificationType,
                'rtdn.kind': Object.keys(notification).find((key) => key.endsWith('Notification')) || 'other',
                'rtdn.outcome': outcome,
            },
        });

        return res.status(204).send();
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Failed to handle a Play billing notification; Pub/Sub will redeliver'],
            traceArgs: { 'pubsub.messageId': messageId, 'error.message': err?.message },
        });
        return res.status(500).send({ error: 'retry' });
    }
};

export default handlePlayBillingNotification;
