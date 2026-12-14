import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';

/**
 * Undo on a Done row (#3458): optimistic like the check-in, rolled back when the server refuses,
 * and the refusal past the undo window says so rather than blaming the connection.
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

const mockDelete = jest.fn() as jest.Mock<any>;
jest.mock('therr-react/services', () => {
    const actual: any = jest.requireActual('therr-react/services');
    return {
        __esModule: true,
        ...actual,
        HabitCheckinsService: { ...actual.HabitCheckinsService, delete: (...args: any[]) => mockDelete(...args) },
    };
});

// Imported after the mocks above deliberately — the screen pulls in a chain of
// native modules at import time.
import Toast from 'react-native-toast-message';
import { HabitsDashboard } from '../../main/routes/Habits/Dashboard';

const flushPromises = async () => {
    for (let i = 0; i < 5; i += 1) {
        await new Promise<void>((resolve) => { setImmediate(resolve); });
    }
};

const checkin: any = {
    id: 'checkin-1', habitGoalId: 'goal-1', status: 'completed', scheduledDate: '2026-12-13', completedAt: new Date().toISOString(),
};
const otherCheckin: any = { ...checkin, id: 'checkin-2', habitGoalId: 'goal-2' };
const habitGoal: any = { id: 'goal-1', name: 'Read' };

const buildInstance = () => {
    const props: any = {
        user: { settings: { locale: 'en-us' }, details: { id: 'user-1' } },
        habits: {
            habitGoals: [], todayCheckins: [checkin, otherCheckin], streaks: [], pacts: [], activePacts: [], pendingInvites: [],
        },
        navigation: { navigate: jest.fn(), addListener: jest.fn() },
        route: { params: {} },
        replaceTodayCheckins: jest.fn(),
        markCheckinOptimistic: jest.fn(),
        getActiveStreaks: jest.fn(() => Promise.resolve()),
        getUserHabits: jest.fn(() => Promise.resolve()),
        getDailyStreak: jest.fn(() => Promise.resolve()),
        getUserPacts: jest.fn(() => Promise.resolve()),
    };
    const instance: any = new HabitsDashboard(props);
    instance.setState = jest.fn((partial: any) => {
        const next = typeof partial === 'function' ? partial(instance.state) : partial;
        instance.state = { ...instance.state, ...next };
    });
    instance.fetchWeeklyRank = jest.fn();
    return { instance, props };
};

describe('habits dashboard — undo a check-in', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('removes the check-in at once, deletes it, and refreshes what it moved', async () => {
        mockDelete.mockResolvedValue({ data: { deleted: true } });
        const { instance, props } = buildInstance();

        instance.handleUndoCheckin(habitGoal, checkin);

        expect(props.replaceTodayCheckins).toHaveBeenCalledWith([otherCheckin]);
        expect(instance.state.undoingCheckinIds.has('checkin-1')).toBe(true);
        await flushPromises();

        expect(mockDelete).toHaveBeenCalledWith('checkin-1');
        expect(props.markCheckinOptimistic).not.toHaveBeenCalled();
        expect(props.getActiveStreaks).toHaveBeenCalled();
        expect(props.getUserHabits).toHaveBeenCalled();
        expect(props.getDailyStreak).toHaveBeenCalled();
        expect(instance.fetchWeeklyRank).toHaveBeenCalled();
        expect(instance.state.undoingCheckinIds.has('checkin-1')).toBe(false);
    });

    it('ignores a second tap while the first undo is in flight', () => {
        mockDelete.mockReturnValue(new Promise(() => undefined));
        const { instance } = buildInstance();

        instance.handleUndoCheckin(habitGoal, checkin);
        instance.handleUndoCheckin(habitGoal, checkin);

        expect(mockDelete).toHaveBeenCalledTimes(1);
    });

    it('puts the check-in back and says the window closed when the server refuses it', async () => {
        mockDelete.mockRejectedValue({ response: { status: 409, data: { reason: 'undoWindowClosed' } } });
        const { instance, props } = buildInstance();

        instance.handleUndoCheckin(habitGoal, checkin);
        await flushPromises();

        expect(props.markCheckinOptimistic).toHaveBeenCalledWith(checkin);
        expect(props.getActiveStreaks).not.toHaveBeenCalled();
        const shown = (Toast.show as jest.Mock).mock.calls.map((call: any) => call[0]);
        expect(JSON.stringify(shown)).toContain('first 5 minutes');
        expect(instance.state.undoingCheckinIds.has('checkin-1')).toBe(false);
    });

    it('puts the check-in back on a network failure, without claiming the window closed', async () => {
        mockDelete.mockRejectedValue(new Error('Network Error'));
        const { instance, props } = buildInstance();

        instance.handleUndoCheckin(habitGoal, checkin);
        await flushPromises();

        expect(props.markCheckinOptimistic).toHaveBeenCalledWith(checkin);
        const shown = JSON.stringify((Toast.show as jest.Mock).mock.calls);
        expect(shown).toContain('Check your connection');
        expect(shown).not.toContain('first 5 minutes');
    });
});
