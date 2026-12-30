import { Text } from 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import {
    it, describe, beforeEach, expect, jest,
} from '@jest/globals';

/**
 * Changing the month or week shows a loader where it was tapped, never another month's days or a
 * month that looks empty (#3947).
 */

jest.mock('therr-react/services', () => ({
    ...(jest.requireActual('therr-react/services') as any),
    HabitsChallengesService: { getMine: jest.fn(() => Promise.resolve({ data: { challenges: [] } })) },
}));
jest.mock('lottie-react-native', () => 'LottieView');
jest.mock('@react-native-firebase/analytics', () => ({
    __esModule: true,
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));
jest.mock('react-native-permissions', () => ({ __esModule: true, PERMISSIONS: { IOS: {}, ANDROID: {} }, RESULTS: {} }));
jest.mock('react-native-image-crop-picker', () => ({ __esModule: true, default: {} }));
jest.mock('react-native-blob-util', () => ({ fetch: jest.fn(), wrap: jest.fn() }));
jest.mock('@notifee/react-native', () => ({
    __esModule: true, default: {}, AndroidImportance: { DEFAULT: 3, HIGH: 4, LOW: 2 }, AndroidChannel: {},
}));
jest.mock('react-native-toast-message', () => ({ __esModule: true, default: { show: jest.fn(), hide: jest.fn() } }));
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => 'MainButtonMenu');
jest.mock('../../main/components/BaseStatusBar', () => 'BaseStatusBar');
jest.mock('../../main/components/Habits/CheckinDayDetailSheet', () => 'CheckinDayDetailSheet');
jest.mock('../../main/components/Modals/BaseModal', () => 'BaseModal');
jest.mock('../../main/components/Modals/ConfirmModal', () => 'ConfirmModal');
jest.mock('react-native-vector-icons/FontAwesome5', () => ({ __esModule: true, default: () => null }));
jest.mock('react-native-vector-icons/MaterialIcons', () => 'MaterialIcon');
jest.mock('../../main/utilities/analyticsEvents', () => ({ logAppEvent: jest.fn() }));
jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true,
    default: { requestIfAppropriate: jest.fn(() => Promise.resolve()) },
}));
jest.mock('../../main/utilities/toasts', () => ({ showToast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));
const mockState = {
    user: { details: { id: 'me' }, settings: { locale: 'en-us', mobileThemeName: 'light' } },
    habits: { userHabits: [] },
};
jest.mock('react-redux', () => ({
    ...(jest.requireActual('react-redux') as any),
    useSelector: (selector: any) => selector(mockState),
}));

import { Provider } from 'react-redux';
import { HabitActions } from 'therr-react/redux/actions';
import { DailyStreakService, WeeklyRecapService } from 'therr-react/services';
import { HabitCalendar, StreakWidget } from '../../main/components/Habits';
import DailyStreak from '../../main/routes/DailyStreak';
import ConnectedHabitDetail, { HabitDetail } from '../../main/routes/Habits/HabitDetail';
import { WeeklyRecap } from '../../main/routes/WeeklyRecap';
import { showToast } from '../../main/utilities/toasts';

const { user } = mockState as any;
const OFFLINE = { data: {}, isOfflineFallback: true };

const navigation = () => ({
    setOptions: jest.fn(), navigate: jest.fn(), goBack: jest.fn(), addListener: jest.fn(() => jest.fn()),
}) as any;

/** Requests that answer when told to, in any order */
const queue = () => {
    const pending: { args: any[]; resolve: (value: any) => void; reject: (error: any) => void }[] = [];
    const request: any = jest.fn((...args: any[]) => new Promise((resolve, reject) => {
        pending.push({ args, resolve, reject });
    }));
    return { request, pending };
};

const open = async (element: React.ReactElement) => {
    let component: renderer.ReactTestRenderer;
    await act(async () => { component = renderer.create(element); });
    return component!;
};
const loaders = (component: renderer.ReactTestRenderer) => component.root
    .findAll((node) => (node.type as any) === 'ActivityIndicator' && node.props.testID === 'section-loading').length;
const isPullIndicatorOn = (component: renderer.ReactTestRenderer) => component.root
    .findAll((node) => !!node.props.refreshControl)[0].props.refreshControl.props.refreshing;
const press = (component: renderer.ReactTestRenderer, label: string) => act(async () => {
    component.root.findAll((node) => node.props.accessibilityLabel === label && !!node.props.onPress)[0].props.onPress();
});
const textOf = (component: renderer.ReactTestRenderer) => component.root.findAllByType(Text)
    .map((node) => [].concat(node.props.children).join('')).join('|');

beforeEach(() => {
    (showToast.error as jest.Mock).mockClear();
});

describe('habit detail calendar', () => {
    const checkin = (scheduledDate: string) => ({
        id: scheduledDate, habitGoalId: 'goal-1', scheduledDate, status: 'completed',
    });
    const openDetail = async () => {
        const { request, pending } = queue();
        const props: any = {
            navigation: navigation(),
            route: { params: { habitGoalId: 'goal-1' } },
            user,
            content: { media: {} },
            habits: {
                habitGoals: [{ id: 'goal-1', name: 'Read' }], userHabits: [], activePacts: [], pacts: [], todayCheckins: [],
            },
            getCheckinsByRange: request,
            getStreakByHabit: jest.fn(() => Promise.resolve({ currentStreak: 4, longestStreak: 9 })),
            getUserHabits: jest.fn(() => Promise.resolve([])),
            getUserPacts: jest.fn(() => Promise.resolve([])),
            getUserGoals: jest.fn(() => Promise.resolve([])),
        };
        const component = await open(<HabitDetail {...props} />);
        const calendar = () => component.root.findByType(HabitCalendar as any).props;
        const goTo = (offset: number) => act(async () => {
            const { month, onMonthChange } = calendar();
            onMonthChange(new Date(month.getFullYear(), month.getMonth() + offset, 1));
        });
        return { component, pending, props, calendar, goTo };
    };

    it('ends on the last month tapped when two answer out of order', async () => {
        const { component, pending, calendar, goTo } = await openDetail();
        // The first load is not a month without check-ins either
        expect(loaders(component)).toBe(1);
        await act(async () => { pending[0].resolve([checkin('current')]); });
        expect(loaders(component)).toBe(0);

        await goTo(-1);
        await goTo(-1);
        const lastMonth = calendar().month;
        expect(loaders(component)).toBe(1);

        await act(async () => { pending[2].resolve([checkin('two-back')]); });
        await act(async () => { pending[1].resolve([checkin('one-back')]); });

        expect(calendar().month).toEqual(lastMonth);
        expect(calendar().checkins).toEqual([checkin('two-back')]);
        expect(loaders(component)).toBe(0);
        await act(async () => { component.unmount(); });
    });

    it('asks only for the check-ins, and leaves the pull indicator off', async () => {
        const { component, pending, props, goTo } = await openDetail();
        await act(async () => { pending[0].resolve([]); });

        await goTo(-1);

        expect(isPullIndicatorOn(component)).toBe(false);
        expect(pending).toHaveLength(2);
        expect(props.getStreakByHabit).toHaveBeenCalledTimes(1);
        expect(props.getUserHabits).toHaveBeenCalledTimes(1);
        await act(async () => { component.unmount(); });
    });

    it.each([
        ['offline', (request: any) => request.resolve(undefined)],
        ['refused', (request: any) => request.reject({ statusCode: 500 })],
    ])('goes back to the month it has, and says so, when %s', async (_name, fail) => {
        const { component, pending, calendar, goTo } = await openDetail();
        const firstMonth = calendar().month;
        await act(async () => { pending[0].resolve([checkin('current')]); });

        await goTo(-1);
        await act(async () => { fail(pending[1]); });

        expect(calendar().month).toEqual(firstMonth);
        expect(calendar().checkins).toEqual([checkin('current')]);
        expect(loaders(component)).toBe(0);
        expect(showToast.error).toHaveBeenCalledTimes(1);
        await act(async () => { component.unmount(); });
    });

    it.each([
        ['offline', (request: any) => request.resolve(undefined)],
        ['refused', (request: any) => request.reject({ statusCode: 500 })],
    ])('says a first load failed instead of showing a month without check-ins, when %s (#3951)', async (_name, fail) => {
        const { component, pending, props, calendar } = await openDetail();
        const days = () => component.root
            .findAll((node) => !!node.props.onPress && /view check-in details$/.test(node.props.accessibilityLabel)).length;
        const failed = () => component.root.findAll((node) => node.props.testID === 'habits-load-failed').length > 0;
        expect(days()).toBeGreaterThan(27);
        expect(failed()).toBe(false);

        await act(async () => { fail(pending[0]); });
        expect(failed()).toBe(true);
        expect(textOf(component)).toContain("We couldn't load this month.");
        expect(days()).toBe(0);
        // The calendar says it, so no second message on top
        expect(showToast.error).not.toHaveBeenCalled();

        await act(async () => { calendar().onRetry(); });
        expect(failed()).toBe(false);
        expect(loaders(component)).toBe(1);
        expect(isPullIndicatorOn(component)).toBe(false);
        // The streak was asked for at the same moment, so it is asked for again too
        expect(props.getStreakByHabit).toHaveBeenCalledTimes(2);

        await act(async () => { pending[1].resolve([checkin('current')]); });
        expect(failed()).toBe(false);
        expect(loaders(component)).toBe(0);
        expect(days()).toBeGreaterThan(27);
        await act(async () => { component.unmount(); });
    });

    it('still says so when another month is tapped and fails too', async () => {
        const { component, pending, calendar, goTo } = await openDetail();
        await act(async () => { pending[0].resolve(undefined); });
        await goTo(-1);
        const tapped = calendar().month;
        expect(calendar().hasFailed).toBe(false);

        await act(async () => { pending[1].resolve(undefined); });
        expect(calendar().hasFailed).toBe(true);
        expect(calendar().month).toEqual(tapped);
        await act(async () => { component.unmount(); });
    });

    it('shows the pull indicator for a pull, without dimming the month on screen', async () => {
        const { component, pending } = await openDetail();
        expect(isPullIndicatorOn(component)).toBe(false);
        await act(async () => { pending[0].resolve([]); });

        await act(async () => {
            component.root.findAll((node) => !!node.props.refreshControl)[0].props.refreshControl.props.onRefresh();
        });
        expect(isPullIndicatorOn(component)).toBe(true);
        expect(loaders(component)).toBe(0);

        await act(async () => { pending[1].resolve([]); });
        expect(isPullIndicatorOn(component)).toBe(false);
        await act(async () => { component.unmount(); });
    });
});

describe('habit detail, opened from a link to a second habit (#3951)', () => {
    it("shows the second habit's check-ins and streak, never the first one's", async () => {
        const day = { id: 'a-1', habitGoalId: 'goal-a', scheduledDate: '2026-12-01', status: 'completed' };
        const { request, pending } = queue();
        const resolved = () => jest.fn(() => Promise.resolve([])) as any;
        const spies = [
            jest.spyOn(HabitActions, 'getCheckinsByRange').mockImplementation(request),
            jest.spyOn(HabitActions, 'getStreakByHabit').mockImplementation(((id: string) => Promise.resolve({
                currentStreak: id === 'goal-a' ? 41 : 7, longestStreak: id === 'goal-a' ? 41 : 7,
            })) as any),
            jest.spyOn(HabitActions, 'getUserHabits').mockImplementation(resolved()),
            jest.spyOn(HabitActions, 'getUserPacts').mockImplementation(resolved()),
        ];
        const state = {
            user,
            content: { media: {} },
            habits: {
                habitGoals: [{ id: 'goal-a', name: 'Read' }, { id: 'goal-b', name: 'Run' }],
                userHabits: [],
                activePacts: [],
                pacts: [],
                todayCheckins: [],
            },
        };
        const store: any = { getState: () => state, subscribe: () => () => undefined, dispatch: (action: any) => action };
        const nav = navigation();
        const screen = (habitGoalId: string) => (
            <Provider store={store}><ConnectedHabitDetail navigation={nav} route={{ params: { habitGoalId } }} /></Provider>
        );
        const component = await open(screen('goal-a'));
        const calendar = () => component.root.findByType(HabitCalendar as any).props;
        await act(async () => { pending[0].resolve([day]); });
        expect(calendar().checkins).toEqual([day]);
        expect(textOf(component)).toContain('41');

        // A slow answer for the first habit is still on its way when the link is tapped
        await act(async () => { calendar().onMonthChange(new Date(2026, 10, 1)); });
        await act(async () => { component.update(screen('goal-b')); });
        await act(async () => { pending[1].resolve([day]); });

        expect(pending[2].args[2]).toBe('goal-b');
        expect(calendar().checkins).toEqual([]);
        expect(loaders(component)).toBe(1);
        expect(textOf(component)).not.toContain('41');

        const dayOfB = { ...day, id: 'b-1', habitGoalId: 'goal-b' };
        await act(async () => { pending[2].resolve([dayOfB]); });
        expect(calendar().checkins).toEqual([dayOfB]);
        expect(loaders(component)).toBe(0);
        expect(component.root.findByType(StreakWidget as any).props.streak.currentStreak).toBe(7);
        await act(async () => { component.unmount(); });
        spies.forEach((spy) => spy.mockRestore());
    });
});

describe('habit detail, offline', () => {
    const openOffline = async () => {
        const instance: any = new HabitDetail({
            user,
            habits: { habitGoals: [{ id: 'goal-1' }], userHabits: [] },
            navigation: navigation(),
            route: { params: { habitGoalId: 'goal-1' } },
            getCheckinsByRange: jest.fn(() => Promise.resolve(undefined)),
            getStreakByHabit: jest.fn(() => Promise.resolve(undefined)),
            getUserHabits: jest.fn(() => Promise.resolve(undefined)),
        } as any);
        instance.setState = (next: any) => { instance.state = { ...instance.state, ...next }; };
        return instance;
    };

    it('keeps the streak it has', async () => {
        const instance = await openOffline();
        instance.state.streak = { currentStreak: 4 };
        await instance.handleRefresh();
        expect(instance.state.streak).toEqual({ currentStreak: 4 });
    });

    it('does not put its message over another screen', async () => {
        const instance = await openOffline();
        instance.isUnmounted = true;
        instance.state.checkinsMonth = new Date(2026, 11, 1);
        await instance.loadCheckins(new Date(2026, 10, 1));
        expect(showToast.error).not.toHaveBeenCalled();
        expect(instance.state.isLoadingCheckins).toBe(false);
    });
});

describe('daily streak calendar', () => {
    const month = (name: string) => ({
        data: {
            month: name,
            today: '2026-12-30',
            hasPreviousMonth: true,
            currentStreak: 3,
            longestStreak: 5,
            freezesUsedThisMonth: 0,
            freezes: { remaining: 0, total: 0, habits: [] },
            days: [],
        },
    });

    it('loads a month on the calendar, and keeps the old one when it fails', async () => {
        const { request, pending } = queue();
        const spy = jest.spyOn(DailyStreakService, 'getCalendar').mockImplementation(request);
        const component = await open(<DailyStreak navigation={navigation()} />);
        await act(async () => { pending[0].resolve(month('2026-12')); });
        expect(loaders(component)).toBe(0);

        await press(component, 'Previous month');
        expect(pending[1].args[0]).toBe('2026-11');
        expect(loaders(component)).toBe(1);
        expect(isPullIndicatorOn(component)).toBe(false);

        await act(async () => { pending[1].resolve(OFFLINE); });
        expect(loaders(component)).toBe(0);
        expect(textOf(component)).toContain('December 2026');
        expect(textOf(component)).toContain("We couldn't load your streak");
        await act(async () => { component.unmount(); });
        spy.mockRestore();
    });
});

describe('daily streak, first load failed', () => {
    it('still says it failed while a retry runs, not that there is no streak', async () => {
        const { request, pending } = queue();
        const spy = jest.spyOn(DailyStreakService, 'getCalendar').mockImplementation(request);
        const component = await open(<DailyStreak navigation={navigation()} />);
        await act(async () => { pending[0].resolve(OFFLINE); });

        await act(async () => {
            component.root.findAll((node) => !!node.props.refreshControl)[0].props.refreshControl.props.onRefresh();
        });
        expect(textOf(component)).toContain("We couldn't load your streak");
        await act(async () => { component.unmount(); });
        spy.mockRestore();
    });
});

describe('weekly recap', () => {
    const totals = {
        checkinCount: 1, upheldDays: 1, frozenDays: 0, missedDays: 0,
    };
    const week = (weekStartDate: string) => ({
        data: {
            weekStartDate,
            weekEndDate: weekStartDate,
            isCurrentWeek: false,
            days: [],
            totals,
            previousTotals: totals,
            hasPreviousWeek: false,
            habits: [],
            topHabit: null,
            streakAtWeekEnd: 0,
            headline: 'steady',
        },
    });
    const openRecap = async () => {
        const { request, pending } = queue();
        const spy = jest.spyOn(WeeklyRecapService, 'getMine').mockImplementation(request);
        const component = await open(<WeeklyRecap user={user} navigation={navigation()} route={{}} />);
        await act(async () => { pending[0].resolve(week('2026-12-21')); });
        const { instance } = component.root.findByType(WeeklyRecap);
        return { component, pending, instance, spy };
    };

    it('loads a week on the recap, and a slow earlier answer does not replace it', async () => {
        const { component, pending, instance, spy } = await openRecap();

        await act(async () => { instance.goToWeek(-1); });
        await act(async () => { instance.goToWeek(1); });
        expect(loaders(component)).toBe(1);
        expect(isPullIndicatorOn(component)).toBe(false);

        await act(async () => { pending[2].resolve(week('2026-12-28')); });
        await act(async () => { pending[1].resolve(week('2026-12-14')); });
        expect(instance.state.recap.weekStartDate).toBe('2026-12-28');
        expect(loaders(component)).toBe(0);
        await act(async () => { component.unmount(); });
        spy.mockRestore();
    });

    it('shows no pull indicator when the screen is opened again after being frozen', async () => {
        const { component, instance, spy } = await openRecap();

        await act(async () => { instance.componentDidMount(); });
        expect(isPullIndicatorOn(component)).toBe(false);

        await act(async () => { instance.onRefresh(); });
        expect(isPullIndicatorOn(component)).toBe(true);
        await act(async () => { component.unmount(); });
        spy.mockRestore();
    });

    // The offline answer is an empty object, which used to be drawn as a recap and crashed.
    it('keeps the week on screen and says so when offline', async () => {
        const { component, pending, instance, spy } = await openRecap();

        await act(async () => { instance.goToWeek(-1); });
        await act(async () => { pending[1].resolve(OFFLINE); });

        expect(instance.state.recap.weekStartDate).toBe('2026-12-21');
        expect(loaders(component)).toBe(0);
        expect(textOf(component)).toContain("We couldn't load your recap");
        await act(async () => { component.unmount(); });
        spy.mockRestore();
    });
});
