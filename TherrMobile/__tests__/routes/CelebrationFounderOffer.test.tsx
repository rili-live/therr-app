import 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import {
    it, describe, expect, jest, beforeEach, afterEach,
} from '@jest/globals';

// Platform.OS is 'ios' under Jest, where nothing is for sale (see utilities/storePlatform).
jest.mock('../../main/utilities/storePlatform', () => ({
    __esModule: true,
    isStorePlatform: () => true,
}));

/**
 * The milestone screen's founder button must count an impression whenever it is shown.
 *
 * Regression: the impression was logged from a mount-only effect. The dashboard fetches the
 * lifetime offer in parallel with the celebration, so when the offer landed after the screen
 * was up, the button appeared with no impression — and the surface's click-through read as
 * higher than it was.
 */
jest.mock('lottie-react-native', () => 'LottieView');
jest.mock('../../main/utilities/rewardFeedback', () => ({
    __esModule: true,
    triggerRewardCelebration: () => () => undefined,
}));
jest.mock('../../main/utilities/analyticsEvents', () => ({
    __esModule: true,
    logAppEvent: jest.fn(),
}));
jest.mock('../../main/utilities/celebrationQueue', () => ({
    __esModule: true,
    default: { onDismissed: jest.fn() },
}));
jest.mock('../../main/utilities/upsellPolicy', () => ({
    __esModule: true,
    requestUpsellSlot: jest.fn(() => Promise.resolve(true)),
}));
jest.mock('../../main/utilities/getConfig', () => ({
    __esModule: true,
    default: () => ({ featureFlags: { [require('therr-js-utilities/constants').FeatureFlags.ENABLE_HABITS_LIFETIME_OFFER]: true } }),
}));

import { Celebration } from '../../main/routes/Celebration';
import { logAppEvent } from '../../main/utilities/analyticsEvents';
import { requestUpsellSlot } from '../../main/utilities/upsellPolicy';

// The upsell policy answers asynchronously; let its promise settle inside act().
const flushPolicy = async () => {
    await act(async () => {
        await Promise.resolve();
    });
};

const milestoneParams = {
    type: 'streak',
    streak: 30,
    week: [],
    milestone: true,
    perfectWeek: false,
    newLongest: true,
    date: '2026-09-25',
};

const liveOffer = {
    isEntitled: false,
    isStoreConfigured: true,
    isSoldOut: false,
    remaining: 4200,
} as any;

const user = { settings: { locale: 'en-us', mobileThemeName: 'light' }, details: {} } as any;

const navigation = {
    goBack: jest.fn(),
    navigate: jest.fn(),
    reset: jest.fn(),
    canGoBack: jest.fn(() => true),
    isFocused: jest.fn(() => true),
};

const buildElement = (lifetimeOffer: any, premiumOffer: any = null) => (
    <Celebration
        navigation={navigation}
        route={{ params: milestoneParams }}
        user={user}
        lifetimeOffer={lifetimeOffer}
        premiumOffer={premiumOffer}
        markDailyStreakCelebrated={jest.fn(() => Promise.resolve())}
        acknowledgePlacement={jest.fn(() => Promise.resolve())}
    />
);

const impressions = () => (logAppEvent as jest.Mock).mock.calls
    .filter(([name]) => name === 'habits_upgrade_nudge_view');

describe('Celebration — founder offer impression', () => {
    let tree: renderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        jest.useFakeTimers();
        (logAppEvent as jest.Mock).mockClear();
        (requestUpsellSlot as jest.Mock).mockClear();
        (requestUpsellSlot as jest.Mock).mockImplementation(() => Promise.resolve(true));
    });

    afterEach(() => {
        act(() => {
            tree?.unmount();
        });
        tree = undefined;
        jest.useRealTimers();
    });

    it('logs the impression when the offer arrives after the screen is up', async () => {
        act(() => {
            tree = renderer.create(buildElement(null));
        });
        await flushPolicy();
        expect(impressions()).toHaveLength(0);

        act(() => {
            tree!.update(buildElement(liveOffer));
        });
        await flushPolicy();

        expect(impressions()).toEqual([['habits_upgrade_nudge_view', { source: 'celebration-milestone', variant: 'founder' }]]);
        expect(requestUpsellSlot).toHaveBeenCalledWith('milestone');
    });

    it('logs it once, not on every re-render', async () => {
        act(() => {
            tree = renderer.create(buildElement(liveOffer));
        });
        await flushPolicy();
        act(() => {
            tree!.update(buildElement({ ...liveOffer, remaining: 4199 }));
        });
        await flushPolicy();

        expect(impressions()).toHaveLength(1);
    });

    it('shows nothing when the upsell policy declines (#3276)', async () => {
        (requestUpsellSlot as jest.Mock).mockImplementation(() => Promise.resolve(false));
        act(() => {
            tree = renderer.create(buildElement(liveOffer));
        });
        await flushPolicy();

        expect(impressions()).toHaveLength(0);
    });

    it('offers Plus once the Founder Pass is no longer on sale', async () => {
        act(() => {
            tree = renderer.create(buildElement(
                { ...liveOffer, isSoldOut: true },
                { isEntitled: false, isStoreConfigured: true, productId: 'habits_premium_monthly' },
            ));
        });
        await flushPolicy();

        expect(impressions()).toEqual([['habits_upgrade_nudge_view', { source: 'celebration-milestone', variant: 'plus' }]]);
        // Names the run on screen rather than asking for a product tour.
        expect(JSON.stringify(tree!.toJSON())).toContain('Protect your 30-day streak with Plus');
    });

    it('logs nothing when no offer is ever shown', () => {
        act(() => {
            tree = renderer.create(buildElement(null));
        });

        expect(impressions()).toHaveLength(0);
    });
});
