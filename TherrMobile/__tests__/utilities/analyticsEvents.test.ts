import {
    it, describe, expect, beforeEach, jest,
} from '@jest/globals';

jest.mock('@react-native-firebase/analytics', () => ({
    __esModule: true,
    getAnalytics: jest.fn(() => ({ __instance: true })),
    logEvent: jest.fn(() => Promise.resolve()),
    setUserId: jest.fn(() => Promise.resolve()),
    setUserProperties: jest.fn(() => Promise.resolve()),
}));

import {
    getAnalytics, logEvent, setUserId, setUserProperties,
} from '@react-native-firebase/analytics';
import {
    buildAnalyticsUserProperties, isFirstCompletionResponse, logAppEvent, setAnalyticsUser, toIsoWeek,
} from '../../main/utilities/analyticsEvents';

/**
 * Both behaviours here exist because their absence is silent.
 *
 * A rejected `logEvent` inside a check-in or a purchase would surface to the
 * user as that action failing, and an `undefined` param reaches Firebase as the
 * string "undefined" — a funnel grouped on `userId` then reports a cohort that
 * does not exist rather than reporting a gap.
 */
describe('logAppEvent', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (logEvent as jest.Mock).mockImplementation(() => Promise.resolve());
        (getAnalytics as jest.Mock).mockImplementation(() => ({ __instance: true }));
    });

    it('forwards the event name and its defined params', () => {
        logAppEvent('habit_checkin_complete', { userId: 'user-1', source: 'dashboard' });

        expect(logEvent).toHaveBeenCalledWith(
            expect.anything(),
            'habit_checkin_complete',
            { userId: 'user-1', source: 'dashboard' },
        );
    });

    it('omits an undefined param rather than sending the string "undefined"', () => {
        // `userId` is read off a user record a push-driven path may not have
        // loaded. Firebase records undefined as a literal, turning a missing
        // value into a populated wrong one.
        logAppEvent('habit_checkin_complete', { userId: undefined, source: 'pushAction' });

        expect(logEvent).toHaveBeenCalledWith(
            expect.anything(),
            'habit_checkin_complete',
            { source: 'pushAction' },
        );
    });

    it('omits a null param for the same reason', () => {
        logAppEvent('habits_founder_unlock_purchase', { value: null, currency: null, isRecovery: false });

        expect(logEvent).toHaveBeenCalledWith(
            expect.anything(),
            'habits_founder_unlock_purchase',
            { isRecovery: 'false' },
        );
    });

    it('keeps a falsy-but-real value', () => {
        logAppEvent('habit_pact_create', { partnerCount: 0, hasProof: false });

        expect(logEvent).toHaveBeenCalledWith(
            expect.anything(),
            'habit_pact_create',
            // `0` survives as a number; `false` is stringified — see below.
            { partnerCount: 0, hasProof: 'false' },
        );
    });

    it('sends a boolean as a string, because Firebase drops it otherwise', () => {
        // Firebase constrains a custom param to string | number and applies that
        // during cloud processing, so a boolean is discarded with no rejection on
        // the device. `hasProof` and `isRecovery` would never reach GA4 at all, and
        // a param that never arrives looks exactly like an event nobody fired.
        logAppEvent('habits_founder_unlock_purchase', { isRecovery: true, hasProof: false });

        expect(logEvent).toHaveBeenCalledWith(
            expect.anything(),
            'habits_founder_unlock_purchase',
            { isRecovery: 'true', hasProof: 'false' },
        );
    });

    it('leaves a number a number, so GA4 can still aggregate it', () => {
        // The purchase value is the one param that has to stay numeric: stringifying
        // it would make the conversion import a count again, which is the thing
        // `resolvePurchaseValue` exists to avoid.
        logAppEvent('habits_founder_unlock_purchase', { value: 19.99, currency: 'USD', partnerCount: 0 });

        expect(logEvent).toHaveBeenCalledWith(
            expect.anything(),
            'habits_founder_unlock_purchase',
            { value: 19.99, currency: 'USD', partnerCount: 0 },
        );
    });

    it('swallows a rejection so measurement cannot break what it measures', async () => {
        (logEvent as jest.Mock).mockImplementation(
            () => Promise.reject(new Error('analytics not initialized')),
        );

        // The helper logs the swallowed error; keep it out of the test output.
        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);

        try {
            expect(() => logAppEvent('habits_paywall_view', { userId: 'user-1' })).not.toThrow();

            // Nothing to await on the caller's side, so let the rejection land.
            await Promise.resolve();
            await Promise.resolve();
        } finally {
            logSpy.mockRestore();
        }
    });

    it('swallows a synchronous throw from logEvent, which validates its name inline', async () => {
        // react-native-firebase validates the event name with a bare `throw`, not a
        // rejected promise, so `.catch()` never sees it. Escaping here would fail the
        // check-in whose `.then()` this is called from — one the server already
        // recorded — rather than merely losing the event.
        (logEvent as jest.Mock).mockImplementation(() => {
            throw new Error("'name' the event name is reserved and can not be used.");
        });

        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);

        try {
            expect(() => logAppEvent('habit_checkin_complete', { userId: 'user-1' })).not.toThrow();
        } finally {
            logSpy.mockRestore();
        }
    });

    it('swallows a throw from getAnalytics before the SDK has an app', () => {
        // `getAnalytics()` resolves the default Firebase app and throws when it does
        // not exist yet. The paywall calls this first thing in componentDidMount, so
        // an escape blanks the screen the app earns money on.
        (getAnalytics as jest.Mock).mockImplementation(() => {
            throw new Error("No Firebase App '[DEFAULT]' has been created");
        });

        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);

        try {
            expect(() => logAppEvent('habits_paywall_view', { userId: 'user-1' })).not.toThrow();
            expect(logEvent).not.toHaveBeenCalled();
        } finally {
            logSpy.mockRestore();
        }
    });

    it('is callable with no params at all', () => {
        logAppEvent('habit_solo_start');

        expect(logEvent).toHaveBeenCalledWith(expect.anything(), 'habit_solo_start', {});
    });
});

/** #3272: GA4 counted installs, not people, because nothing ever set a user id. */
describe('analytics user identity', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (getAnalytics as jest.Mock).mockImplementation(() => ({ __instance: true }));
    });

    it('sets the user id and the properties it is given', () => {
        setAnalyticsUser('user-1', { is_entitled: 'false' });

        expect(setUserId).toHaveBeenCalledWith({ __instance: true }, 'user-1');
        expect(setUserProperties).toHaveBeenCalledWith({ __instance: true }, { is_entitled: 'false' });
    });

    it('clears the user id on sign-out and never throws', () => {
        setAnalyticsUser(null);
        expect(setUserId).toHaveBeenCalledWith({ __instance: true }, null);

        (getAnalytics as jest.Mock).mockImplementation(() => { throw new Error('no default app'); });
        expect(() => setAnalyticsUser('user-1', { is_entitled: 'true' })).not.toThrow();
    });

    it('builds string properties and leaves out what the caller does not know', () => {
        expect(buildAnalyticsUserProperties({ accessLevels: ['user.habits.lifetime'], createdAt: '2026-11-25T10:00:00Z' }))
            .toEqual({ is_entitled: 'true', signup_week: '2026-W48' });
        expect(buildAnalyticsUserProperties({ hasActivePact: false })).toEqual({ has_active_pact: 'false' });
        expect(buildAnalyticsUserProperties({ accessLevels: [] })).toEqual({ is_entitled: 'false' });
    });

    it('names ISO weeks, including across a year boundary', () => {
        expect(toIsoWeek('2026-11-30T00:00:00Z')).toBe('2026-W49');
        expect(toIsoWeek('2027-01-01T12:00:00Z')).toBe('2026-W53');
        expect(toIsoWeek(null)).toBe(undefined);
        expect(toIsoWeek('nope')).toBe(undefined);
    });
});

describe('isFirstCompletionResponse', () => {
    // CheckinDetail logs habit_checkin_complete only for the day's first completion, so a note added
    // to a check-in the dashboard already logged is not counted twice (#3272).
    it('tells a first completion from a re-save', () => {
        expect(isFirstCompletionResponse({ status: 'completed', graceDaysConsumed: 0 })).toBe(true);
        expect(isFirstCompletionResponse({ status: 'completed', proofXpEarned: 5 })).toBe(false);
        expect(isFirstCompletionResponse({ status: 'skipped', graceDaysConsumed: 0 })).toBe(false);
        expect(isFirstCompletionResponse(undefined)).toBe(false);
    });
});
