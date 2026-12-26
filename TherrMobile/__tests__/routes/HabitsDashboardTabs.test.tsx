import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';

/**
 * The habits dashboard's segmented control used to hold four segments — Habits,
 * Invites, Sent and All — mixing a habit list with three pact inboxes. It now
 * filters only the habit list (To do, Done, All), and pacts live in a view of
 * their own behind the header's Pacts button.
 *
 * What is pinned here, because breaking any of it is silent:
 *
 *   1. Every `initialTab` value already in the wild still resolves. Push
 *      routing, the tab bar badge and in-flight notifications send 'habits',
 *      'active', 'pending', 'outgoing' and 'all'. An unrecognised value must
 *      land on To do, not on a blank list, and the three pact values must land
 *      on the Pacts view, which lists all three.
 *   2. Opening onto the Pacts view bypasses `PactOnboardingGuard`. A user with a
 *      pact invite waiting has not "started" by the guard's tests, so a blanket
 *      gate answers the notification telling them they have an invite with the
 *      onboarding overlay — and swallows the invite entirely.
 *   3. The filter counts are the header ring's numbers, so the two never disagree.
 */

jest.mock('react-native-toast-message', () => ({
    __esModule: true,
    default: { show: jest.fn() },
}));

jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true,
    default: { requestIfAppropriate: jest.fn() },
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

// Reaches the socket, which reads config the stub below leaves out.
jest.mock('../../main/redux/actions/UsersActions', () => ({ __esModule: true, default: {} }));

// Pacts on, so the Pacts view and the invite banner are reachable.
jest.mock('../../main/utilities/getConfig', () => ({
    __esModule: true,
    default: () => ({ featureFlags: { ENABLE_PACTS: true } }),
}));

// Imported after the mocks above deliberately — the screen pulls in a chain of
// native modules at import time.
import {
    HABIT_FILTERS, HabitsDashboard, normalizeInitialTab, TAB_LABEL_KEYS,
} from '../../main/routes/Habits/Dashboard';
import translator from '../../main/utilities/translator';

const buildInstance = (initialTab?: string, habitsOverrides: any = {}) => {
    const props: any = {
        user: { settings: {}, isAuthenticated: true, details: { id: 'me' } },
        habits: {
            habitGoals: [],
            pacts: [],
            activePacts: [],
            pendingInvites: [],
            todayCheckins: [],
            activeStreaks: [],
            ...habitsOverrides,
        },
        navigation: { navigate: jest.fn(), addListener: jest.fn(), setOptions: jest.fn() },
        route: { params: initialTab ? { initialTab } : {} },
        getUserGoals: jest.fn(),
        getTodayCheckins: jest.fn(),
        getActiveStreaks: jest.fn(),
        getActivePacts: jest.fn(),
        getUserPacts: jest.fn(),
        getPendingInvites: jest.fn(),
        getUserHabitEligibility: jest.fn(),
        createCheckin: jest.fn(),
        acceptPact: jest.fn(),
        declinePact: jest.fn(),
        nudgePact: jest.fn(),
    };

    return new HabitsDashboard(props);
};

describe('normalizeInitialTab', () => {
    it('passes through the views that exist', () => {
        expect(normalizeInitialTab('todo')).toBe('todo');
        expect(normalizeInitialTab('done')).toBe('done');
        expect(normalizeInitialTab('allHabits')).toBe('allHabits');
        expect(normalizeInitialTab('pacts')).toBe('pacts');
    });

    it('sends the old habit segments to To do', () => {
        // 'habits' is what the tab bar and most push routing send; 'active' is the
        // even older pacts-list name an in-flight notification can still carry.
        expect(normalizeInitialTab('habits')).toBe('todo');
        expect(normalizeInitialTab('active')).toBe('todo');
    });

    it('sends every old pact segment to the Pacts view, which lists all three', () => {
        expect(normalizeInitialTab('pending')).toBe('pacts');
        expect(normalizeInitialTab('outgoing')).toBe('pacts');
        // 'all' meant every pact, finished ones included — the renew notification
        // relies on it — never "all habits".
        expect(normalizeInitialTab('all')).toBe('pacts');
    });

    it('falls back to To do for an absent or unrecognised value', () => {
        expect(normalizeInitialTab()).toBe('todo');
        expect(normalizeInitialTab('nonsense')).toBe('todo');
    });
});

describe('HabitsDashboard onboarding guard bypass', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('bypasses the guard when opened onto the Pacts view, by any of its names', () => {
        ['pending', 'outgoing', 'all', 'pacts'].forEach((tab) => {
            expect(buildInstance(tab).isOnboardingBypassed()).toBe(true);
        });
    });

    it('keeps the guard for the habit list and for a plain visit', () => {
        expect(buildInstance('habits').isOnboardingBypassed()).toBe(false);
        expect(buildInstance('todo').isOnboardingBypassed()).toBe(false);
        expect(buildInstance().isOnboardingBypassed()).toBe(false);
        expect(buildInstance('active').isOnboardingBypassed()).toBe(false);
    });

    it('opens on the view it was asked for', () => {
        expect(buildInstance('outgoing').state.activeTab).toBe('pacts');
        expect(buildInstance().state.activeTab).toBe('todo');
    });
});

/**
 * The invites segment once rendered `pages.pacts.status.pending` — the same
 * string as the pact status badge — so one screen used "Pending" with two
 * meanings. The filters are named for the habit list alone now; keep them
 * distinct from each other and from any pact status.
 */
describe('HabitsDashboard filter labels', () => {
    it('names the three habit filters, and nothing after a pact status', () => {
        expect(HABIT_FILTERS).toEqual(['todo', 'done', 'allHabits']);
        const labelKeys = HABIT_FILTERS.map((tab) => TAB_LABEL_KEYS[tab]);

        expect(labelKeys.every(Boolean)).toBe(true);
        expect(labelKeys).not.toContain('pages.pacts.status.pending');
        expect(new Set(labelKeys).size).toBe(labelKeys.length);
    });

    it('has every filter and Pacts string in all three locales', () => {
        const keys = [
            ...HABIT_FILTERS.map((tab) => TAB_LABEL_KEYS[tab]),
            'pages.habits.dashboardAllDone',
            'pages.habits.filterEmpty.todoTitle',
            'pages.habits.filterEmpty.doneTitle',
            'pages.habits.filterEmpty.nothingDueTitle',
            'pages.habits.pactsView.title',
            'pages.habits.pactsView.needsAnswer',
            'pages.habits.pactsView.waitingOnFriends',
            'pages.habits.pactsView.allPacts',
            'pages.habits.inviteBanner.title',
            'pages.habits.inviteBanner.join',
            'pages.habits.inviteBanner.notNow',
            'pages.habits.viewPactsLink',
            'pages.habits.viewPactsLinkWithInvites',
            'components.headerMenuRight.menuItems.pacts',
            'components.headerMenuRight.menuItems.pactsWithInvites',
            'pages.habits.todayLabel',
        ];
        ['en-us', 'es', 'fr-ca'].forEach((locale) => {
            keys.forEach((key) => {
                const value = translator(locale, key, { count: 2, name: 'Sam', habitName: 'Read', days: 30 });
                expect(value).not.toContain(key);
                expect(value).not.toMatch(/\{/);
            });
        });
    });
});

const DAY = { status: 'completed' };
const habitsFixture = {
    habitGoals: [
        { id: 'done-today', name: 'Meditate' },
        { id: 'open-1', name: 'Read' },
        { id: 'open-2', name: 'Walk' },
        // Its weekly target is already met, with no check-in today: neither to do nor done today.
        { id: 'met-early', name: 'Swim' },
    ],
    userHabits: [
        { habitGoalId: 'met-early', status: 'active', weekProgress: { urgency: 'met', target: 3, completed: 3 } },
    ],
    todayCheckins: [{ habitGoalId: 'done-today', ...DAY }],
};

const habitIds = (rows: any[]) => rows.filter((row) => row.kind === 'habit').map((row) => row.entry.goal.id);

describe('HabitsDashboard TODAY row (#3457)', () => {
    it('formats today in the app locale, not the device default', () => {
        const instance: any = buildInstance();
        instance.props.user.settings.locale = 'es';
        const expected = new Date().toLocaleDateString('es', { weekday: 'short', month: 'short', day: 'numeric' });

        expect(instance.formatTodayDate()).toBe(expected);
    });

    it('is one header whose label carries the date', () => {
        const instance: any = buildInstance();
        const row = instance.renderTodayRow();

        expect(row.props.accessibilityRole).toBe('header');
        expect(row.props.accessibilityLabel).toBe(`${instance.translate('pages.habits.todayLabel')}, ${instance.formatTodayDate()}`);
    });
});

describe('HabitsDashboard habit filters', () => {
    it('counts To do and Done as the header ring does', () => {
        const instance: any = buildInstance(undefined, habitsFixture);
        const { done, total } = instance.getTodayProgress(instance.getHabitsByPactState().live);

        expect(instance.getTabCount('done')).toBe(done);
        expect(instance.getTabCount('todo')).toBe(total - done);
        expect(instance.getTabCount('todo')).toBe(2);
        expect(instance.getTabCount('done')).toBe(1);
        expect(instance.getTabCount('allHabits')).toBe(4);
    });

    it('lists only what is still open under To do', () => {
        const instance: any = buildInstance(undefined, habitsFixture);

        expect(habitIds(instance.getHabitsRows('todo')).sort()).toEqual(['open-1', 'open-2']);
    });

    it('lists only today\'s check-ins under Done', () => {
        const instance: any = buildInstance(undefined, habitsFixture);

        expect(habitIds(instance.getHabitsRows('done'))).toEqual(['done-today']);
    });

    it('keeps every habit under All', () => {
        const instance: any = buildInstance(undefined, habitsFixture);

        expect(habitIds(instance.getHabitsRows('allHabits')).sort()).toEqual(['done-today', 'met-early', 'open-1', 'open-2']);
    });

    it('keeps a just-checked-in habit on To do while it settles', () => {
        const instance: any = buildInstance(undefined, habitsFixture);
        instance.orderHold = { goalIds: ['open-1', 'done-today'], settlingGoalIds: ['done-today'] };

        expect(habitIds(instance.getHabitsRows('todo'))).toContain('done-today');
    });

    it('hands back the same filtered list while nothing it reads has moved', () => {
        const instance: any = buildInstance(undefined, habitsFixture);

        expect(instance.getHabitsRows('todo')).toBe(instance.getHabitsRows('todo'));
    });
});

describe('HabitsDashboard what-is-left card on Done (#3459)', () => {
    const onDone = (overrides: any = {}) => {
        const instance: any = buildInstance('done', { ...habitsFixture, ...overrides });
        instance.state = { ...instance.state, hasFetched: true };
        return instance;
    };
    const textOf = (node: any): string[] => {
        if (node == null || typeof node === 'boolean') { return []; }
        if (typeof node === 'string' || typeof node === 'number') { return [String(node)]; }
        if (Array.isArray(node)) { return node.flatMap(textOf); }
        return textOf(node.props?.children);
    };

    it('says how many are left and switches to To do', () => {
        const instance = onDone();
        const card = instance.renderWhatsLeftCard();
        expect(card.props.testID).toBe('dashboard-whats-left');
        expect(textOf(card)).toContain(instance.translate('pages.habits.whatsLeft.title', { count: 2 }));

        instance.setActiveTab = jest.fn();
        const action = card.props.children.find((child: any) => child?.props?.testID === 'dashboard-whats-left-action');
        action.props.onPress();
        expect(instance.setActiveTab).toHaveBeenCalledWith('todo');
    });

    it('names the habit closest to slipping', () => {
        const instance = onDone({
            userHabits: [
                ...habitsFixture.userHabits,
                {
                    habitGoalId: 'open-2',
                    status: 'active',
                    weekProgress: {
                        done: 1, target: 3, daysLeft: 2, isRequiredToday: true, isMet: false, urgency: 'required',
                    },
                },
            ],
        });
        const text = textOf(instance.renderWhatsLeftCard()).join(' ');
        expect(text).toContain('Walk');
    });

    it('names the next habit when the most pressing one can no longer finish its week (#3797)', () => {
        const instance = onDone();
        const row = (id: string, name: string, target: number) => ({
            kind: 'habit',
            risk: 'dueSoon',
            entry: {
                goal: { id, name, frequencyType: 'weekly', frequencyCount: target },
                userHabit: { weekProgress: { done: 1, target, daysLeft: 2, isRequiredToday: false, isMet: false, urgency: 'soon' } },
            },
        });
        const rows = [row('a', 'Gym', 5), row('b', 'Piano', 3)];
        const getRows = instance.getHabitsRows;
        instance.getHabitsRows = (tab: string) => (tab === 'todo' ? rows : getRows(tab));

        const text = textOf(instance.renderWhatsLeftCard()).join(' ');
        expect(text).toContain('Piano');
        expect(text).not.toContain('Gym');
    });

    it('is not shown on To do, or before anything is checked in today', () => {
        const onTodo: any = buildInstance('todo', habitsFixture);
        onTodo.state = { ...onTodo.state, hasFetched: true };
        expect(onTodo.renderWhatsLeftCard()).toBeNull();
        expect(onDone({ todayCheckins: [] }).renderWhatsLeftCard()).toBeNull();
    });

    it('has its copy in all three locales', () => {
        ['en-us', 'es', 'fr-ca'].forEach((locale) => {
            const key = 'pages.habits.whatsLeft.reason.sessionsDaysLeft';
            expect(translator(locale, key)).not.toBe(key);
            expect(translator(locale, 'pages.habits.whatsLeft.titleOne')).not.toBe('pages.habits.whatsLeft.titleOne');
        });
    });
});

describe('HabitsDashboard Pacts view', () => {
    const pact = (overrides: any = {}) => ({
        id: 'p1', status: 'pending', creatorUserId: 'me', createdAt: '2026-12-01T00:00:00Z', ...overrides,
    });

    it('lists invites to answer, then invites sent, then the rest, each once', () => {
        const received = pact({ id: 'in1', creatorUserId: 'them' });
        const instance: any = buildInstance('pacts', {
            pendingInvites: [received],
            pacts: [received, pact({ id: 'sent1' }), pact({ id: 'live1', status: 'active' })],
        });
        const rows = instance.getPactsRows();

        expect(rows.map((row: any) => row.key)).toEqual([
            'section-incoming', 'incoming-in1',
            'section-outgoing', 'outgoing-sent1',
            'section-other', 'pact-live1',
        ]);
    });

    it('badges the Pacts button with invites waiting on the user only', () => {
        const instance: any = buildInstance(undefined, {
            pendingInvites: [pact({ id: 'in1', creatorUserId: 'them' })],
            pacts: [pact({ id: 'sent1' }), pact({ id: 'sent2' })],
        });

        expect(instance.getPactInviteCount()).toBe(1);
    });

    it('leaves the Pacts view on Android back instead of leaving the screen', () => {
        const instance: any = buildInstance('pacts');
        instance.props.navigation.isFocused = () => true;
        instance.setState = jest.fn();

        expect(instance.handleHardwareBack()).toBe(true);
        expect(instance.setState).toHaveBeenCalledWith({ activeTab: 'todo' });
    });

    it('lets back leave the screen from the habit list', () => {
        const instance: any = buildInstance('todo');
        instance.props.navigation.isFocused = () => true;

        expect(instance.handleHardwareBack()).toBe(false);
    });
});

describe('HabitsDashboard invite banner', () => {
    const invite = (id: string, createdAt: string) => ({
        id, status: 'pending', creatorUserId: 'them', createdAt, habitGoalName: 'Read', durationDays: 30,
    });

    it('offers the oldest invite first', () => {
        const instance: any = buildInstance(undefined, {
            pendingInvites: [invite('newer', '2026-12-10T00:00:00Z'), invite('older', '2026-12-01T00:00:00Z')],
        });

        expect(instance.getBannerInvite().id).toBe('older');
    });

    it('moves on to the next invite after "Not now", and shows none once all are put off', () => {
        const instance: any = buildInstance(undefined, {
            pendingInvites: [invite('a', '2026-12-01T00:00:00Z'), invite('b', '2026-12-02T00:00:00Z')],
        });

        instance.state = { ...instance.state, dismissedInviteIds: ['a'] };
        expect(instance.getBannerInvite().id).toBe('b');

        instance.state = { ...instance.state, dismissedInviteIds: ['a', 'b'] };
        expect(instance.getBannerInvite()).toBeNull();
    });
});
