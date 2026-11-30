import {
    it, describe, expect, beforeEach, jest,
} from '@jest/globals';
jest.mock('../../main/utilities/permissionsOrchestrator', () => ({ __esModule: true, default: {} }));
jest.mock('../../main/utilities/appReviewPrompt', () => ({ __esModule: true, recordPositiveSignal: jest.fn() }));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    DISMISSALS_BEFORE_QUIET,
    EMPTY_UPSELL_STATE,
    INTERSTITIAL_INTERVAL_MS,
    QUIET_PERIOD_MS,
    applyDismissal,
    applyImpression,
    canShowUpsell,
    recordUpsellDismissal,
    requestUpsellSlot,
    resetUpsellSessionForTests,
    CHECKIN_DAYS_STORAGE_KEY,
} from '../../main/utilities/upsellPolicy';
import { CHECKIN_DAYS_STORAGE_KEY as MOMENTS_KEY } from '../../main/utilities/habitCheckinMoments';

/**
 * The "after a win, never in the way" policy (#3276). One case per cap.
 */
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-01T12:00:00Z').getTime();
const ctx = (overrides: any = {}) => ({
    moment: 'milestone' as const,
    now: NOW,
    checkinDayCount: 10,
    hasShownThisSession: false,
    ...overrides,
});

describe('upsellPolicy — canShowUpsell', () => {
    it('allows an ask after a win for an established user', () => {
        expect(canShowUpsell(EMPTY_UPSELL_STATE, ctx())).toEqual({ show: true });
    });

    it('never asks on the check-in tap itself', () => {
        expect(canShowUpsell(EMPTY_UPSELL_STATE, ctx({ isCheckinTap: true })).show).toBe(false);
    });

    it('never asks during the first 3 check-in days, except to explain the capacity wall', () => {
        expect(canShowUpsell(EMPTY_UPSELL_STATE, ctx({ checkinDayCount: 2 })).show).toBe(false);
        expect(canShowUpsell(EMPTY_UPSELL_STATE, ctx({ moment: 'capacity', checkinDayCount: 0 })).show).toBe(false);
        expect(canShowUpsell(EMPTY_UPSELL_STATE, ctx({ moment: 'capacity', checkinDayCount: 0, isAtWall: true })).show).toBe(true);
    });

    it('shows at most one upsell per session', () => {
        expect(canShowUpsell(EMPTY_UPSELL_STATE, ctx({ hasShownThisSession: true })).show).toBe(false);
    });

    it('shows at most one interstitial per 7 days, but does not cap capacity strips', () => {
        const state = applyImpression(EMPTY_UPSELL_STATE, 'weekly-recap', NOW - INTERSTITIAL_INTERVAL_MS + DAY);
        expect(canShowUpsell(state, ctx()).show).toBe(false);
        expect(canShowUpsell(state, ctx({ moment: 'capacity' })).show).toBe(true);
        expect(canShowUpsell(state, ctx({ now: NOW + DAY })).show).toBe(true);
        expect(applyImpression(EMPTY_UPSELL_STATE, 'capacity', NOW).lastInterstitialAt).toBe(null);
    });

    it('goes quiet for 30 days after 3 dismissals, then starts counting again', () => {
        let state = EMPTY_UPSELL_STATE;
        for (let i = 0; i < DISMISSALS_BEFORE_QUIET; i += 1) {
            state = applyDismissal(state, NOW);
        }
        expect(state.quietUntil).toBe(NOW + QUIET_PERIOD_MS);
        expect(state.dismissCount).toBe(0);
        expect(canShowUpsell(state, ctx({ moment: 'capacity', isAtWall: true })).show).toBe(false);
        expect(canShowUpsell(state, ctx({ now: NOW + QUIET_PERIOD_MS + 1 })).show).toBe(true);
    });
});

describe('upsellPolicy — requestUpsellSlot', () => {
    beforeEach(async () => {
        resetUpsellSessionForTests();
        await AsyncStorage.clear();
        await AsyncStorage.setItem(CHECKIN_DAYS_STORAGE_KEY, JSON.stringify({ lastDayKey: '2026-12-01', dayCount: 5 }));
    });

    it('reads the same check-in-day key habitCheckinMoments writes', () => {
        expect(CHECKIN_DAYS_STORAGE_KEY).toBe(MOMENTS_KEY);
    });

    it('claims the session: the first surface wins, a second moment is refused, the same one keeps its slot', async () => {
        expect(await requestUpsellSlot('weekly-recap', { now: NOW })).toBe(true);
        expect(await requestUpsellSlot('milestone', { now: NOW })).toBe(false);
        expect(await requestUpsellSlot('weekly-recap', { now: NOW })).toBe(true);
    });

    it('stamps an interstitial so the next session is refused within 7 days', async () => {
        expect(await requestUpsellSlot('milestone', { now: NOW })).toBe(true);
        resetUpsellSessionForTests();
        expect(await requestUpsellSlot('weekly-recap', { now: NOW + DAY })).toBe(false);
    });

    it('records dismissals toward the quiet period', async () => {
        await recordUpsellDismissal('weekly-recap', NOW);
        await recordUpsellDismissal('weekly-recap', NOW);
        await recordUpsellDismissal('weekly-recap', NOW);
        resetUpsellSessionForTests();
        expect(await requestUpsellSlot('capacity', { now: NOW + DAY, isAtWall: true })).toBe(false);
    });
});
