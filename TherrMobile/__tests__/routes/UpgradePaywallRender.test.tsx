import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import {
    it, describe, expect, jest, beforeEach, afterEach,
} from '@jest/globals';

// Platform.OS is 'ios' under Jest, where nothing is for sale (see utilities/storePlatform).
let mockIsStorePlatform = true;
jest.mock('../../main/utilities/storePlatform', () => ({
    __esModule: true,
    isStorePlatform: () => mockIsStorePlatform,
}));

jest.mock('@react-native-firebase/analytics', () => ({
    __esModule: true,
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

jest.mock('../../main/utilities/toasts', () => ({
    __esModule: true,
    showToast: { success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

jest.mock('../../main/utilities/habitsBilling', () => {
    const actual: any = jest.requireActual('../../main/utilities/habitsBilling');

    return {
        __esModule: true,
        ...actual,
        endBilling: jest.fn(() => Promise.resolve()),
        initBilling: jest.fn(() => Promise.resolve(true)),
        isBillingSupported: jest.fn(() => true),
        // Platform.OS is 'ios' under Jest; the link is Android-only in the app.
        canManageSubscription: jest.fn(() => true),
        openManageSubscription: jest.fn(() => Promise.resolve(true)),
        fetchFounderProduct: jest.fn(() => Promise.resolve({
            displayPrice: '$19.99',
            oneTimePurchaseOfferDetails: { priceAmountMicros: '19990000', priceCurrencyCode: 'USD' },
        })),
        // The Plus product as Play returns it for a trial-eligible user (#3275):
        // monthly listed first on purpose, to prove the picker does not take the
        // first offer — annual + trial must still be the default.
        fetchPremiumProduct: jest.fn(() => Promise.resolve({
            subscriptionOfferDetails: [
                {
                    basePlanId: 'monthly',
                    offerToken: 'monthly-token',
                    offerTags: [],
                    pricingPhases: { pricingPhaseList: [{ formattedPrice: '$3.99', priceAmountMicros: '3990000', priceCurrencyCode: 'USD' }] },
                },
                {
                    basePlanId: 'annual',
                    offerToken: 'annual-token',
                    offerTags: [],
                    pricingPhases: { pricingPhaseList: [{ formattedPrice: '$24.99', priceAmountMicros: '24990000', priceCurrencyCode: 'USD' }] },
                },
                {
                    basePlanId: 'annual',
                    offerId: 'trial',
                    offerToken: 'annual-trial-token',
                    offerTags: ['trial'],
                    pricingPhases: {
                        pricingPhaseList: [
                            { formattedPrice: 'Free', priceAmountMicros: '0', priceCurrencyCode: 'USD' },
                            { formattedPrice: '$24.99', priceAmountMicros: '24990000', priceCurrencyCode: 'USD' },
                        ],
                    },
                },
            ],
        })),
        requestSubscriptionPurchase: jest.fn(() => Promise.reject(Object.assign(new Error('User cancelled'), { code: 'E_USER_CANCELLED' }))),
        getOwnedFounderPurchase: jest.fn(() => Promise.resolve(null)),
        getOwnedSubscription: jest.fn(() => Promise.resolve(null)),
    };
});

import { UpgradePaywall } from '../../main/routes/Habits/UpgradePaywall';
import { isBillingSupported, openManageSubscription, requestSubscriptionPurchase } from '../../main/utilities/habitsBilling';

/**
 * The redesigned paywall: one founder hero card, one quieter monthly card, and
 * "Not now" as a text link rather than a second brand-coloured button. These
 * check what each state puts on screen — the founder CTA, the seat count, the
 * value anchor, the sold-out fallback — through the rendered text, since the
 * point of the redesign is what the user reads.
 */

const LIFETIME_OFFER = {
    productId: 'habits_founder_unlock',
    total: 5000,
    claimed: 18,
    remaining: 4982,
    isSoldOut: false,
    isEntitled: false,
    purchase: null,
    isStoreConfigured: true,
};

const PREMIUM_OFFER = {
    productId: 'habits_premium_monthly',
    isEntitled: false,
    subscription: null,
    isStoreConfigured: true,
    isBrandSupported: true,
};

const buildProps = (overrides: any = {}) => ({
    user: { settings: { locale: 'en-us' }, details: { id: 'user-1' } },
    habits: { lifetimeOffer: LIFETIME_OFFER, premiumOffer: PREMIUM_OFFER },
    navigation: { goBack: jest.fn(), setOptions: jest.fn() },
    route: { params: {} },
    getLifetimeOffer: jest.fn(() => Promise.resolve(LIFETIME_OFFER)),
    getPremiumOffer: jest.fn(() => Promise.resolve(PREMIUM_OFFER)),
    verifyLifetimePurchase: jest.fn(() => Promise.resolve(null)),
    verifyPremiumPurchase: jest.fn(() => Promise.resolve(null)),
    getMe: jest.fn(() => Promise.resolve(null)),
    ...overrides,
});

// Walks the rendered JSON rather than `findAllByType(Text)` — app code resolves
// `react-native` through the local resolver proxy, so a `Text` imported here is a
// different module instance and never matches.
const getTextLines = (component: renderer.ReactTestRenderer): string[] => {
    const lines: string[] = [];

    const walk = (node: any) => {
        if (!node || typeof node === 'string') {
            return;
        }
        if (Array.isArray(node)) {
            node.forEach(walk);
            return;
        }
        if (node.type === 'Text') {
            const text = (node.children || [])
                .filter((child: any) => typeof child === 'string')
                .join('');
            if (text) {
                lines.push(text);
            }
        }
        (node.children || []).forEach(walk);
    };

    walk(component.toJSON());

    return lines;
};

const findButtons = (component: renderer.ReactTestRenderer) => component.root.findAll(
    (node: any) => node.props?.accessibilityRole === 'button' && typeof node.props?.onPress === 'function',
);

const renderPaywall = async (props: any) => {
    let component: any;

    await act(async () => {
        component = renderer.create(<UpgradePaywall {...props} />);
    });
    // Let the offer fetch and the store product reads settle.
    await act(async () => {
        await Promise.resolve();
    });

    return component as renderer.ReactTestRenderer;
};

describe('UpgradePaywall — redesigned layout', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('leads with the founder offer, its real price and the live seat count', async () => {
        const component = await renderPaywall(buildProps());
        const lines = getTextLines(component);

        expect(lines).toContain('$19.99');
        expect(lines).toContain('Get Plus for life · $19.99');
        expect(lines).toContain('4,982 of 5,000 founder spots left');
        // Plus is present but secondary: both plans, annual first and selected,
        // with the trial Play offered this user.
        expect(lines).toContain('Annual');
        expect(lines).toContain('$24.99');
        expect(lines).toContain('About $2.08 a month');
        expect(lines).toContain('7 days free');
        expect(lines).toContain('Monthly');
        expect(lines).toContain('$3.99');
        expect(lines).toContain('Start 7-day free trial');
        expect(lines).toContain('Free for 7 days, then $24.99 a year. Cancel anytime in Google Play.');
        // Anchored on the monthly plan: 19.99 / 3.99 → "less than 6 months".
        expect(lines).toContain('Founder access costs less than 6 months of the monthly plan.');
    });

    it('lists both halves of Streak Shield on the Plus card: the freezes and the 48-hour repair (#3312)', async () => {
        const component = await renderPaywall(buildProps());
        const lines = getTextLines(component);

        expect(lines).toContain('Up to 5 streak freezes, with one back every week');
        expect(lines).toContain('Repair a broken streak within 48 hours');
    });

    it('renders "Not now" as a link, not as a second primary button', async () => {
        const props = buildProps();
        const component = await renderPaywall(props);
        const notNow = findButtons(component).find(
            (node: any) => node.findAll((child: any) => child.props?.children === 'Not now').length > 0,
        );

        expect(notNow).toBeDefined();
        // Style is a function of pressed state; resolve it un-pressed.
        const style = notNow!.props.style({ pressed: false });
        const flat = Object.assign({}, ...(Array.isArray(style) ? style.filter(Boolean) : [style]));
        expect(flat.backgroundColor).toBeUndefined();

        await act(async () => {
            notNow!.props.onPress();
        });
        expect(props.navigation.goBack).toHaveBeenCalledTimes(1);
    });

    it('shows the limit meter with one pip per free slot when sent here by a 402', async () => {
        const component = await renderPaywall(buildProps({
            route: { params: { reason: 'habit-limit-reached', limit: 5 } },
        }));
        const lines = getTextLines(component);

        expect(lines).toContain("You've reached the free limit");
        expect(lines).toContain('All 5 free slots in use');
        // Host nodes only: the composite `View` and its host child both carry the label.
        const meter = component.root.findAll(
            (node: any) => node.type === 'View' && node.props?.accessibilityLabel === 'All 5 free slots in use',
        );
        expect(meter).toHaveLength(1);
        // The pips are the meter's non-Text children.
        const pips = meter[0].props.children[0];
        expect(pips).toHaveLength(5);
    });

    it('explains the start window, without a slot meter, when sent here by that refusal', async () => {
        const component = await renderPaywall(buildProps({
            route: { params: { reason: 'habit-start-limit-reached', limit: 3, startLimit: 5, startWindowDays: 30 } },
        }));
        const lines = getTextLines(component);

        expect(lines).toContain("You've started a lot of habits lately");
        expect(lines).toContain(
            'Free accounts start 5 new habits every 30 days. Get Plus to start as many as you like.',
        );
        // Slots are free, so a row of full pips would be a lie.
        expect(lines.some((line) => line.endsWith('free slots in use'))).toBe(false);
        // The offer itself is unchanged.
        expect(lines).toContain('Get Plus for life · $19.99');
    });

    it('drops the founder CTA but keeps the card when the offer is sold out, and promotes monthly', async () => {
        const soldOut = {
            ...LIFETIME_OFFER, claimed: 5000, remaining: 0, isSoldOut: true,
        };
        const component = await renderPaywall(buildProps({
            habits: { lifetimeOffer: soldOut, premiumOffer: PREMIUM_OFFER },
            getLifetimeOffer: jest.fn(() => Promise.resolve(soldOut)),
        }));
        const lines = getTextLines(component);

        expect(lines).toContain('All founder spots have been claimed.');
        expect(lines.some((line) => line.startsWith('Get Plus for life'))).toBe(false);
        expect(lines).toContain('Start 7-day free trial');
        // No anchor line: there is nothing to anchor against.
        expect(lines.some((line) => line.includes('costs less than'))).toBe(false);
    });

    it('buys the selected plan\'s offer, and a cancel is logged without a toast (#3275, #3277)', async () => {
        const { logEvent } = require('@react-native-firebase/analytics');
        const component = await renderPaywall(buildProps());

        // Switch to monthly, then subscribe.
        const monthlyOption = component.root.findAll((node: any) => node.props?.accessibilityRole === 'radio'
            && typeof node.props?.onPress === 'function')[1];
        await act(async () => { monthlyOption.props.onPress(); });
        expect(getTextLines(component)).toContain('Subscribe · $3.99');

        const paywall: any = component.root.findByType(UpgradePaywall).instance;
        const subscribe = findButtons(component).find((node: any) => node.props.onPress === paywall.handleSubscribe);
        await act(async () => { await subscribe!.props.onPress(); });

        expect(requestSubscriptionPurchase).toHaveBeenCalledWith('habits_premium_monthly', 'monthly-token');
        const names = (logEvent as jest.Mock).mock.calls.map((call: any[]) => call[1]);
        expect(names).toContain('habits_purchase_start');
        expect(names).toContain('habits_purchase_cancel');
        expect(names).not.toContain('habits_purchase_error');
        const { showToast } = require('../../main/utilities/toasts');
        expect(showToast.error).not.toHaveBeenCalled();
        expect(showToast.info).not.toHaveBeenCalled();
    });

    it('tells an entitled founder their number and offers only a way out', async () => {
        const owned = {
            ...LIFETIME_OFFER, isEntitled: true, purchase: { founderNumber: 42 },
        };
        const component = await renderPaywall(buildProps({
            habits: { lifetimeOffer: owned, premiumOffer: { ...PREMIUM_OFFER, isEntitled: true } },
            getLifetimeOffer: jest.fn(() => Promise.resolve(owned)),
        }));
        const lines = getTextLines(component);

        expect(lines).toContain("You're all set");
        expect(lines).toContain('You are founder #42.');
        expect(lines.some((line) => line.startsWith('Get Plus for life'))).toBe(false);
        expect(lines.some((line) => line.startsWith('Subscribe'))).toBe(false);
        expect(findButtons(component)).toHaveLength(1);
        // A founder with no subscription has nothing to manage in Play.
        expect(lines).not.toContain('Manage subscription in Google Play');
    });

    it('links a Plus subscriber to Play\'s subscription center to cancel or change plan', async () => {
        const subscribed = {
            ...PREMIUM_OFFER,
            isEntitled: true,
            subscription: { productId: 'habits_premium_monthly', status: 'active', basePlanId: 'annual' },
        };
        const component = await renderPaywall(buildProps({
            habits: { lifetimeOffer: { ...LIFETIME_OFFER, isEntitled: true }, premiumOffer: subscribed },
            getPremiumOffer: jest.fn(() => Promise.resolve(subscribed)),
        }));
        const lines = getTextLines(component);

        expect(lines).toContain('You have an active Plus subscription.');
        expect(lines).toContain('Manage subscription in Google Play');
        // The Founder Pass headline is not theirs: they will be billed again.
        expect(lines).not.toContain('Pay once. Plus for life.');
        expect(lines).toContain('Unlimited habits, and streak protection when life gets in the way.');

        const link = component.root.find(
            (node: any) => node.props?.accessibilityRole === 'link' && typeof node.props?.onPress === 'function',
        );
        await act(async () => {
            link.props.onPress();
        });

        expect(openManageSubscription).toHaveBeenCalledWith('habits_premium_monthly');
    });

    it('still offers a way back when neither offer loaded', async () => {
        const component = await renderPaywall(buildProps({
            habits: { lifetimeOffer: null, premiumOffer: null },
            getLifetimeOffer: jest.fn(() => Promise.reject(new Error('offline'))),
            getPremiumOffer: jest.fn(() => Promise.reject(new Error('offline'))),
        }));
        const lines = getTextLines(component);

        expect(lines).toContain('This offer is not available on your device right now.');
        expect(findButtons(component)).toHaveLength(1);
    });
});

/** iOS until it has StoreKit (#3223): the server still reports a configured store. */
describe('UpgradePaywall — on a platform with no store', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockIsStorePlatform = false;
        (isBillingSupported as jest.Mock).mockReturnValue(false);
    });

    afterEach(() => {
        mockIsStorePlatform = true;
        (isBillingSupported as jest.Mock).mockReturnValue(true);
    });

    const expectNothingForSale = (lines: string[]) => {
        expect(lines.filter((line) => /Google Play|Get Plus|get Plus|Subscribe|\$\d/.test(line))).toEqual([]);
        expect(lines).not.toContain('Founder Pass');
        expect(lines).not.toContain('Annual');
    };

    it('explains the habit limit and the free way out, and sells nothing', async () => {
        const props = buildProps({ route: { params: { reason: 'habit-limit-reached', limit: 3 } } });
        const component = await renderPaywall(props);
        const lines = getTextLines(component);

        expect(lines).toContain("You've reached the free limit");
        expect(lines).toContain(
            'Free accounts track 3 habits at a time. Archive one to make room: its check-ins, streak and journal entries are all kept.',
        );
        expect(lines).toContain('Not now');
        expect(lines).not.toContain('Nothing to buy here yet');
        expectNothingForSale(lines);
    });

    it('explains the start window without offering an upgrade', async () => {
        const component = await renderPaywall(buildProps({
            route: { params: { reason: 'habit-start-limit-reached', startLimit: 5, startWindowDays: 30 } },
        }));
        const lines = getTextLines(component);

        expect(lines).toContain(
            'Free accounts start 5 new habits every 30 days. You can start another when an earlier one passes that mark.',
        );
        expectNothingForSale(lines);
    });

    it('names the free plan, and no offer, when opened any other way', async () => {
        const component = await renderPaywall(buildProps());
        const lines = getTextLines(component);

        expect(lines).toContain("You're on the free plan");
        expect(lines.filter((line) => /\bbuy\b|\bpay\b|\boffer\b/i.test(line))).toEqual([]);
        expect(lines).not.toContain('Friends with Habits Plus');
        expectNothingForSale(lines);
    });

    it('tells an owner what they have without saying how it is paid for', async () => {
        const owned = { ...LIFETIME_OFFER, isEntitled: true, purchase: { founderNumber: 42 } };
        const component = await renderPaywall(buildProps({
            habits: { lifetimeOffer: owned, premiumOffer: PREMIUM_OFFER },
            getLifetimeOffer: jest.fn(() => Promise.resolve(owned)),
        }));
        const lines = getTextLines(component);

        expect(lines).toContain('You are founder #42.');
        expect(lines).not.toContain('Pay once. Plus for life.');
        expectNothingForSale(lines);
    });
});
