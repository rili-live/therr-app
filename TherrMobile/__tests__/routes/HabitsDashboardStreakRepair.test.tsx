import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';

/**
 * Who sees the streak-repair card, and what it says when the check-in that broke the streak came
 * from somewhere other than the dashboard's own button.
 *
 * The stored offer outlives a logout, so it must only ever be shown to the account that lost the
 * streak: anyone else would be offered Plus for a repair the server refuses.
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
    request: jest.fn(() => Promise.resolve('granted')),
    PERMISSIONS: { IOS: {}, ANDROID: {} },
    RESULTS: { GRANTED: 'granted', DENIED: 'denied', BLOCKED: 'blocked' },
}));

// Imported after the mocks above deliberately — the screen pulls in a chain of
// native modules at import time.
import { HabitsDashboard } from '../../main/routes/Habits/Dashboard';
import { CHECKIN_QUEUE_KEY } from '../../main/utilities/checkinQueue';
import { rememberStreakBroken } from '../../main/utilities/streakRepair';

const flushPromises = async () => {
    for (let i = 0; i < 5; i += 1) {
        await new Promise<void>((resolve) => { setImmediate(resolve); });
    }
};

const brokenCheckin = () => ({
    id: 'checkin-1',
    streakBroken: {
        streakId: 'streak-1',
        streakBefore: 12,
        repairableUntil: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
    },
});

const buildInstance = (userId: string, createCheckin: any = jest.fn()) => {
    const props: any = {
        user: { settings: { locale: 'en-us' }, details: { id: userId } },
        habits: {
            habitGoals: [], todayCheckins: [], streaks: [], pacts: [], activePacts: [], pendingInvites: [],
            premiumOffer: { isEntitled: true },
        },
        navigation: { navigate: jest.fn(), addListener: jest.fn() },
        route: { params: {} },
        createCheckin,
    };
    const instance = new HabitsDashboard(props);
    instance.setState = jest.fn((partial: any) => {
        instance.state = { ...instance.state, ...partial };
    }) as any;
    instance.handleRefresh = jest.fn() as any;
    return instance;
};

describe('habits dashboard streak-repair offer', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
    });

    it('shows the offer to the account that lost the streak, and not to the next one to sign in', async () => {
        rememberStreakBroken(brokenCheckin(), 'user-1', 'Read');
        await flushPromises();

        const other = buildInstance('user-2');
        other.loadStreakRepairOffer();
        const owner = buildInstance('user-1');
        owner.loadStreakRepairOffer();
        await flushPromises();

        expect(other.renderStreakRepairOffer()).toBeNull();
        expect((owner.renderStreakRepairOffer() as any).props.title).toBe('Your 12-day Read streak broke');
    });

    it('leaves the habit out of the title when the check-in did not name one', async () => {
        rememberStreakBroken(brokenCheckin(), 'user-1');
        await flushPromises();

        const instance = buildInstance('user-1');
        instance.loadStreakRepairOffer();
        await flushPromises();

        expect((instance.renderStreakRepairOffer() as any).props.title).toBe('Your 12-day streak broke');
    });

    it('offers the repair when a check-in queued offline turns out to have reset the streak', async () => {
        await AsyncStorage.setItem(CHECKIN_QUEUE_KEY, JSON.stringify([{
            habitGoalId: 'goal-1', scheduledDate: '2026-12-10', status: 'completed', userId: 'user-1', queuedAt: Date.now(),
        }]));
        const instance = buildInstance('user-1', jest.fn(() => Promise.resolve(brokenCheckin())));

        instance.syncQueuedCheckins();
        await flushPromises();

        expect(instance.state.pendingStreakRepair?.streakId).toBe('streak-1');
    });

    describe('returning to the app', () => {
        const buildOnScreen = ({ isFocused = true, createCheckin = jest.fn() as any } = {}) => {
            const instance = buildInstance('user-1', createCheckin);
            (instance as any).props.navigation.isFocused = () => isFocused;
            return instance;
        };

        it('refreshes and shows the offer a tray check-in stored while the app was in the background', async () => {
            const instance = buildOnScreen();

            instance.handleAppStateChange('background');
            rememberStreakBroken(brokenCheckin(), 'user-1');
            await flushPromises();
            instance.handleAppStateChange('active');
            await flushPromises();

            expect(instance.handleRefresh).toHaveBeenCalledTimes(1);
            expect(instance.state.pendingStreakRepair?.streakId).toBe('streak-1');
        });

        it('replays a check-in that is still queued, which the refresh alone would show as undone', async () => {
            await AsyncStorage.setItem(CHECKIN_QUEUE_KEY, JSON.stringify([{
                habitGoalId: 'goal-1', scheduledDate: '2026-12-10', status: 'completed', userId: 'user-1', queuedAt: Date.now(),
            }]));
            const createCheckin = jest.fn(() => Promise.resolve({ id: 'checkin-1' }));
            const instance = buildOnScreen({ createCheckin });

            instance.handleAppStateChange('background');
            instance.handleAppStateChange('active');
            await flushPromises();

            expect(createCheckin).toHaveBeenCalledTimes(1);
        });

        it('does nothing for a system dialog, or while another screen is on top', () => {
            const dialog = buildOnScreen();
            dialog.handleAppStateChange('inactive');
            dialog.handleAppStateChange('active');
            expect(dialog.handleRefresh).not.toHaveBeenCalled();

            const covered = buildOnScreen({ isFocused: false });
            covered.handleAppStateChange('background');
            covered.handleAppStateChange('active');
            expect(covered.handleRefresh).not.toHaveBeenCalled();
        });

        it('listens while mounted and stops on unmount', () => {
            const remove = jest.fn();
            const addEventListener = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove } as any);
            const instance = buildOnScreen();
            (instance as any).props.navigation.setOptions = jest.fn();

            instance.componentDidMount();
            expect(addEventListener).toHaveBeenCalledWith('change', instance.handleAppStateChange);

            instance.componentWillUnmount();
            expect(remove).toHaveBeenCalledTimes(1);
            addEventListener.mockRestore();
        });
    });
});
