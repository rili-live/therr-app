import { finishPurchase, startPurchaseRecovery } from './habitsBilling';
import { logAppEvent } from './analyticsEvents';

/**
 * Starts the app-start purchase recovery once per app session (#3274), for an
 * account that is not already entitled. See `startPurchaseRecovery` for why.
 *
 * Kept outside the screen so a dashboard remount (tab switch, a reset) never
 * registers a second listener, and so the screen only supplies the actions.
 */
let hasStarted = false;

export interface IEnsurePurchaseRecoveryArgs {
    lifetimeOffer: any;
    premiumOffer: any;
    // `Function` because that is how the connected screens type their bound actions.

    verifyLifetimePurchase: Function;

    verifyPremiumPurchase: Function;
    /** Refresh the user record so gates see the new access level. */
    refreshUser: () => Promise<any>;
    userId?: string;
}

export const ensurePurchaseRecovery = ({
    lifetimeOffer,
    premiumOffer,
    verifyLifetimePurchase,
    verifyPremiumPurchase,
    refreshUser,
    userId,
}: IEnsurePurchaseRecoveryArgs): void => {
    if (hasStarted || !lifetimeOffer && !premiumOffer) {
        return;
    }
    if (lifetimeOffer?.isEntitled || premiumOffer?.isEntitled) {
        return;
    }
    hasStarted = true;

    startPurchaseRecovery({
        founderProductId: lifetimeOffer?.isStoreConfigured ? lifetimeOffer.productId : null,
        premiumProductId: premiumOffer?.isStoreConfigured ? premiumOffer.productId : null,
        onPurchase: async (purchase, kind) => {
            const verify = kind === 'founder' ? verifyLifetimePurchase : verifyPremiumPurchase;
            try {
                await verify({ platform: 'android', purchaseToken: purchase.purchaseToken, orderId: purchase.orderId });
            } catch {
                return false;
            }
            await finishPurchase(purchase.rawPurchase);
            logAppEvent(kind === 'founder' ? 'habits_founder_unlock_purchase' : 'habits_premium_subscription_purchase', {
                userId,
                isRecovery: true,
                source: 'app-start',
            });
            await refreshUser().catch(() => null);
            return true;
        },
    }).catch(() => {
        hasStarted = false;
    });
};

/** Test seam. */
export const resetPurchaseRecoveryForTests = () => {
    hasStarted = false;
};
