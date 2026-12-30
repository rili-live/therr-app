import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Provider } from 'react-redux';
import {
    it, describe, beforeEach, afterEach, expect, jest,
} from '@jest/globals';

/**
 * A screen that has not loaded must not say it is empty, or that its subject does not exist
 * (#3945, #3946, #3948). Each screen is mounted for real, with the request it draws from held open
 * while the other requests answer.
 */

jest.mock('therr-react/redux/actions', () => ({ HabitActions: {}, MapActions: {} }));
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
jest.mock('react-native-vector-icons/FontAwesome5', () => ({ __esModule: true, default: () => null }));
jest.mock('react-native-vector-icons/MaterialIcons', () => 'MaterialIcon');
jest.mock('react-native-toast-message', () => ({ __esModule: true, default: { show: jest.fn() } }));
jest.mock('../../main/redux/actions/UsersActions', () => ({ __esModule: true, default: {} }));
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => 'MainButtonMenu');
jest.mock('../../main/components/BaseStatusBar', () => 'BaseStatusBar');
jest.mock('../../main/components/TherrIcon', () => 'TherrIcon');
jest.mock('../../main/components/Loaders/ChameleonLoader', () => 'ChameleonLoader');
// The gate in front of the dashboard, and the calendar and charts below a habit, have tests of their own
jest.mock('../../main/components/Habits/PactOnboardingGuard', () => ({ __esModule: true, default: ({ children }: any) => children }));
jest.mock('../../main/components/Habits/HabitCalendar', () => 'HabitCalendar');
jest.mock('../../main/components/Habits/CheckinDayDetailSheet', () => 'CheckinDayDetailSheet');
jest.mock('../../main/components/Habits/HabitNotificationSettings', () => 'HabitNotificationSettings');
jest.mock('../../main/components/Modals/BaseModal', () => 'BaseModal');
jest.mock('../../main/components/Modals/ConfirmModal', () => 'ConfirmModal');
jest.mock('../../main/routes/Journal/JournalEntryRow', () => 'JournalEntryRow');
jest.mock('../../main/routes/Journal/JournalComposer', () => 'JournalComposer');
jest.mock('../../main/routes/Journal/JournalCreateMenu', () => 'JournalCreateMenu');
jest.mock('../../main/utilities/analyticsEvents', () => ({
    logAppEvent: jest.fn(), setAnalyticsUserProperties: jest.fn(), buildAnalyticsUserProperties: jest.fn(() => ({})),
}));
jest.mock('../../main/utilities/openPactsSupport', () => ({ checkOpenPactsSupported: () => Promise.resolve(true) }));
jest.mock('../../main/components/Habits/OpenPactsEntryCard', () => 'OpenPactsEntryCard');
jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true,
    default: { requestIfAppropriate: jest.fn(() => Promise.resolve()) },
}));
jest.mock('../../main/utilities/toasts', () => ({
    DURATION: {}, showToast: { success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));
jest.mock('../../main/utilities/getConfig', () => ({
    __esModule: true,
    default: () => ({ featureFlags: { ENABLE_PACTS: true } }),
}));

import { HabitsChallengesService } from 'therr-react/services';
import { HabitsDashboard } from '../../main/routes/Habits/Dashboard';
import { HabitDetail } from '../../main/routes/Habits/HabitDetail';
import { Journal } from '../../main/routes/Journal';
import { showToast } from '../../main/utilities/toasts';

const goal = { id: 'goal-1', name: 'Read', emoji: '📚' };
const pact = {
    id: 'pact-1', creatorUserId: 'ana', habitGoalId: 'goal-1', status: 'pending', members: [], createdAt: '2026-12-01T00:00:00.000Z',
};
const note = {
    id: 'note-1', type: 'note', body: 'Hello', entryDate: '2026-12-01', createdAt: '2026-12-01T00:00:00.000Z',
};

/** A request that answers when told to */
const deferred = () => {
    let resolve: any;
    let reject: any;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { request: jest.fn(() => promise), resolve, reject };
};

const loaders = [
    'getActivePacts', 'getActiveStreaks', 'getCheckinsByRange', 'getJournalFeed', 'getPendingInvites', 'getStreakByHabit',
    'getTodayCheckins', 'getUserGoals', 'getUserHabitEligibility', 'getUserHabits', 'getUserPacts', 'getDailyStreak',
];
const emptyHabits = {
    habitGoals: [], pacts: [], activePacts: [], pendingInvites: [], todayCheckins: [], activeStreaks: [], userHabits: [], templates: [],
};

let tree: any;
let navigation: any;

/** Mounts a screen, and returns a way to change its `habits` as an answer reaching the store would. */
const mount = async (Screen: any, overrides: any = {}, params: any = {}) => {
    const props: any = {
        ...Object.fromEntries(loaders.map((name) => [name, jest.fn(() => Promise.resolve([]))])),
        navigation,
        route: { params },
        content: { media: {} },
        user: {
            details: { id: 'me', createdAt: '2026-01-01' }, settings: { locale: 'en-us', mobileThemeName: 'light' }, achievements: {},
        },
        ...overrides,
        habits: { ...emptyHabits, ...overrides.habits },
    };
    // For the connected children only. The screens themselves take plain props.
    const state = { user: props.user, habits: props.habits };
    const store: any = { getState: () => state, subscribe: () => () => undefined, dispatch: jest.fn(() => Promise.resolve()) };
    const draw = (habits: any) => <Provider store={store}><Screen {...props} habits={habits} /></Provider>;
    await act(async () => { tree = renderer.create(draw(props.habits)); });

    return async (habits: any) => {
        props.habits = { ...props.habits, ...habits };
        await act(async () => { tree.update(draw(props.habits)); });
    };
};

const settle = async (answer: () => void) => { await act(async () => { answer(); }); };
const texts = (): string[] => tree.root.findAll((node: any) => node.type === 'Text')
    .map((node: any) => [node.props.children].flat().join(''));
const isLoading = () => tree.root.findAllByType('ChameleonLoader').length > 0;
const pressRetry = () => settle(() => {
    tree.root.find((node: any) => node.props.testID === 'habits-load-failed' && node.type === 'View')
        .find((node: any) => node.props.accessibilityRole === 'button' && typeof node.props.onPress === 'function')
        .props.onPress();
});

beforeEach(() => {
    jest.clearAllMocks();
    navigation = {
        setOptions: jest.fn(), navigate: jest.fn(), goBack: jest.fn(), setParams: jest.fn(), addListener: jest.fn(() => jest.fn()),
    };
});

afterEach(async () => {
    await act(async () => { tree.unmount(); });
});

describe('Journal', () => {
    const EMPTY = 'Nothing here yet';
    const FAILED = 'We could not load your journal.';

    it('shows the loader until the entries answer, whatever else has answered', async () => {
        const feed = deferred();
        // `isLoading: false` is what the habit list answering first leaves behind
        await mount(Journal, { getJournalFeed: feed.request, habits: { isLoading: false } });
        expect(isLoading()).toBe(true);
        expect(texts()).not.toContain(EMPTY);

        await settle(() => feed.resolve({ items: [] }));
        expect(isLoading()).toBe(false);
        expect(texts()).toContain(EMPTY);
    });

    it('says a failed first load failed, and tries again', async () => {
        const getJournalFeed = jest.fn<any>().mockRejectedValueOnce(new Error('down')).mockResolvedValue({ items: [] });
        await mount(Journal, { getJournalFeed });
        expect(texts()).toContain(FAILED);
        expect(texts()).not.toContain(EMPTY);
        expect(showToast.error).not.toHaveBeenCalled();

        await pressRetry();
        expect(getJournalFeed).toHaveBeenCalledTimes(2);
        expect(texts()).toContain(EMPTY);
    });

    it('does not take an offline answer for an empty journal', async () => {
        await mount(Journal, { getJournalFeed: jest.fn(() => Promise.resolve(undefined)) });
        expect(texts()).toContain(FAILED);
    });

    it('keeps stored entries on screen during a refresh, and when it fails', async () => {
        const feed = deferred();
        await mount(Journal, { getJournalFeed: feed.request, habits: { journalFeed: [note] } });
        expect(tree.root.findAllByType('JournalEntryRow')).toHaveLength(1);
        expect(isLoading()).toBe(false);

        await settle(() => feed.reject(new Error('down')));
        expect(tree.root.findAllByType('JournalEntryRow')).toHaveLength(1);
        expect(showToast.error).toHaveBeenCalledTimes(1);
    });
});

describe('Habit detail', () => {
    const NOT_FOUND = 'Habit not found';
    const params = { habitGoalId: 'goal-1' };

    it('requests a habit that is not stored, then shows it', async () => {
        const goals = deferred();
        const setHabits = await mount(HabitDetail, { getUserGoals: goals.request }, params);
        expect(goals.request).toHaveBeenCalledTimes(1);
        expect(isLoading()).toBe(true);
        expect(texts()).not.toContain(NOT_FOUND);
        expect(tree.root.findAllByType('MainButtonMenu')).toHaveLength(1);

        await setHabits({ habitGoals: [goal] });
        await settle(() => goals.resolve([goal]));
        expect(isLoading()).toBe(false);
        expect(texts()).toContain('Read');
        expect(navigation.setOptions).toHaveBeenLastCalledWith({ title: 'Read' });
    });

    it('says "not found" only once the goals answered without it', async () => {
        const goals = deferred();
        await mount(HabitDetail, { getUserGoals: goals.request }, params);
        expect(texts()).not.toContain(NOT_FOUND);

        await settle(() => goals.resolve([]));
        expect(isLoading()).toBe(false);
        expect(texts()).toContain(NOT_FOUND);
        expect(tree.root.findAllByType('MainButtonMenu')).toHaveLength(1);
    });

    it('does not call a habit missing when the request failed or the phone is offline', async () => {
        const getUserGoals = jest.fn<any>()
            .mockRejectedValueOnce(new Error('down'))
            .mockResolvedValueOnce(undefined)
            .mockResolvedValue([]);
        const getUserPacts = jest.fn(() => Promise.resolve([]));
        await mount(HabitDetail, { getUserGoals, getUserPacts }, params);
        expect(texts()).toContain("We couldn't load this habit.");

        await pressRetry();
        // The pact link and the challenge row were asked for on mount too, and failed with it
        expect(getUserPacts).toHaveBeenCalledTimes(2);
        expect(HabitsChallengesService.getMine).toHaveBeenCalledTimes(2);
        expect(texts()).toContain("We couldn't load this habit.");
        expect(texts()).not.toContain(NOT_FOUND);

        await pressRetry();
        expect(texts()).toContain(NOT_FOUND);
    });

    it('shows a stored habit at once, without a request or a loader', async () => {
        const getUserGoals = jest.fn();
        const setHabits = await mount(HabitDetail, { getUserGoals, habits: { habitGoals: [goal] } }, params);
        expect(texts()).toContain('Read');
        expect(isLoading()).toBe(false);
        expect(getUserGoals).not.toHaveBeenCalled();

        // Gone from a later list: that is an answer, not a wait
        await setHabits({ habitGoals: [] });
        expect(isLoading()).toBe(false);
        expect(texts()).toContain(NOT_FOUND);
    });

    it('still opens the pause dialog from a push after a cold load', async () => {
        const goals = deferred();
        const setHabits = await mount(HabitDetail, { getUserGoals: goals.request }, { ...params, pauseOffer: 'open' });
        await setHabits({ userHabits: [{ id: 'uh-1', habitGoalId: 'goal-1', status: 'active', pause: null }] });
        await setHabits({ habitGoals: [goal] });
        await settle(() => goals.resolve([goal]));

        const instance = tree.root.findByType(HabitDetail).instance;
        expect(instance.state.isConfirmingPause).toBe(true);
        expect(texts()).toContain('Read');
    });
});

describe('Habits dashboard', () => {
    const NO_PACTS = 'No pacts yet';
    const pactsView = { initialTab: 'pacts' };

    it('loads the Pacts view on its own two requests', async () => {
        const pacts = deferred();
        const invites = deferred();
        await mount(HabitsDashboard, { getUserPacts: pacts.request, getPendingInvites: invites.request }, pactsView);
        expect(isLoading()).toBe(true);
        expect(texts()).toContain('Loading your pacts…');
        expect(texts()).not.toContain(NO_PACTS);

        await settle(() => pacts.resolve([]));
        expect(isLoading()).toBe(true);
        expect(tree.root.findAllByType('OpenPactsEntryCard')).toHaveLength(0);

        await settle(() => invites.resolve([]));
        expect(isLoading()).toBe(false);
        expect(texts()).toContain(NO_PACTS);
        expect(tree.root.findAllByType('OpenPactsEntryCard')).toHaveLength(1);
    });

    it('shows the pacts one request brought without waiting for the other', async () => {
        const invites = deferred();
        const setHabits = await mount(HabitsDashboard, { getPendingInvites: invites.request }, pactsView);
        await setHabits({ pacts: [pact] });
        expect(isLoading()).toBe(false);
    });

    it('says a failed pact request failed, and tries again', async () => {
        const pacts = deferred();
        const getUserPacts = jest.fn<any>()
            .mockImplementationOnce(pacts.request)
            .mockResolvedValueOnce(undefined) // offline
            .mockResolvedValue([]);
        await mount(HabitsDashboard, { getUserPacts }, pactsView);
        expect(isLoading()).toBe(true);

        await settle(() => pacts.reject(new Error('down')));
        expect(isLoading()).toBe(false);
        expect(texts()).toContain("We couldn't load your pacts.");
        expect(texts()).not.toContain(NO_PACTS);

        await pressRetry();
        expect(texts()).toContain("We couldn't load your pacts.");

        await pressRetry();
        expect(texts()).toContain(NO_PACTS);
    });

    it('stops loading the habit lists on the goals alone, and not before', async () => {
        const goals = deferred();
        const pacts = deferred();
        await mount(HabitsDashboard, {
            getUserGoals: goals.request,
            getUserPacts: pacts.request,
            // One of the other requests failing says nothing about the habits
            getActiveStreaks: jest.fn(() => Promise.reject(new Error('down'))),
        }, { initialTab: 'allHabits' });
        const instance = tree.root.findByType(HabitsDashboard).instance;
        expect(instance.state.hasFetched).toBe(false);

        await settle(() => goals.resolve([]));
        expect(instance.state.hasFetched).toBe(true);
        expect(instance.state.pactsLoad).toBe('loading');
    });
});
