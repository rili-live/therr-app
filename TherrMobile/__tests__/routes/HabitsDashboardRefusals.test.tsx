import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';
import Toast from 'react-native-toast-message';

/**
 * How the habits dashboard reacts when the server refuses an action.
 *
 * The app's response interceptor (`main/interceptors.ts`) rejects with the
 * response *body* — whose `statusCode` echoes the HTTP status — not the axios
 * error, so `err.response` is always undefined in a screen. The "continue solo"
 * handler read `err.response.data`, which meant the solo-lock explanation never
 * showed and every lock looked like a failure. The errors below are built in the
 * shape the interceptor actually produces.
 */

jest.mock('react-native-toast-message', () => ({
    __esModule: true,
    default: { show: jest.fn(), hide: jest.fn() },
}));

jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true,
    default: { requestIfAppropriate: jest.fn() },
}));

// Pulled in transitively via constants; resolves its native module at import time.
jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: {},
    AndroidImportance: { DEFAULT: 3, HIGH: 4, LOW: 2 },
    AndroidChannel: {},
}));

jest.mock('react-native-image-crop-picker', () => ({
    __esModule: true,
    default: { openPicker: jest.fn(), openCamera: jest.fn() },
}));

jest.mock('react-native-blob-util', () => ({
    __esModule: true,
    default: { fetch: jest.fn(), wrap: jest.fn() },
}));

jest.mock('@react-native-firebase/analytics', () => ({
    __esModule: true,
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

jest.mock('react-native-permissions', () => ({
    __esModule: true,
    requestMultiple: jest.fn(() => Promise.resolve({})),
    checkMultiple: jest.fn(() => Promise.resolve({})),
    check: jest.fn(() => Promise.resolve('granted')),
    PERMISSIONS: { IOS: {}, ANDROID: {} },
    RESULTS: { GRANTED: 'granted', DENIED: 'denied', BLOCKED: 'blocked' },
}));

// Pinned rather than read from env-config, which resolves flags per brand: the
// paywall route only exists with the lifetime offer switched on.
jest.mock('../../main/utilities/getConfig', () => {
    const actual: any = jest.requireActual('../../main/utilities/getConfig');
    const getActualConfig = actual.default || actual;
    return {
        __esModule: true,
        default: () => {
            const config = getActualConfig();
            return {
                ...config,
                featureFlags: { ...config.featureFlags, ENABLE_HABITS_LIFETIME_OFFER: true },
            };
        },
    };
});

// Imported after the mocks above deliberately — the screen pulls in a chain of
// native modules at import time.
import { HabitsDashboard } from '../../main/routes/Habits/Dashboard';
import celebrationQueue from '../../main/utilities/celebrationQueue';

const HABIT: any = { id: 'goal-1', name: 'Morning run' };

const flushPromises = () => new Promise<void>((resolve) => { setImmediate(resolve); });

const buildInstance = ({ checkinError, continueSoloError, acceptError, renewError }: {
    checkinError?: any; continueSoloError?: any; acceptError?: any; renewError?: any;
}) => {
    const props: any = {
        user: { settings: {}, details: { id: 'me' } },
        habits: {
            habitGoals: [HABIT], todayCheckins: [], streaks: [], pacts: [], activePacts: [], pendingInvites: [],
        },
        navigation: { navigate: jest.fn(), addListener: jest.fn() },
        route: { params: {} },
        createCheckin: jest.fn(() => Promise.reject(checkinError)),
        continueSoloUserHabit: jest.fn(() => Promise.reject(continueSoloError)),
        getActiveStreaks: jest.fn(() => Promise.resolve([])),
        getUserGoals: jest.fn(),
        getTodayCheckins: jest.fn(),
        getActivePacts: jest.fn(),
        getUserPacts: jest.fn(),
        getPendingInvites: jest.fn(),
        getUserHabitEligibility: jest.fn(),
        acceptPact: jest.fn(() => (acceptError ? Promise.reject(acceptError) : Promise.resolve({}))),
        renewPact: jest.fn(() => (renewError ? Promise.reject(renewError) : Promise.resolve({}))),
        declinePact: jest.fn(),
        nudgePact: jest.fn(),
        markCheckinOptimistic: jest.fn(),
        replaceTodayCheckins: jest.fn(),
        replaceActiveStreaks: jest.fn(),
    };

    const instance = new HabitsDashboard(props);
    instance.setState = jest.fn((partial: any) => {
        instance.state = { ...instance.state, ...partial };
    }) as any;
    instance.handleRefresh = jest.fn() as any;

    return { instance, props };
};

describe('habits dashboard — server refusals', () => {
    beforeEach(() => {
        (Toast.show as any).mockClear();
        (Toast.hide as any)?.mockClear?.();
        celebrationQueue.reset();
    });

    it('routes a check-in refused at the habit cap to the paywall', async () => {
        const { instance, props } = buildInstance({
            checkinError: {
                statusCode: 402,
                message: 'Free accounts can track 5 habits at a time.',
                error: 'habit-limit-reached',
                limit: 5,
                upgradeRequired: true,
            },
        });

        instance.handleCheckin(HABIT);
        await flushPromises();

        expect(props.navigation.navigate).toHaveBeenCalledWith('UpgradePaywall', {
            reason: 'habit-limit-reached',
            limit: 5,
            source: 'dashboard-checkin',
        });
        // The tap is optimistic now (#3282): the success toast went up at once, and the refusal
        // takes it down again and rolls the row back — it never shows an error on top.
        expect((Toast.show as any).mock.calls).toHaveLength(1);
        expect(((Toast.show as any).mock.calls[0][0] as any).type).toMatch(/^success/);
        expect(Toast.hide).toHaveBeenCalled();
    });

    it('rolls the optimistic check-in back when the cap refuses it (#3282)', async () => {
        const { instance, props } = buildInstance({
            checkinError: { statusCode: 402, error: 'habit-limit-reached', limit: 5, upgradeRequired: true },
        });
        const streaks = [{ id: 's', habitGoalId: HABIT.id, currentStreak: 3, lastCompletedDate: '2000-01-01' }];
        props.habits.activeStreaks = streaks;

        instance.handleCheckin(HABIT);
        // Done before any answer.
        expect(props.markCheckinOptimistic).toHaveBeenCalledWith(expect.objectContaining({ habitGoalId: HABIT.id, status: 'completed' }));
        expect(props.replaceActiveStreaks.mock.calls[0][0][0].currentStreak).toBe(4);

        await flushPromises();

        // Taken back: today's list without the optimistic row, and the streaks as they were.
        expect(props.replaceTodayCheckins).toHaveBeenCalledWith([]);
        expect(props.replaceActiveStreaks).toHaveBeenLastCalledWith(streaks);
        expect(props.navigation.navigate).toHaveBeenCalledWith('UpgradePaywall', expect.objectContaining({ reason: 'habit-limit-reached' }));
    });

    it('routes a pact accept refused at the habit cap to the paywall', async () => {
        // Accepting takes a slot, so the cap refuses it with the same 402 a
        // check-in gets. It used to surface as "could not accept", which told a
        // user their friend's invite was broken.
        const { instance, props } = buildInstance({
            acceptError: {
                statusCode: 402,
                message: 'Free accounts can track 5 habits at a time.',
                error: 'habit-limit-reached',
                limit: 5,
                upgradeRequired: true,
            },
        });

        instance.handleAcceptInvite({ id: 'pact-1' } as any);
        await flushPromises();

        expect(props.navigation.navigate).toHaveBeenCalledWith('UpgradePaywall', {
            reason: 'habit-limit-reached',
            limit: 5,
            source: 'pact-accept',
        });
        expect(Toast.show).not.toHaveBeenCalled();
    });

    it('still reports any other accept failure as an error', async () => {
        const { instance, props } = buildInstance({
            acceptError: { statusCode: 500, message: 'SQL:PACTS_ROUTES:ERROR' },
        });

        instance.handleAcceptInvite({ id: 'pact-1' } as any);
        await flushPromises();

        expect(props.navigation.navigate).not.toHaveBeenCalledWith('UpgradePaywall', expect.anything());
        expect((Toast.show as any).mock.calls).toHaveLength(1);
        expect(((Toast.show as any).mock.calls[0][0] as any).type).toMatch(/^error/);
    });

    it('re-reads the pacts when an accept is refused, so a withdrawn invite leaves the screen', async () => {
        const { instance } = buildInstance({
            acceptError: { statusCode: 400, message: 'This pact is not pending' },
        });

        instance.handleAcceptInvite({ id: 'pact-1' } as any);
        await flushPromises();

        expect(instance.handleRefresh).toHaveBeenCalledTimes(1);
    });

    it('routes a renewal refused at the habit cap to the paywall (#3743)', async () => {
        const { instance, props } = buildInstance({
            renewError: { statusCode: 402, message: 'Free accounts can track 3 habits.', error: 'habit-limit-reached', limit: 3 },
        });

        instance.handleRenewPact({ id: 'pact-1', durationDays: 30 } as any);
        await flushPromises();

        expect(props.navigation.navigate).toHaveBeenCalledWith('UpgradePaywall', {
            reason: 'habit-limit-reached',
            limit: 3,
            source: 'pact-renew',
        });
        expect(Toast.show).not.toHaveBeenCalled();
        expect(instance.state.renewingPactId).toBeNull();
    });

    it('still reports any other renewal failure as an error, and re-reads the pacts', async () => {
        const { instance, props } = buildInstance({
            renewError: { statusCode: 409, message: 'This pact has already been renewed' },
        });

        instance.handleRenewPact({ id: 'pact-1', durationDays: 30 } as any);
        await flushPromises();

        expect(props.navigation.navigate).not.toHaveBeenCalled();
        expect(((Toast.show as any).mock.calls[0][0] as any).text2).toBe('This pact has already been renewed');
        expect(instance.handleRefresh).toHaveBeenCalledTimes(1);
    });

    it('still reports any other check-in failure as an error', async () => {
        const { instance, props } = buildInstance({
            checkinError: { statusCode: 500, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' },
        });

        instance.handleCheckin(HABIT);
        await flushPromises();

        expect(props.navigation.navigate).not.toHaveBeenCalledWith('UpgradePaywall', expect.anything());
        // The optimistic success toast, then the error once the 500 rolls it back.
        const calls = (Toast.show as any).mock.calls;
        expect(calls).toHaveLength(2);
        expect((calls[1][0] as any).type).toMatch(/^error/);
        expect(Toast.hide).toHaveBeenCalled();
    });

    it('explains a solo lock on "continue solo" instead of reporting a failure', async () => {
        const { instance } = buildInstance({
            continueSoloError: {
                statusCode: 403,
                error: 'solo-locked',
                invitedCount: 1,
                requiredCount: 3,
            },
        });

        instance.handleContinueSolo({ userHabit: { id: 'uh-1' }, goal: HABIT } as any);
        await flushPromises();

        expect((Toast.show as any).mock.calls).toHaveLength(1);
        expect(((Toast.show as any).mock.calls[0][0] as any).type).toBe('info');
    });
});
