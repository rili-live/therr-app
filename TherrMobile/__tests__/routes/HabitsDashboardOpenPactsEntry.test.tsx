import 'react-native';
import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';

/**
 * The dashboard's open-pacts entry card shows only once the server is known to support open
 * pacts. The support probe is not remembered when it goes unanswered (offline), so a dashboard
 * mounted offline has to ask again when it regains focus, or the card stays hidden for as long
 * as the screen stays mounted.
 */

const mockCheckOpenPactsSupported = jest.fn() as any;

jest.mock('../../main/utilities/openPactsSupport', () => ({
    checkOpenPactsSupported: (...args: any[]) => mockCheckOpenPactsSupported(...args),
}));

jest.mock('therr-react/services', () => ({
    UsersService: { getLeaderboard: jest.fn() },
}));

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

// The celebration queue presents through the root navigator; stand in for a ready one so a
// streak celebration earned by a check-in actually takes the screen in these tests.
const mockRootNavigate = jest.fn();
jest.mock('../../main/components/RootNavigation', () => ({
    __esModule: true,
    navigationRef: { isReady: () => true },
    RootNavigation: { navigate: (...args: any[]) => (mockRootNavigate as any)(...args) },
}));

// Imported after the mocks above deliberately — the screen pulls in a chain of
// native modules at import time.
import { HabitsDashboard } from '../../main/routes/Habits/Dashboard';

const flushPromises = () => new Promise<void>((resolve) => { setImmediate(resolve); });

const buildInstance = () => {
    const props: any = {
        user: { settings: { locale: 'en-us' }, details: { id: 'me' } },
        habits: {
            habitGoals: [], todayCheckins: [], streaks: [], pacts: [], activePacts: [], pendingInvites: [],
        },
        navigation: {
            navigate: jest.fn(), addListener: jest.fn(), setOptions: jest.fn(), isFocused: () => true,
        },
        route: { params: {} },
    };

    const instance = new HabitsDashboard(props);
    instance.setState = jest.fn((partial: any) => {
        instance.state = { ...instance.state, ...partial };
    }) as any;
    // The focus handler's other work is covered elsewhere and needs a full store.
    instance.handleRefresh = jest.fn() as any;
    instance.loadStreakRepairOffer = jest.fn() as any;

    return instance;
};

describe('habits dashboard open-pacts entry card', () => {
    beforeEach(() => {
        mockCheckOpenPactsSupported.mockReset();
    });

    it('asks again on focus when the first check could not settle support', async () => {
        mockCheckOpenPactsSupported.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        const instance = buildInstance();

        instance.loadOpenPactsSupport();
        await flushPromises();
        expect(instance.state.isOpenPactSupported).toBe(false);

        instance.handleFocus();
        await flushPromises();

        expect(mockCheckOpenPactsSupported).toHaveBeenCalledTimes(2);
        expect(instance.state.isOpenPactSupported).toBe(true);
    });

    it('does not ask again on focus once support is known', async () => {
        mockCheckOpenPactsSupported.mockResolvedValue(true);
        const instance = buildInstance();

        instance.loadOpenPactsSupport();
        await flushPromises();
        instance.handleFocus();
        await flushPromises();

        expect(mockCheckOpenPactsSupported).toHaveBeenCalledTimes(1);
        expect(instance.state.isOpenPactSupported).toBe(true);
    });
});
