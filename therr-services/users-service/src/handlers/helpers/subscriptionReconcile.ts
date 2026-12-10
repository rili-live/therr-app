import { AccessLevels } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../../store';
import {
    IPlaySubscriptionLineItem,
    IPlaySubscriptionPurchase,
    SUBSCRIPTION_STATE_EXPIRED,
    SUBSCRIPTION_STATE_ON_HOLD,
    SUBSCRIPTION_STATE_PAUSED,
    V2_ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED,
    acknowledgeSubscriptionPurchase,
    getSubscriptionPurchase,
    isEntitlingSubscriptionState,
    listVoidedPurchases,
    moneyToMicros,
} from '../../api/googlePlay';
import { ISubscriptionPurchaseRow, SubscriptionPurchaseStatus } from '../../store/SubscriptionPurchasesStore';
import { mergeAccessLevels, removeAccessLevels } from './checkoutSessionAccessLevels';

/**
 * Keeping `AccessLevels.HABITS_PREMIUM` true to what Play says (#3274).
 *
 * The verify handler (handlers/habitsPremium.ts) grants premium once, at purchase.
 * Everything after that — a renewal, a cancel that runs out, a card that fails into
 * on-hold, a refund — happens on Google's side, and until this module nothing here
 * ever heard about it: every subscriber kept premium for good. Three callers feed it:
 *
 *   1. The daily habits digest runs `reconcileDueSubscriptions` and
 *      `reconcileVoidedPurchases`. This is the floor: it needs no infrastructure
 *      beyond the Play API credentials verify already uses, and on its own it
 *      bounds how long a lapsed subscriber keeps premium to about a day.
 *   2. Play's Real-Time Developer Notifications (handlers/habitsBilling.ts) call
 *      `reconcileSubscription` / `voidPurchaseToken` for one token within seconds.
 *   3. Nothing else. In particular the mobile client never revokes: it only ever
 *      presents a token to verify, which can grant and never take away.
 *
 * Every entry point re-reads the purchase from Play rather than trusting the
 * notification body, and every write is skipped when nothing changed, so a
 * replayed notification, an overlapping digest run or a manual curl is a no-op.
 *
 * WHAT IS NEVER TOUCHED
 *
 * Only HABITS_PREMIUM is removed for a lapsed subscription, and only HABITS_LIFETIME
 * for a refunded founder purchase — and that only when no other grant (a second
 * founder row, the referral reward) stands behind it. SUPER_ADMIN, EMAIL_VERIFIED and
 * every other level are left exactly as they were: removal names what goes, never
 * what stays.
 */

export const RECONCILE_LOOKAHEAD_MS = 24 * 60 * 60 * 1000;
export const RECONCILE_BATCH_LIMIT = 200;
/** Play keeps 30 days of voided purchases; three days of overlap tolerates missed runs. */
export const VOIDED_LOOKBACK_MS = 3 * 24 * 60 * 60 * 1000;

export type ReconcileOutcome = 'unchanged' | 'renewed' | 'lapsed' | 'restored' | 'revoked' | 'skipped';

/**
 * Pick the line item for the product a row was recorded under.
 *
 * A v2 subscription can carry more than one line item (a plan change in flight),
 * so expiry, auto-renew, plan and price are read from the item that matches the
 * SKU rather than blindly from `lineItems[0]`.
 */
export const findLineItem = (playSub: IPlaySubscriptionPurchase | undefined | null, productId: string) => (playSub?.lineItems || [])
    .find((item) => item?.productId === productId);

/**
 * Whether a line item auto-renews, or `undefined` when Play's answer cannot say.
 *
 * Play's JSON leaves out a boolean field whose value is `false` (standard proto3
 * JSON serialization). A subscriber who has turned auto-renew off therefore comes back
 * as `autoRenewingPlan: { recurringPrice: … }` with no `autoRenewEnabled` at all, not
 * as `autoRenewEnabled: false`. Reading the field with `?? fallback` treats that missing
 * `false` as "unknown" and keeps the stale `true`. That is what prod recorded for the first
 * cancelled Plus trial (2026-12-08).
 *
 * So: an auto-renewing plan with the flag missing means off. No auto-renewing plan at all
 * (no line item, or a prepaid plan) is genuinely unknown, and the caller keeps what it had.
 */
export const readAutoRenewEnabled = (lineItem: IPlaySubscriptionLineItem | undefined | null): boolean | undefined => {
    if (!lineItem?.autoRenewingPlan) {
        return undefined;
    }

    return lineItem.autoRenewingPlan.autoRenewEnabled === true;
};

/**
 * Plan and price, as stored on a subscription row (#3277). Read from the verified
 * line item, never from the client: `recurringPrice` is what the next renewal
 * charges, which for a trial start is the price the trial converts to — the figure
 * a price test needs, rather than the $0 the trial itself costs.
 */
export const extractPlanDetails = (lineItem: IPlaySubscriptionLineItem | undefined) => ({
    basePlanId: lineItem?.offerDetails?.basePlanId || null,
    offerId: lineItem?.offerDetails?.offerId || null,
    priceAmountMicros: moneyToMicros(lineItem?.autoRenewingPlan?.recurringPrice) ?? null,
    priceCurrencyCode: lineItem?.autoRenewingPlan?.recurringPrice?.currencyCode || null,
});

/**
 * The row status Play's current answer implies, or `null` for "leave it alone".
 *
 * A token Play no longer recognises (`playSub` undefined: 404/410) is expired —
 * Play forgets subscriptions some time after they end. A state this code does not
 * model (PENDING on an existing row, or a value Google adds later) changes nothing:
 * guessing would either strip a paying user or keep a lapsed one, and the next run
 * or notification will see a state it does know.
 */
export const resolveReconciledStatus = (
    playSub: IPlaySubscriptionPurchase | undefined | null,
    expiryTime: Date | null,
    now: number,
): SubscriptionPurchaseStatus | null => {
    if (!playSub) {
        return 'expired';
    }

    const state = playSub.subscriptionState;

    if (isEntitlingSubscriptionState(state)) {
        // CANCELED stays entitling until the period it paid for ends.
        return (!expiryTime || expiryTime.getTime() > now) ? 'active' : 'expired';
    }
    if (state === SUBSCRIPTION_STATE_ON_HOLD) {
        return 'on_hold';
    }
    if (state === SUBSCRIPTION_STATE_PAUSED) {
        return 'paused';
    }
    if (state === SUBSCRIPTION_STATE_EXPIRED) {
        return 'expired';
    }

    return null;
};

const sameTime = (a: Date | string | null | undefined, b: Date | null) => {
    const aMs = a ? new Date(a).getTime() : null;
    const bMs = b ? b.getTime() : null;
    return aMs === bMs;
};

/**
 * Add or remove one access level, writing only when the set actually changes.
 *
 * `accessLevels` is selected explicitly: a partial user record makes the merge see
 * `undefined` and replace the array, stripping EMAIL_VERIFIED (docs/WORK_IN_PROGRESS.md
 * § 1.5). Returns whether a write happened, which is what keeps replays write-free.
 */
export const setAccessLevel = async (userId: string, level: AccessLevels, shouldHave: boolean): Promise<boolean> => {
    const [user] = await Store.users.findUser({ id: userId }, ['id', 'accessLevels']);
    if (!user) {
        return false;
    }

    const current: string[] = (user.accessLevels as string[]) || [];
    const has = current.includes(level);
    if (has === shouldHave) {
        return false;
    }

    const next = shouldHave ? mergeAccessLevels(current, [level]) : removeAccessLevels(current, [level]);
    await Store.users.updateUser({ accessLevels: JSON.stringify(next) }, { id: userId });

    logSpan({
        level: 'info',
        messageOrigin: 'API_SERVER',
        messages: [shouldHave ? `Granted ${level} on billing reconcile` : `Removed ${level} on billing reconcile`],
        traceArgs: { 'user.id': userId },
    });

    return true;
};

/**
 * Re-read one subscription from Play and bring its row and the account's
 * HABITS_PREMIUM in line with it.
 *
 * `options.playSub` lets a caller that already fetched the purchase skip a second
 * call (`null` meaning "Play does not know this token"). `options.revoked` marks a
 * refund: Play reports a revoked subscription as EXPIRED, and the row says
 * `revoked` so a refund can be told from a lapse in reporting.
 */
export const reconcileSubscription = async (
    row: ISubscriptionPurchaseRow,
    options: { playSub?: IPlaySubscriptionPurchase | null; revoked?: boolean; now?: number } = {},
): Promise<ReconcileOutcome> => {
    const now = options.now ?? Date.now();
    const playSub = options.playSub !== undefined
        ? options.playSub
        : (await getSubscriptionPurchase(row.purchaseToken)) ?? null;

    const lineItem = findLineItem(playSub, row.productId);
    const knownExpiry = lineItem?.expiryTime || row.expiryTime;
    const expiryTime = knownExpiry ? new Date(knownExpiry) : null;
    const status = options.revoked ? 'revoked' : resolveReconciledStatus(playSub, expiryTime, now);

    if (!status) {
        return 'skipped';
    }

    const subscriptionState = playSub?.subscriptionState ?? row.subscriptionState;
    const autoRenewing = readAutoRenewEnabled(lineItem) ?? row.autoRenewing;
    const isRowUnchanged = status === row.status
        && subscriptionState === row.subscriptionState
        && autoRenewing === row.autoRenewing
        && sameTime(row.expiryTime, expiryTime);

    if (!isRowUnchanged) {
        const plan = extractPlanDetails(lineItem);
        await Store.subscriptionPurchases.upsertByPurchaseToken({
            userId: row.userId,
            platform: row.platform,
            productId: row.productId,
            purchaseToken: row.purchaseToken,
            linkedPurchaseToken: playSub?.linkedPurchaseToken ?? row.linkedPurchaseToken,
            orderId: playSub?.latestOrderId ?? row.orderId,
            status,
            subscriptionState,
            autoRenewing,
            startTime: playSub?.startTime ? new Date(playSub.startTime) : row.startTime,
            expiryTime,
            // Keep what verify recorded when Play's answer no longer carries it
            // (an expired line item has no recurring price).
            priceAmountMicros: plan.priceAmountMicros ?? row.priceAmountMicros,
            priceCurrencyCode: plan.priceCurrencyCode ?? row.priceCurrencyCode,
            basePlanId: plan.basePlanId ?? row.basePlanId,
            offerId: plan.offerId ?? row.offerId,
            verificationPayload: playSub ?? row.verificationPayload,
        });
    }

    let accessChanged: boolean;
    if (status === 'active') {
        accessChanged = await setAccessLevel(row.userId, AccessLevels.HABITS_PREMIUM, true);
    } else {
        // Another live subscription (a resubscribe on a new token) still entitles.
        const otherActive = await Store.subscriptionPurchases.getActiveByUserId(row.userId);
        const isCoveredElsewhere = !!otherActive && otherActive.id !== row.id;
        accessChanged = await setAccessLevel(row.userId, AccessLevels.HABITS_PREMIUM, isCoveredElsewhere);
    }

    if (isRowUnchanged && !accessChanged) {
        return 'unchanged';
    }
    if (status === 'revoked') {
        return 'revoked';
    }
    if (status !== 'active') {
        return 'lapsed';
    }
    return row.status === 'active' ? 'renewed' : 'restored';
};

export interface IBillingReconcileCounters {
    evaluated: number;
    renewed: number;
    lapsed: number;
    restored: number;
    revoked: number;
    unchanged: number;
    skipped: number;
    voidedSeen: number;
    foundersRefunded: number;
    errors: number;
}

export const emptyBillingReconcileCounters = (): IBillingReconcileCounters => ({
    evaluated: 0,
    renewed: 0,
    lapsed: 0,
    restored: 0,
    revoked: 0,
    unchanged: 0,
    skipped: 0,
    voidedSeen: 0,
    foundersRefunded: 0,
    errors: 0,
});

const count = (counters: IBillingReconcileCounters, outcome: ReconcileOutcome) => {
    // eslint-disable-next-line no-param-reassign
    counters[outcome] += 1;
};

/**
 * The daily pass: every row whose paid period ends within the next day (or that
 * is on hold / paused and may have recovered). One failing row is counted and
 * logged, never allowed to stop the rest.
 */
export const reconcileDueSubscriptions = async (
    counters: IBillingReconcileCounters,
    now: number = Date.now(),
): Promise<void> => {
    const rows = await Store.subscriptionPurchases.listDueForReconcile(
        new Date(now + RECONCILE_LOOKAHEAD_MS),
        RECONCILE_BATCH_LIMIT,
    );

    // Sequential on purpose: a few hundred Play calls at most, and a burst of
    // parallel ones is what trips the Developer API's per-minute quota.
    // eslint-disable-next-line no-restricted-syntax
    for (const row of rows) {
        counters.evaluated += 1; // eslint-disable-line no-param-reassign
        try {
            // eslint-disable-next-line no-await-in-loop
            count(counters, await reconcileSubscription(row, { now }));
        } catch (err: any) {
            counters.errors += 1; // eslint-disable-line no-param-reassign
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Failed to reconcile a Habits subscription'],
                traceArgs: { 'subscription.id': row.id, 'error.message': err?.message },
            });
        }
    }
};

/**
 * A founder purchase was refunded or charged back. Marks the row and removes
 * HABITS_LIFETIME — unless something else still grants it: another active founder
 * row, or the referral reward (handlers/helpers/referralReward.ts), which grants the
 * same level for bringing friends and must survive a refund of an unrelated purchase.
 */
const refundLifetimePurchase = async (purchaseToken: string): Promise<boolean> => {
    const purchase = await Store.lifetimePurchases.getByPurchaseToken(purchaseToken);
    if (!purchase || purchase.status !== 'active') {
        return false;
    }

    await Store.lifetimePurchases.setStatus(purchase.id, 'refunded');

    const [otherActive, referralReward] = await Promise.all([
        Store.lifetimePurchases.getByUserId(purchase.userId),
        Store.referralRewards.getByUserId(purchase.userId),
    ]);
    const isCoveredElsewhere = (!!otherActive && otherActive.id !== purchase.id) || !!referralReward;

    if (!isCoveredElsewhere) {
        await setAccessLevel(purchase.userId, AccessLevels.HABITS_LIFETIME, false);
    }

    logSpan({
        level: 'warn',
        messageOrigin: 'API_SERVER',
        messages: ['Habits founder purchase voided by Google Play'],
        traceArgs: {
            'user.id': purchase.userId,
            'lifetime.id': purchase.id,
            'lifetime.keptByOtherGrant': isCoveredElsewhere,
        },
    });

    return true;
};

/**
 * One voided purchase token, of either kind. Returns what it did, for counting.
 * Idempotent: a refunded founder row and a revoked subscription row are both left
 * alone the second time.
 */
export const voidPurchaseToken = async (purchaseToken: string): Promise<'founder-refunded' | ReconcileOutcome | 'unknown'> => {
    if (await refundLifetimePurchase(purchaseToken)) {
        return 'founder-refunded';
    }

    const subscription = await Store.subscriptionPurchases.getByPurchaseToken(purchaseToken);
    if (subscription) {
        if (subscription.status === 'revoked') {
            return 'unchanged';
        }
        // The Play read is skipped: a voided subscription ends now whatever its
        // state says, and Play may still report the refunded period as ACTIVE for
        // a moment after the refund.
        return reconcileSubscription(subscription, { playSub: null, revoked: true });
    }

    return 'unknown';
};

/**
 * A notification for a token this service has never verified.
 *
 * Usually that is a purchase the client is about to verify (it will record the
 * row), or a pending one, and nothing is done. The case that matters is a
 * resubscribe or plan change: Play issues a NEW token linked to the old one, and a
 * user whose app never reopens would otherwise lose premium when the old row
 * lapses. When the linked token belongs to an account here and the new
 * subscription entitles, the new token is recorded for that same account.
 *
 * That is a guess, marked with `adoptedAt`: the same Play account may have bought
 * it while signed in to a different account here, and that client's verify call
 * usually arrives seconds after this notification. It claims the row then.
 */
export const adoptLinkedSubscription = async (
    purchaseToken: string,
    productId: string,
    now: number = Date.now(),
): Promise<'adopted' | 'ignored'> => {
    const playSub = await getSubscriptionPurchase(purchaseToken);
    if (!playSub?.linkedPurchaseToken) {
        return 'ignored';
    }

    const previous = await Store.subscriptionPurchases.getByPurchaseToken(playSub.linkedPurchaseToken);
    const lineItem = findLineItem(playSub, productId);
    const expiryTime = lineItem?.expiryTime ? new Date(lineItem.expiryTime) : null;
    if (!previous || !lineItem || resolveReconciledStatus(playSub, expiryTime, now) !== 'active') {
        return 'ignored';
    }

    await Store.subscriptionPurchases.upsertByPurchaseToken({
        userId: previous.userId,
        platform: previous.platform,
        productId,
        purchaseToken,
        linkedPurchaseToken: playSub.linkedPurchaseToken,
        orderId: playSub.latestOrderId || null,
        status: 'active',
        subscriptionState: playSub.subscriptionState || null,
        autoRenewing: readAutoRenewEnabled(lineItem) ?? null,
        startTime: playSub.startTime ? new Date(playSub.startTime) : null,
        expiryTime,
        ...extractPlanDetails(lineItem),
        verificationPayload: playSub,
        // An inferred owner: the purchasing client's verify may still claim it for
        // a different account (see `verifyPremiumPurchase`).
        adoptedAt: new Date(now),
    });
    await setAccessLevel(previous.userId, AccessLevels.HABITS_PREMIUM, true);

    // A plan change made from the Play Store app never reaches our client's
    // verify call, and Play refunds anything unacknowledged after three days.
    if (playSub.acknowledgementState !== V2_ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED) {
        await acknowledgeSubscriptionPurchase(productId, purchaseToken).catch((err: any) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Failed to acknowledge an adopted Habits subscription; Play refunds it in 3 days if not retried'],
                traceArgs: { 'user.id': previous.userId, 'error.message': err?.message },
            });
        });
    }

    return 'adopted';
};

/** The daily pass over `voidedpurchases.list`. */
export const reconcileVoidedPurchases = async (
    counters: IBillingReconcileCounters,
    now: number = Date.now(),
): Promise<void> => {
    const voided = await listVoidedPurchases(new Date(now - VOIDED_LOOKBACK_MS));

    // eslint-disable-next-line no-restricted-syntax
    for (const entry of voided) {
        if (!entry.purchaseToken) {
            // eslint-disable-next-line no-continue
            continue;
        }
        counters.voidedSeen += 1; // eslint-disable-line no-param-reassign
        try {
            // eslint-disable-next-line no-await-in-loop
            const outcome = await voidPurchaseToken(entry.purchaseToken);
            if (outcome === 'founder-refunded') {
                counters.foundersRefunded += 1; // eslint-disable-line no-param-reassign
            } else if (outcome !== 'unknown') {
                count(counters, outcome);
            }
        } catch (err: any) {
            counters.errors += 1; // eslint-disable-line no-param-reassign
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Failed to apply a voided Google Play purchase'],
                traceArgs: { 'error.message': err?.message, 'play.orderId': entry.orderId },
            });
        }
    }
};

/**
 * Both daily passes, as the digest calls them. Never throws: a Play outage must not
 * cost anyone their reminders.
 */
export const runDailyBillingReconcile = async (now: number = Date.now()): Promise<IBillingReconcileCounters> => {
    const counters = emptyBillingReconcileCounters();

    await reconcileDueSubscriptions(counters, now).catch((err: any) => {
        counters.errors += 1;
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Habits subscription reconcile pass failed'],
            traceArgs: { 'error.message': err?.message },
        });
    });

    await reconcileVoidedPurchases(counters, now).catch((err: any) => {
        counters.errors += 1;
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Habits voided-purchase pass failed'],
            traceArgs: { 'error.message': err?.message },
        });
    });

    return counters;
};
