import { expect } from 'chai';
import sinon from 'sinon';
import { OAuth2Client } from 'google-auth-library';
import Store from '../../src/store';
import * as googlePlay from '../../src/api/googlePlay';
import * as reconcile from '../../src/handlers/helpers/subscriptionReconcile';
import handlePlayBillingNotification from '../../src/handlers/habitsBilling';

/**
 * Play RTDN push endpoint (#3274). Its response codes are Pub/Sub acks, so what
 * matters is: refuse what is not Google's, acknowledge what can never succeed,
 * and send every genuine notification down the same idempotent reconcile path.
 */
const makeRes = () => {
    const res: any = {
        statusCode: undefined,
        status(code: number) { res.statusCode = code; return res; },
        send() { return res; },
    };
    return res;
};

const push = (notification: any, authorization = 'Bearer good') => ({
    headers: { authorization },
    body: {
        message: { messageId: 'm-1', data: Buffer.from(JSON.stringify(notification)).toString('base64') },
        subscription: 'projects/p/subscriptions/s',
    },
});

describe('Habits Play billing notifications (RTDN)', () => {
    let verifyStub: sinon.SinonStub;
    let reconcileStub: sinon.SinonStub;
    let voidStub: sinon.SinonStub;
    let adoptStub: sinon.SinonStub;
    let getByTokenStub: sinon.SinonStub;

    beforeEach(() => {
        process.env.HABITS_RTDN_AUDIENCE = 'https://api.example/rtdn';
        process.env.HABITS_RTDN_SERVICE_ACCOUNT_EMAIL = 'rtdn@p.iam.gserviceaccount.com';
        sinon.stub(googlePlay, 'isGooglePlayConfigured').returns(true);
        sinon.stub(googlePlay, 'getPackageName').returns('com.therr.habits');
        verifyStub = sinon.stub(OAuth2Client.prototype, 'verifyIdToken').callsFake(async ({ idToken }: any) => {
            if (idToken !== 'good') throw new Error('bad token');
            return { getPayload: () => ({ email: 'rtdn@p.iam.gserviceaccount.com', email_verified: true }) } as any;
        });
        reconcileStub = sinon.stub(reconcile, 'reconcileSubscription').resolves('lapsed');
        voidStub = sinon.stub(reconcile, 'voidPurchaseToken').resolves('founder-refunded');
        adoptStub = sinon.stub(reconcile, 'adoptLinkedSubscription').resolves('ignored');
        getByTokenStub = sinon.stub(Store.subscriptionPurchases, 'getByPurchaseToken').resolves({ id: 'sub-1' } as any);
    });

    afterEach(() => {
        sinon.restore();
        delete process.env.HABITS_RTDN_AUDIENCE;
        delete process.env.HABITS_RTDN_SERVICE_ACCOUNT_EMAIL;
    });

    it('fails closed with 503 when the push identity is not configured', async () => {
        delete process.env.HABITS_RTDN_AUDIENCE;
        const res = makeRes();
        await handlePlayBillingNotification(push({}) as any, res, (() => {}) as any);
        expect(res.statusCode).to.equal(503);
        expect(verifyStub.called).to.equal(false);
    });

    it('rejects a push without a valid Google OIDC token', async () => {
        const res = makeRes();
        await handlePlayBillingNotification(push({}, 'Bearer forged') as any, res, (() => {}) as any);
        expect(res.statusCode).to.equal(401);
        expect(reconcileStub.called).to.equal(false);
    });

    it('rejects a token from a different service account', async () => {
        verifyStub.resolves({ getPayload: () => ({ email: 'someone@else.com', email_verified: true }) } as any);
        const res = makeRes();
        await handlePlayBillingNotification(push({}) as any, res, (() => {}) as any);
        expect(res.statusCode).to.equal(401);
    });

    it('re-reads and reconciles the stored subscription for a subscription event', async () => {
        const res = makeRes();
        await handlePlayBillingNotification(push({
            packageName: 'com.therr.habits',
            subscriptionNotification: { notificationType: 13, purchaseToken: 'tok-1', subscriptionId: 'habits_premium_monthly' },
        }) as any, res, (() => {}) as any);
        expect(res.statusCode).to.equal(204);
        expect(getByTokenStub.calledWith('tok-1')).to.equal(true);
        expect(reconcileStub.calledOnce).to.equal(true);
    });

    it('treats SUBSCRIPTION_REVOKED as a refund', async () => {
        const res = makeRes();
        await handlePlayBillingNotification(push({
            packageName: 'com.therr.habits',
            subscriptionNotification: { notificationType: 12, purchaseToken: 'tok-1' },
        }) as any, res, (() => {}) as any);
        expect(voidStub.calledWith('tok-1')).to.equal(true);
        expect(reconcileStub.called).to.equal(false);
    });

    it('applies a voided-purchase notification', async () => {
        const res = makeRes();
        await handlePlayBillingNotification(push({
            packageName: 'com.therr.habits',
            voidedPurchaseNotification: { purchaseToken: 'life-tok', orderId: 'GPA.9', productType: 2 },
        }) as any, res, (() => {}) as any);
        expect(res.statusCode).to.equal(204);
        expect(voidStub.calledWith('life-tok')).to.equal(true);
    });

    it('tries to adopt an unknown token (a resubscribe) for our product', async () => {
        getByTokenStub.resolves(undefined);
        const res = makeRes();
        await handlePlayBillingNotification(push({
            packageName: 'com.therr.habits',
            subscriptionNotification: { notificationType: 4, purchaseToken: 'new-tok', subscriptionId: 'habits_premium_monthly' },
        }) as any, res, (() => {}) as any);
        expect(adoptStub.calledWith('new-tok')).to.equal(true);
    });

    it('acknowledges an undecodable or foreign-package message so Pub/Sub stops retrying', async () => {
        const res1 = makeRes();
        await handlePlayBillingNotification({ headers: { authorization: 'Bearer good' }, body: { message: { data: '%%%' } } } as any, res1, (() => {}) as any);
        expect(res1.statusCode).to.equal(204);

        const res2 = makeRes();
        await handlePlayBillingNotification(push({
            packageName: 'com.therr.app',
            subscriptionNotification: { notificationType: 13, purchaseToken: 'tok-1' },
        }) as any, res2, (() => {}) as any);
        expect(res2.statusCode).to.equal(204);
        expect(reconcileStub.called).to.equal(false);
    });

    it('answers 500 on a transient failure so Pub/Sub redelivers', async () => {
        reconcileStub.rejects(new Error('db down'));
        const res = makeRes();
        await handlePlayBillingNotification(push({
            packageName: 'com.therr.habits',
            subscriptionNotification: { notificationType: 2, purchaseToken: 'tok-1' },
        }) as any, res, (() => {}) as any);
        expect(res.statusCode).to.equal(500);
    });
});
