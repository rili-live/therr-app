import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as googlePlay from '../../src/api/googlePlay';
import {
    adoptLinkedSubscription,
    reconcileDueSubscriptions,
    readAutoRenewEnabled,
    reconcileSubscription,
    resolveReconciledStatus,
    voidPurchaseToken,
    emptyBillingReconcileCounters,
} from '../../src/handlers/helpers/subscriptionReconcile';
import { removeAccessLevels } from '../../src/handlers/helpers/checkoutSessionAccessLevels';

/**
 * Revoking premium when Play says it has ended (#3274).
 *
 * The cases that cost money or an account: a lapsed subscriber keeping premium,
 * a cancelled-but-paid-up subscriber losing it early, a revocation that strips
 * EMAIL_VERIFIED or the founder level, and a replayed notification writing again.
 */
const PRODUCT_ID = 'habits_premium_monthly';
const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

const makeRow = (overrides: any = {}) => ({
    id: 'sub-1',
    userId: 'user-1',
    platform: 'android',
    productId: PRODUCT_ID,
    purchaseToken: 'tok-1',
    linkedPurchaseToken: null,
    orderId: 'GPA.1',
    status: 'active',
    subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
    autoRenewing: true,
    startTime: new Date(Date.now() - 40 * DAY),
    expiryTime: new Date(Date.now() - DAY),
    priceAmountMicros: '3990000',
    priceCurrencyCode: 'USD',
    basePlanId: 'monthly',
    offerId: null,
    acknowledgedAt: new Date(),
    adoptedAt: null,
    verificationPayload: {},
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
});

// Shaped the way Play actually sends it: a `false` auto-renew flag is left OUT of
// the JSON, not sent as `false`. A fixture that wrote `autoRenewEnabled: false`
// let the stale-`true` bug pass these tests for months.
const playSub = (state: string, expiryOffsetMs: number, autoRenewEnabled = true) => ({
    subscriptionState: state,
    latestOrderId: 'GPA.1',
    lineItems: [{
        productId: PRODUCT_ID,
        expiryTime: iso(expiryOffsetMs),
        autoRenewingPlan: {
            recurringPrice: { currencyCode: 'USD', units: '3', nanos: 990000000 },
            ...(autoRenewEnabled ? { autoRenewEnabled: true } : {}),
        },
        offerDetails: { basePlanId: 'monthly' },
    }],
});

describe('Habits subscription reconcile', () => {
    let getSubStub: sinon.SinonStub;
    let upsertStub: sinon.SinonStub;
    let getActiveStub: sinon.SinonStub;
    let findUserStub: sinon.SinonStub;
    let updateUserStub: sinon.SinonStub;

    beforeEach(() => {
        getSubStub = sinon.stub(googlePlay, 'getSubscriptionPurchase');
        upsertStub = sinon.stub(Store.subscriptionPurchases, 'upsertByPurchaseToken').resolves({} as any);
        getActiveStub = sinon.stub(Store.subscriptionPurchases, 'getActiveByUserId').resolves(undefined);
        findUserStub = sinon.stub(Store.users, 'findUser').resolves([{
            id: 'user-1',
            accessLevels: [AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED, AccessLevels.HABITS_PREMIUM],
        }]);
        updateUserStub = sinon.stub(Store.users, 'updateUser').resolves([{ id: 'user-1' }]);
    });

    afterEach(() => {
        sinon.restore();
    });

    describe('resolveReconciledStatus', () => {
        const now = Date.now();
        it('keeps a CANCELED subscription active until its paid period ends', () => {
            expect(resolveReconciledStatus({ subscriptionState: 'SUBSCRIPTION_STATE_CANCELED' }, new Date(now + DAY), now))
                .to.equal('active');
            expect(resolveReconciledStatus({ subscriptionState: 'SUBSCRIPTION_STATE_CANCELED' }, new Date(now - 1), now))
                .to.equal('expired');
        });
        it('maps on-hold and paused, and treats a token Play forgot as expired', () => {
            expect(resolveReconciledStatus({ subscriptionState: 'SUBSCRIPTION_STATE_ON_HOLD' }, null, now)).to.equal('on_hold');
            expect(resolveReconciledStatus({ subscriptionState: 'SUBSCRIPTION_STATE_PAUSED' }, null, now)).to.equal('paused');
            expect(resolveReconciledStatus(undefined, null, now)).to.equal('expired');
        });
        it('leaves an unmodelled state alone rather than guessing', () => {
            expect(resolveReconciledStatus({ subscriptionState: 'SUBSCRIPTION_STATE_PENDING' }, null, now)).to.equal(null);
        });
    });

    it('expired → removes HABITS_PREMIUM and keeps EMAIL_VERIFIED and HABITS_LIFETIME', async () => {
        findUserStub.resolves([{
            id: 'user-1',
            accessLevels: [AccessLevels.EMAIL_VERIFIED, AccessLevels.HABITS_LIFETIME, AccessLevels.HABITS_PREMIUM, AccessLevels.SUPER_ADMIN],
        }]);
        getSubStub.resolves(playSub('SUBSCRIPTION_STATE_EXPIRED', -DAY, false));

        const outcome = await reconcileSubscription(makeRow() as any);

        expect(outcome).to.equal('lapsed');
        expect(upsertStub.firstCall.args[0].status).to.equal('expired');
        const written = JSON.parse(updateUserStub.firstCall.args[0].accessLevels);
        expect(written).to.deep.equal([AccessLevels.EMAIL_VERIFIED, AccessLevels.HABITS_LIFETIME, AccessLevels.SUPER_ADMIN]);
        expect(findUserStub.firstCall.args[1]).to.include('accessLevels');
    });

    it('canceled but not yet expired → still entitled, nothing revoked', async () => {
        getSubStub.resolves(playSub('SUBSCRIPTION_STATE_CANCELED', 5 * DAY, false));

        const outcome = await reconcileSubscription(makeRow({ expiryTime: new Date(Date.now() + 5 * DAY) }) as any);

        expect(outcome).to.equal('renewed');
        expect(upsertStub.firstCall.args[0].status).to.equal('active');
        expect(upsertStub.firstCall.args[0].autoRenewing).to.equal(false);
        expect(updateUserStub.called).to.equal(false);
    });

    it('records a cancelled trial as not renewing when Play omits the false flag (prod 2026-12-08)', async () => {
        // The row verify wrote at purchase time, then the cancel notification's re-read.
        getSubStub.resolves(playSub('SUBSCRIPTION_STATE_CANCELED', 7 * DAY, false));

        await reconcileSubscription(makeRow({
            autoRenewing: true,
            expiryTime: new Date(Date.now() + 7 * DAY),
        }) as any);

        expect(upsertStub.calledOnce).to.equal(true);
        expect(upsertStub.firstCall.args[0].subscriptionState).to.equal('SUBSCRIPTION_STATE_CANCELED');
        expect(upsertStub.firstCall.args[0].autoRenewing).to.equal(false);
    });

    describe('readAutoRenewEnabled', () => {
        it('reads an auto-renewing plan with the flag missing as off', () => {
            expect(readAutoRenewEnabled({ autoRenewingPlan: { recurringPrice: { units: '24' } } } as any)).to.equal(false);
            expect(readAutoRenewEnabled({ autoRenewingPlan: {} } as any)).to.equal(false);
            expect(readAutoRenewEnabled({ autoRenewingPlan: { autoRenewEnabled: false } } as any)).to.equal(false);
            expect(readAutoRenewEnabled({ autoRenewingPlan: { autoRenewEnabled: true } } as any)).to.equal(true);
        });

        it('cannot say without an auto-renewing plan, so the caller keeps what it had', () => {
            expect(readAutoRenewEnabled(undefined)).to.equal(undefined);
            expect(readAutoRenewEnabled({ productId: PRODUCT_ID } as any)).to.equal(undefined);
        });
    });

    it('a renewal moves the expiry forward and keeps premium', async () => {
        getSubStub.resolves(playSub('SUBSCRIPTION_STATE_ACTIVE', 29 * DAY));

        const outcome = await reconcileSubscription(makeRow() as any);

        expect(outcome).to.equal('renewed');
        expect(new Date(upsertStub.firstCall.args[0].expiryTime).getTime()).to.be.greaterThan(Date.now());
        expect(updateUserStub.called).to.equal(false);
    });

    it('replaying the same state → no extra writes', async () => {
        const sub = playSub('SUBSCRIPTION_STATE_EXPIRED', -DAY, false);
        const row = makeRow({
            status: 'expired',
            subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED',
            autoRenewing: false,
            expiryTime: new Date(sub.lineItems[0].expiryTime),
        });
        findUserStub.resolves([{ id: 'user-1', accessLevels: [AccessLevels.EMAIL_VERIFIED] }]);
        getSubStub.resolves(sub);

        const outcome = await reconcileSubscription(row as any);

        expect(outcome).to.equal('unchanged');
        expect(upsertStub.called).to.equal(false);
        expect(updateUserStub.called).to.equal(false);
    });

    it('does not revoke while a newer active subscription still covers the account', async () => {
        getSubStub.resolves(playSub('SUBSCRIPTION_STATE_EXPIRED', -DAY, false));
        getActiveStub.resolves(makeRow({ id: 'sub-2', purchaseToken: 'tok-2' }));

        await reconcileSubscription(makeRow() as any);

        expect(updateUserStub.called).to.equal(false);
    });

    it('re-entitles a subscription that recovered from on-hold', async () => {
        findUserStub.resolves([{ id: 'user-1', accessLevels: [AccessLevels.EMAIL_VERIFIED] }]);
        getSubStub.resolves(playSub('SUBSCRIPTION_STATE_ACTIVE', 29 * DAY));

        const outcome = await reconcileSubscription(makeRow({ status: 'on_hold', subscriptionState: 'SUBSCRIPTION_STATE_ON_HOLD' }) as any);

        expect(outcome).to.equal('restored');
        expect(JSON.parse(updateUserStub.firstCall.args[0].accessLevels)).to.include(AccessLevels.HABITS_PREMIUM);
    });

    it('counts a failing row and carries on with the rest', async () => {
        sinon.stub(Store.subscriptionPurchases, 'listDueForReconcile').resolves([
            makeRow({ id: 'bad', purchaseToken: 'bad' }),
            makeRow(),
        ] as any);
        getSubStub.withArgs('bad').rejects(new Error('play down'));
        getSubStub.withArgs('tok-1').resolves(playSub('SUBSCRIPTION_STATE_EXPIRED', -DAY, false));
        const counters = emptyBillingReconcileCounters();

        await reconcileDueSubscriptions(counters);

        expect(counters.evaluated).to.equal(2);
        expect(counters.errors).to.equal(1);
        expect(counters.lapsed).to.equal(1);
    });

    describe('voided purchases', () => {
        let getLifetimeByTokenStub: sinon.SinonStub;
        let setLifetimeStatusStub: sinon.SinonStub;
        let getLifetimeByUserStub: sinon.SinonStub;
        let getReferralStub: sinon.SinonStub;

        beforeEach(() => {
            getLifetimeByTokenStub = sinon.stub(Store.lifetimePurchases, 'getByPurchaseToken').resolves(undefined);
            setLifetimeStatusStub = sinon.stub(Store.lifetimePurchases, 'setStatus').resolves({} as any);
            getLifetimeByUserStub = sinon.stub(Store.lifetimePurchases, 'getByUserId').resolves(undefined);
            getReferralStub = sinon.stub(Store.referralRewards, 'getByUserId').resolves(undefined);
            sinon.stub(Store.subscriptionPurchases, 'getByPurchaseToken').resolves(undefined);
            findUserStub.resolves([{
                id: 'user-1',
                accessLevels: [AccessLevels.EMAIL_VERIFIED, AccessLevels.HABITS_LIFETIME],
            }]);
        });

        it('a voided founder purchase → HABITS_LIFETIME removed, EMAIL_VERIFIED kept', async () => {
            getLifetimeByTokenStub.resolves({ id: 'life-1', userId: 'user-1', status: 'active' });

            const outcome = await voidPurchaseToken('life-tok');

            expect(outcome).to.equal('founder-refunded');
            expect(setLifetimeStatusStub.calledWith('life-1', 'refunded')).to.equal(true);
            expect(JSON.parse(updateUserStub.firstCall.args[0].accessLevels)).to.deep.equal([AccessLevels.EMAIL_VERIFIED]);
        });

        it('keeps HABITS_LIFETIME when the referral reward also grants it', async () => {
            getLifetimeByTokenStub.resolves({ id: 'life-1', userId: 'user-1', status: 'active' });
            getReferralStub.resolves({ id: 'reward-1', userId: 'user-1' });

            await voidPurchaseToken('life-tok');

            expect(setLifetimeStatusStub.calledOnce).to.equal(true);
            expect(updateUserStub.called).to.equal(false);
        });

        it('a founder purchase already marked refunded is left alone', async () => {
            getLifetimeByTokenStub.resolves({ id: 'life-1', userId: 'user-1', status: 'refunded' });

            const outcome = await voidPurchaseToken('life-tok');

            expect(outcome).to.equal('unknown');
            expect(setLifetimeStatusStub.called).to.equal(false);
            expect(getLifetimeByUserStub.called).to.equal(false);
        });
    });

    it('removeAccessLevels removes only what it is told to', () => {
        expect(removeAccessLevels(
            [AccessLevels.DEFAULT, AccessLevels.HABITS_PREMIUM, AccessLevels.SUPER_ADMIN],
            [AccessLevels.HABITS_PREMIUM],
        )).to.deep.equal([AccessLevels.DEFAULT, AccessLevels.SUPER_ADMIN]);
        expect(removeAccessLevels(undefined, [AccessLevels.HABITS_PREMIUM])).to.deep.equal([]);
    });
    describe('adoptLinkedSubscription', () => {
        beforeEach(() => {
            sinon.stub(googlePlay, 'acknowledgeSubscriptionPurchase').resolves();
        });

        it('records a resubscribe for the linked owner and marks it adopted', async () => {
            getSubStub.resolves({ ...playSub('SUBSCRIPTION_STATE_ACTIVE', 300 * DAY), linkedPurchaseToken: 'old-tok' });
            sinon.stub(Store.subscriptionPurchases, 'getByPurchaseToken').resolves(makeRow({ purchaseToken: 'old-tok' }) as any);

            const outcome = await adoptLinkedSubscription('new-tok', PRODUCT_ID);

            expect(outcome).to.equal('adopted');
            const params = upsertStub.firstCall.args[0];
            expect(params.userId).to.equal('user-1');
            expect(params.purchaseToken).to.equal('new-tok');
            // The marker is what lets the purchasing client's verify claim the row
            // for a different account (the 2026-12-09 refusal).
            expect(params.adoptedAt).to.be.instanceOf(Date);
            expect(params.claimAdopted).to.equal(undefined);
        });

        it('ignores a token that links to nothing recorded here', async () => {
            getSubStub.resolves({ ...playSub('SUBSCRIPTION_STATE_ACTIVE', 300 * DAY), linkedPurchaseToken: 'old-tok' });
            sinon.stub(Store.subscriptionPurchases, 'getByPurchaseToken').resolves(undefined);

            expect(await adoptLinkedSubscription('new-tok', PRODUCT_ID)).to.equal('ignored');
            expect(upsertStub.called).to.equal(false);
        });
    });

    it('a reconcile refresh leaves the adoption marker alone', async () => {
        getSubStub.resolves(playSub('SUBSCRIPTION_STATE_ACTIVE', 30 * DAY));

        await reconcileSubscription(makeRow({ adoptedAt: new Date() }) as any);

        expect(upsertStub.called).to.equal(true);
        expect('adoptedAt' in upsertStub.firstCall.args[0]).to.equal(false);
    });
});
