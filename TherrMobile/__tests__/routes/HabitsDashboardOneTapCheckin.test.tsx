import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';
import Toast from 'react-native-toast-message';

/**
 * One-tap check-in regression tests.
 *
 * The check-in button used to open a proof sheet and wait for a second confirm tap before
 * anything was written. Nothing in that sheet was ever required, so it was pure friction on the
 * single action the product depends on, and Duolingo's published result for removing exactly
 * this kind of barrier was +3.3% D14 retention and +10.5% daily learners holding a streak.
 *
 * The button commits on the first tap and the note/photo path is offered afterwards from the
 * success toast — as a full screen now, not a sheet. These tests lock in that the first tap
 * writes, that the toast routes to that screen, and that the check-in carries the timezone the
 * app-level daily streak needs to count the user's own day.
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
import celebrationQueue from '../../main/utilities/celebrationQueue';
import { toLocalDateKey } from '../../main/utilities/localDateKey';

// The toast types registered in App.tsx's `toastConfig`. A `Toast.show` with a
// type outside this set renders nothing at all.
const REGISTERED_TOAST_TYPES = [
    'info', 'success', 'successBig', 'warn', 'warnBig', 'notifyPublic', 'error', 'errorBig',
];

const HABIT: any = { id: 'goal-1', name: 'Morning run' };

const flushPromises = () => new Promise<void>((resolve) => { setImmediate(resolve); });

const buildInstance = ({ shouldReject = false } = {}) => {
    const createCheckin = jest.fn(() => (shouldReject
        ? Promise.reject(new Error('network'))
        : Promise.resolve({ id: 'checkin-1' }))) as any;
    const getActiveStreaks = jest.fn(() => Promise.resolve([])) as any;

    const props: any = {
        user: { settings: {}, details: { id: 'me' } },
        habits: {
            habitGoals: [HABIT], todayCheckins: [], streaks: [], pacts: [], activePacts: [], pendingInvites: [],
        },
        navigation: { navigate: jest.fn(), addListener: jest.fn() },
        route: { params: {} },
        createCheckin,
        getActiveStreaks,
        getUserGoals: jest.fn(),
        getTodayCheckins: jest.fn(),
        getActivePacts: jest.fn(),
        getUserPacts: jest.fn(),
        getPendingInvites: jest.fn(),
        getUserHabitEligibility: jest.fn(),
        acceptPact: jest.fn(),
        declinePact: jest.fn(),
        nudgePact: jest.fn(),
    };

    const instance = new HabitsDashboard(props);
    const setState = jest.fn((partial: any) => {
        const next = typeof partial === 'function' ? partial(instance.state) : partial;
        instance.state = { ...instance.state, ...next };
    }) as any;
    instance.setState = setState;
    instance.handleRefresh = jest.fn() as any;

    return { instance, createCheckin, getActiveStreaks };
};

describe('habits dashboard one-tap check-in', () => {
    beforeEach(() => {
        (Toast.show as any).mockClear();
        (Toast.hide as any).mockClear();
        celebrationQueue.reset();
    });

    it('writes the check-in on the first tap instead of opening the proof sheet', async () => {
        const { instance, createCheckin } = buildInstance();

        instance.handleCheckin(HABIT);
        await flushPromises();

        expect(createCheckin).toHaveBeenCalledTimes(1);
        const body: any = createCheckin.mock.calls[0][0];
        expect(body.habitGoalId).toBe('goal-1');
        expect(body.status).toBe('completed');
        // The whole point: nothing was collected before writing.
        expect(body.notes).toBeUndefined();
        expect(body.proofMedias).toBeUndefined();

        // Nothing may have navigated away before the write.
        expect(instance.props.navigation.navigate).not.toHaveBeenCalled();
    });

    // The pact carries who is done today. Left stale, its card said "Not yet today" beside a full
    // ring, and the check-in that completed the set never played "you both checked in" (#3423).
    it('re-reads the pacts after a check-in on a habit with an active pact, and only then', async () => {
        const { instance } = buildInstance();
        const getUserPacts = jest.fn(() => Promise.resolve()) as any;
        const withPact = (status: string) => {
            instance.props = {
                ...instance.props,
                getUserPacts,
                habits: { ...instance.props.habits, pacts: [{ id: 'pact-1', habitGoalId: 'goal-1', status }] },
            } as any;
        };

        withPact('expired');
        instance.handleCheckin(HABIT);
        await flushPromises();
        expect(getUserPacts).not.toHaveBeenCalled();

        withPact('active');
        instance.handleCheckin(HABIT);
        await flushPromises();
        expect(getUserPacts).toHaveBeenCalledTimes(1);
    });

    it('sends the device timezone so the daily streak counts the user\'s own day', async () => {
        const { instance, createCheckin } = buildInstance();

        instance.handleCheckin(HABIT);
        await flushPromises();

        const body: any = createCheckin.mock.calls[0][0];
        // Still sent now that the client names the day itself: it is what the service resolves
        // the day from when a client sends none, and what it clamps a stale client against.
        expect(body.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    });

    /**
     * The read half of the same day. The write sends the device zone; the dashboard's "checked
     * in today" read went without one, so for an account with no saved `settingsTimezone` the
     * service answered in its fallback zone and the check-in just written could fall outside
     * the day the list was asking about. Built without the harness's `handleRefresh` stub
     * because the stub is the thing under test.
     */
    it('reads today\'s check-ins in the device zone, the same zone the write stamps', async () => {
        const getTodayCheckins = jest.fn(() => Promise.resolve()) as any;
        const getUserHabits = jest.fn(() => Promise.resolve()) as any;
        const props: any = {
            user: { settings: {}, details: { id: 'me' } },
            habits: {
                habitGoals: [HABIT], todayCheckins: [], streaks: [], pacts: [], activePacts: [], pendingInvites: [],
            },
            navigation: { navigate: jest.fn(), addListener: jest.fn() },
            route: { params: {} },
            createCheckin: jest.fn(),
            getActiveStreaks: jest.fn(() => Promise.resolve([])),
            getUserGoals: jest.fn(() => Promise.resolve()),
            getTodayCheckins,
            getActivePacts: jest.fn(() => Promise.resolve()),
            getUserPacts: jest.fn(() => Promise.resolve()),
            getPendingInvites: jest.fn(() => Promise.resolve()),
            getUserHabitEligibility: jest.fn(() => Promise.resolve()),
            getUserHabits,
        };
        const instance = new HabitsDashboard(props);
        instance.setState = jest.fn() as any;

        instance.handleRefresh();
        await flushPromises();

        expect(getTodayCheckins).toHaveBeenCalledWith(undefined, Intl.DateTimeFormat().resolvedOptions().timeZone);
        // Rest days come from this list and set the ring's total, so it has to mean the same day.
        expect(getUserHabits).toHaveBeenCalledWith(undefined, Intl.DateTimeFormat().resolvedOptions().timeZone);
    });

    /**
     * The reported bug, from the client side. The write used `toISOString()` — the UTC day,
     * which is already *tomorrow* for the whole evening west of UTC — while the calendar grid
     * keys its cells with `toLocalDateKey`. A 19:00 check-in in Chicago was therefore written
     * under the 16th and drawn on the 16th's cell, with the user looking at the 15th.
     *
     * Asserting against `toLocalDateKey` rather than a literal is the point: it is the same
     * function `HabitCalendar` renders from, so this fails the moment the two diverge again.
     */
    it('keys the write to the user\'s own calendar day, the one the grid renders', async () => {
        const { instance, createCheckin } = buildInstance();

        instance.handleCheckin(HABIT);
        await flushPromises();

        const body: any = createCheckin.mock.calls[0][0];
        expect(body.scheduledDate).toBe(toLocalDateKey(new Date()));
        // Both dates the service stores resolve to the same local day.
        expect(body.localDate).toBe(body.scheduledDate);
    });

    it('confirms with an actionable toast that opens the check-in detail screen', async () => {
        const { instance } = buildInstance();

        instance.handleCheckin(HABIT);
        await flushPromises();

        const call: any = (Toast.show as any).mock.calls[0][0];
        expect(REGISTERED_TOAST_TYPES).toContain(call.type);
        expect(call.text1).toContain('Morning run');
        // Nothing about the toast styling signals it is tappable, so the copy has to say so —
        // it is the only route to the note/photo screen.
        expect(call.text2).toMatch(/tap/i);
        expect(typeof call.onPress).toBe('function');

        call.onPress();

        expect(Toast.hide).toHaveBeenCalled();
        expect(instance.props.navigation.navigate).toHaveBeenCalledWith('CheckinDetail', {
            habitGoalId: 'goal-1',
            habitName: 'Morning run',
            source: 'dashboard',
        });
    });

    it('holds the celebration queue while the toast is up and releases it when the toast goes', async () => {
        const { instance } = buildInstance();

        instance.handleCheckin(HABIT);
        await flushPromises();

        // The celebration must not pre-empt the offer to add a note.
        expect(celebrationQueue.isBlocked).toBe(true);

        const call: any = (Toast.show as any).mock.calls[0][0];
        call.onHide();

        expect(celebrationQueue.isBlocked).toBe(false);
    });

    it('refreshes streaks so the tap visibly moves the number it was made for', async () => {
        const { instance, getActiveStreaks } = buildInstance();

        instance.handleCheckin(HABIT);
        await flushPromises();

        expect(getActiveStreaks).toHaveBeenCalled();
    });

    it('keeps a check-in made with no network done, and queues it instead of failing (#3282)', async () => {
        const { instance } = buildInstance({ shouldReject: true });

        instance.handleCheckin(HABIT);
        await flushPromises();

        const calls = (Toast.show as any).mock.calls;
        // The success toast on the tap, then the "saved on this phone" note — never an error.
        expect(calls.map((call: any) => call[0].type).some((type: string) => /^error/.test(type))).toBe(false);
        expect(calls[calls.length - 1][0].type).toBe('info');
        expect(calls[calls.length - 1][0].text2).toContain('Saved on this phone');
    });

    describe('the header companion reacts to the tap (#3425)', () => {
        const OTHER: any = { id: 'goal-2', name: 'Read' };
        const build = (habits: any, createCheckin: any = jest.fn(() => Promise.resolve({ id: 'c' }))) => {
            const { instance } = buildInstance();
            (instance as any).props = {
                ...instance.props,
                createCheckin,
                habits: { ...instance.props.habits, ...habits },
            };
            return instance;
        };
        const signals = ({ state }: any) => [state.companionHopSignal, state.companionDanceSignal];

        it('hops for a check-in that leaves others to do, on the tap itself', () => {
            const instance = build({ habitGoals: [HABIT, OTHER] });

            instance.handleCheckin(HABIT);

            // No awaiting: it must not wait for the server.
            expect(signals(instance)).toEqual([1, 0]);
        });

        it('dances for the check-in that finishes the day', () => {
            const instance = build({
                habitGoals: [HABIT, OTHER],
                todayCheckins: [{ id: 'c-2', habitGoalId: 'goal-2', status: 'completed' }],
            });

            instance.handleCheckin(HABIT);

            expect(signals(instance)).toEqual([0, 1]);
        });

        it('dances although another habit is paused', () => {
            const instance = build({
                habitGoals: [HABIT, OTHER],
                userHabits: [{ habitGoalId: 'goal-2', status: 'active', pause: { id: 'p', pausedOn: '2026-12-01' } }],
            });

            instance.handleCheckin(HABIT);

            expect(signals(instance)).toEqual([0, 1]);
        });

        it('does nothing for a habit that was already done', () => {
            const instance = build({
                habitGoals: [HABIT],
                todayCheckins: [{ id: 'c-1', habitGoalId: 'goal-1', status: 'completed' }],
            });

            instance.handleCheckin(HABIT);

            expect(signals(instance)).toEqual([0, 0]);
        });
    });
});
