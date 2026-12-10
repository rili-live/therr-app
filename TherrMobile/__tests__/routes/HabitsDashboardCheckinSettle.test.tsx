import {
    it, describe, expect, jest, beforeEach, afterEach,
} from '@jest/globals';

/**
 * A check-in sends its card to the bottom of the list, and the optimistic write does that on the
 * tap itself. The card used to leave at once, carrying the button away before its tick was drawn
 * and bringing the next card up in its place. The order now waits for the button.
 */

jest.mock('react-native-toast-message', () => ({
    __esModule: true,
    default: { show: jest.fn(), hide: jest.fn() },
}));

jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true,
    default: { request: jest.fn(() => Promise.resolve({ granted: true })) },
}));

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
import { CHECKIN_SETTLE_MS } from '../../main/components/Motion/motion';

const GOALS: any[] = ['a', 'b', 'c'].map((id) => ({ id, name: id }));

const buildInstance = () => {
    const props: any = {
        user: { settings: {}, details: { id: 'me' } },
        habits: {
            habitGoals: GOALS, todayCheckins: [], activeStreaks: [], pacts: [], activePacts: [], pendingInvites: [],
        },
        navigation: { navigate: jest.fn(), addListener: jest.fn() },
        route: { params: {} },
        // Never answers: the order must not depend on the server.
        createCheckin: jest.fn(() => new Promise(() => {})),
    };
    const instance: any = new HabitsDashboard(props);
    const setHabits = (habits: any) => { instance.props = { ...instance.props, habits: { ...instance.props.habits, ...habits } }; };
    instance.props.markCheckinOptimistic = jest.fn((checkin: any) => setHabits({
        todayCheckins: [checkin, ...instance.props.habits.todayCheckins],
    }));
    instance.setState = jest.fn((partial: any) => {
        const next = typeof partial === 'function' ? partial(instance.state) : partial;
        instance.state = { ...instance.state, ...next };
    });
    return { instance, setHabits };
};

const habitRows = (instance: any) => instance.getHabitsRows().filter((row: any) => row.kind === 'habit');
const order = (instance: any) => habitRows(instance).map((row: any) => row.entry.goal.id).join('');
const rowOf = (instance: any, id: string) => habitRows(instance).find((row: any) => row.entry.goal.id === id);

describe('the list after a dashboard check-in', () => {
    beforeEach(() => { jest.useFakeTimers(); });
    afterEach(() => { jest.useRealTimers(); });

    it('shows the card done where it was tapped, then moves it once the button has finished', () => {
        const { instance } = buildInstance();

        instance.handleCheckin(GOALS[0]);

        expect(order(instance)).toBe('abc');
        expect(rowOf(instance, 'a').risk).toBe('done');
        jest.advanceTimersByTime(CHECKIN_SETTLE_MS - 1);
        expect(order(instance)).toBe('abc');

        instance.setState.mockClear();
        jest.advanceTimersByTime(1);
        expect(instance.setState).toHaveBeenCalled();
        expect(order(instance)).toBe('bca');
    });

    it('waits for the last of several quick check-ins, so nothing moves under the finger', () => {
        const { instance } = buildInstance();

        instance.handleCheckin(GOALS[0]);
        jest.advanceTimersByTime(CHECKIN_SETTLE_MS - 100);
        instance.handleCheckin(GOALS[1]);
        jest.advanceTimersByTime(CHECKIN_SETTLE_MS - 100);
        expect(order(instance)).toBe('abc');

        jest.advanceTimersByTime(100);
        expect(order(instance)).toBe('cab');
    });

    it('keeps the card\'s height until it settles, by offering "add a note" only then', () => {
        const { instance } = buildInstance();

        instance.handleCheckin(GOALS[0]);
        expect(rowOf(instance, 'a').isSettling).toBe(true);
        expect(rowOf(instance, 'b').isSettling).toBe(false);

        jest.advanceTimersByTime(CHECKIN_SETTLE_MS);
        expect(rowOf(instance, 'a').isSettling).toBe(false);
    });

    it('does not hold a check-in that arrived some other way', () => {
        const { instance, setHabits } = buildInstance();

        setHabits({ todayCheckins: [{ id: 'c-1', habitGoalId: 'a', status: 'completed' }] });

        expect(order(instance)).toBe('bca');
    });

    it('leaves no timer behind when the screen closes', () => {
        const { instance } = buildInstance();

        instance.handleCheckin(GOALS[0]);
        instance.setState.mockClear();
        instance.componentWillUnmount();
        jest.advanceTimersByTime(CHECKIN_SETTLE_MS);

        expect(instance.setState).not.toHaveBeenCalled();
    });
});
