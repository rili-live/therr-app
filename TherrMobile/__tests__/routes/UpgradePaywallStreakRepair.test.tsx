import {
    it, describe, expect, beforeEach, jest,
} from '@jest/globals';

jest.mock('@react-native-firebase/analytics', () => ({
    __esModule: true,
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

jest.mock('../../main/utilities/habitsBilling', () => {
    const actual: any = jest.requireActual('../../main/utilities/habitsBilling');

    return {
        __esModule: true,
        ...actual,
        finishPurchase: jest.fn(() => Promise.resolve()),
        endBilling: jest.fn(() => Promise.resolve()),
        initBilling: jest.fn(() => Promise.resolve(true)),
        isBillingSupported: jest.fn(() => true),
        fetchFounderProduct: jest.fn(() => Promise.resolve(null)),
        getOwnedFounderPurchase: jest.fn(() => Promise.resolve(null)),
    };
});

jest.mock('../../main/utilities/toasts', () => ({
    __esModule: true,
    DURATION: {},
    showToast: { success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

jest.mock('../../main/utilities/streakRepair', () => ({
    __esModule: true,
    requestStreakRepair: jest.fn(() => Promise.resolve({ currentStreak: 13, restoredFrom: 12 })),
    clearPendingStreakRepair: jest.fn(() => Promise.resolve()),
    isNothingToRepairError: jest.fn(() => false),
}));

import { showToast } from '../../main/utilities/toasts';
import { requestStreakRepair, clearPendingStreakRepair } from '../../main/utilities/streakRepair';
import { UpgradePaywall } from '../../main/routes/Habits/UpgradePaywall';

/**
 * Two paywall outcomes from the 2026-12-09 subscriber review:
 *
 *   - A Plus purchase refused as `subscription-already-claimed` said "We could not
 *     confirm that purchase. It will be restored…", which sends the user to retry
 *     something that cannot work. It now says the Play account's Plus is on another
 *     account.
 *   - Opened from the streak-repair card, a purchase repairs the streak straight away
 *     instead of sending the user back to tap a second time.
 */
const PURCHASE: any = {
    purchaseToken: 'token-1',
    orderId: 'order-1',
    rawPurchase: { id: 'habits_premium_monthly' },
};

const buildInstance = (params: any = {}) => {
    const props: any = {
        user: { settings: {}, details: { id: 'user-1' } },
        habits: { premiumOffer: { productId: 'habits_premium_monthly' } },
        navigation: { goBack: jest.fn(), setOptions: jest.fn() },
        route: { params },
        verifyPremiumPurchase: jest.fn(() => Promise.resolve({ subscription: { basePlanId: 'annual' } })),
        getPremiumOffer: jest.fn(() => Promise.resolve(null)),
        getMe: jest.fn(() => Promise.resolve(null)),
    };

    const instance = new UpgradePaywall(props);
    instance.setState = jest.fn() as any;

    return { instance, props };
};

describe('UpgradePaywall — claimed subscription and streak repair', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('explains a subscription already on another account instead of "could not confirm"', async () => {
        const { instance, props } = buildInstance();
        props.verifyPremiumPurchase.mockImplementation(() => Promise.reject({
            response: { status: 409, data: { error: 'subscription-already-claimed' } },
        }));

        await instance.verifyPremiumAndFinish(PURCHASE);

        const [toast] = (showToast.error as jest.Mock).mock.calls[0] as any[];
        expect(toast.text1).toBe('Plus is linked to another account');
        expect(toast.text2).toContain('Sign in there, or switch Google Play accounts');
    });

    it('keeps the generic message for any other verify failure', async () => {
        const { instance, props } = buildInstance();
        props.verifyPremiumPurchase.mockImplementation(() => Promise.reject(new Error('network')));

        await instance.verifyPremiumAndFinish(PURCHASE);

        const [toast] = (showToast.error as jest.Mock).mock.calls[0] as any[];
        expect(toast.text2).toContain('We could not confirm that purchase');
    });

    it('repairs the streak the purchase was made for, and says so', async () => {
        const { instance } = buildInstance({ source: 'streak-repair', repairStreakId: 'streak-1', repairStreakBefore: 12 });

        await instance.verifyPremiumAndFinish(PURCHASE);

        expect(requestStreakRepair).toHaveBeenCalledWith('streak-1');
        expect(clearPendingStreakRepair).toHaveBeenCalled();
        const toasts = (showToast.success as jest.Mock).mock.calls.map((call: any[]) => call[0].text1);
        expect(toasts).toEqual(['Streak restored']);
    });

    it('does not touch streaks on an ordinary purchase', async () => {
        const { instance } = buildInstance({ source: 'drawer' });

        await instance.verifyPremiumAndFinish(PURCHASE);

        expect(requestStreakRepair).not.toHaveBeenCalled();
        expect(showToast.success).toHaveBeenCalledTimes(1);
    });

    it('still completes the purchase when the repair fails', async () => {
        (requestStreakRepair as jest.Mock).mockImplementationOnce(() => Promise.reject(new Error('500')));
        const { instance, props } = buildInstance({ source: 'streak-repair', repairStreakId: 'streak-1', repairStreakBefore: 12 });

        await instance.verifyPremiumAndFinish(PURCHASE);

        expect(props.navigation.goBack).toHaveBeenCalled();
        expect(showToast.error).not.toHaveBeenCalled();
        expect((showToast.success as jest.Mock).mock.calls[0][0]).toBeTruthy();
    });
});
