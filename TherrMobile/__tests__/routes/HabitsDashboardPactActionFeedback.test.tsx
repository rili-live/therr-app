import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';

/**
 * The pact segments are rendered by a FlatList, and `extraData` is what makes the
 * in-flight state of an Accept / Decline / Nudge / Renew tap visible.
 *
 * VirtualizedList's CellRenderer is a PureComponent, and the only props it is handed
 * are `item`, `index` and `renderItem`. None of those move while a pact action is
 * running: the pact segments render arrays straight off the Redux `habits` slice, so
 * a local `setState({ respondingPactId })` re-renders this screen without changing a
 * single cell prop, and every cell bails out of re-rendering.
 *
 * The visible failure was that the button stayed idle and, worse, stayed *enabled*
 * — `PactCard` drives both its spinner and its `disabled` from those flags — so a
 * second tap could fire a duplicate accept, burn the nudge's 7-day cooldown, or 409
 * a renewal that was already succeeding.
 *
 * These cases pin the FlatList's `extraData` to the pending ids, so a cell always
 * re-renders when one of them moves.
 */

jest.mock('react-native-toast-message', () => ({
    __esModule: true,
    default: { show: jest.fn(), hide: jest.fn() },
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

// Pacts on, so the segmented control and the pact segments render at all.
jest.mock('../../main/utilities/getConfig', () => ({
    __esModule: true,
    default: () => ({ featureFlags: { ENABLE_PACTS: true } }),
}));

// Imported after the mocks above deliberately — the screen pulls in a chain of
// native modules at import time.
import { HabitsDashboard } from '../../main/routes/Habits/Dashboard';

const PENDING_INVITE = {
    id: 'pact-1',
    status: 'pending',
    creatorUserId: 'them',
    durationDays: 30,
};

const buildInstance = (initialTab?: string) => {
    const props: any = {
        user: { settings: {}, isAuthenticated: true, details: { id: 'me', userName: 'me' } },
        habits: {
            habitGoals: [],
            // Deliberately the *same* array identity on every render, which is what
            // Redux hands this screen and what makes `extraData` load-bearing.
            pacts: [PENDING_INVITE],
            activePacts: [],
            pendingInvites: [PENDING_INVITE],
            todayCheckins: [],
            activeStreaks: [],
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
        renewPact: jest.fn(),
    };

    return new HabitsDashboard(props);
};

/** Depth-first walk for the one element in the tree that is a list. */
const findListElement = (node: any): any => {
    if (!node || typeof node !== 'object') {
        return undefined;
    }

    if (Array.isArray(node)) {
        return node.reduce((found: any, child: any) => found || findListElement(child), undefined);
    }

    if (node.props?.renderItem && node.props?.keyExtractor) {
        return node;
    }

    return findListElement(node.props?.children);
};

const getListProps = (instance: any) => {
    const list = findListElement(instance.render());
    expect(list).toBeTruthy();

    return list.props;
};

describe('HabitsDashboard pact action feedback', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('renders the Pacts view off a stable Redux array', () => {
        // The premise of the bug: nothing about `data` or its rows changes when a
        // pending id is set, so `extraData` is the only thing that can. The Pacts
        // view's rows are memoized on the Redux arrays for exactly that reason.
        const instance: any = buildInstance('pending');
        const first = getListProps(instance).data;

        instance.state = { ...instance.state, respondingPactId: 'pact-1' };

        expect(getListProps(instance).data).toBe(first);
        // A section title first ("Needs your answer"), then the invite itself.
        expect(getListProps(instance).data[0].kind).toBe('sectionTitle');
        expect(getListProps(instance).data[1].pact).toBe(PENDING_INVITE);
        expect(getListProps(instance).data[1].variant).toBe('incoming');
    });

    it('changes extraData while an accept or decline is in flight', () => {
        const instance: any = buildInstance('pending');
        const idle = getListProps(instance).extraData;

        instance.state = { ...instance.state, respondingPactId: 'pact-1' };

        expect(getListProps(instance).extraData).not.toBe(idle);
    });

    it('changes extraData while a nudge is in flight', () => {
        const instance: any = buildInstance('outgoing');
        const idle = getListProps(instance).extraData;

        instance.state = { ...instance.state, nudgingPactId: 'pact-1' };

        expect(getListProps(instance).extraData).not.toBe(idle);
    });

    it('changes extraData while a renewal is in flight', () => {
        const instance: any = buildInstance('all');
        const idle = getListProps(instance).extraData;

        instance.state = { ...instance.state, renewingPactId: 'pact-1' };

        expect(getListProps(instance).extraData).not.toBe(idle);
    });

    it('changes extraData while a check-in is in flight', () => {
        const instance: any = buildInstance('habits');
        const idle = getListProps(instance).extraData;

        instance.state = { ...instance.state, checkinLoadingIds: new Set(['goal-1']) };

        expect(getListProps(instance).extraData).not.toBe(idle);
    });

    it('leaves extraData alone when nothing is pending', () => {
        const instance: any = buildInstance('pending');

        expect(getListProps(instance).extraData).toBe(getListProps(instance).extraData);
    });

    it('distinguishes which check-in is running, not just how many', () => {
        // One check-in finishing as another starts leaves the count unchanged while the
        // row that should be spinning has moved, so the ids themselves are what is keyed.
        const instance: any = buildInstance('habits');

        instance.state = { ...instance.state, checkinLoadingIds: new Set(['goal-a']) };
        const first = getListProps(instance).extraData;

        instance.state = { ...instance.state, checkinLoadingIds: new Set(['goal-b']) };

        expect(getListProps(instance).extraData).not.toBe(first);
    });
});

/**
 * The habits segment used to rebuild every row object on every render, which is what
 * masked the missing `extraData` there — new row identities forced every cell to
 * re-render, correctly but for the wrong reason and at the cost of the virtualization.
 *
 * Now that the derivation is memoized on its four Redux inputs, the habits segment
 * depends on `extraData` exactly like the pact segments do. These cases pin the memo, so
 * the two halves of that bargain cannot drift apart.
 */
describe('HabitsDashboard habits row memo', () => {
    const withHabit = (instance: any) => {
        instance.props.habits.habitGoals = [{ id: 'goal-a', name: 'Read' }];
        return instance;
    };

    it('keeps row identity while the Redux inputs hold still', () => {
        const instance: any = withHabit(buildInstance('habits'));

        expect(instance.getHabitsRows()).toBe(instance.getHabitsRows());
        expect(getListProps(instance).data).toBe(getListProps(instance).data);
    });

    it('recomputes when a Redux input is replaced', () => {
        const instance: any = withHabit(buildInstance('habits'));
        const first = instance.getHabitsRows();

        instance.props.habits.habitGoals = [{ id: 'goal-a', name: 'Read' }];

        expect(instance.getHabitsRows()).not.toBe(first);
    });

    it('still memoizes when a Redux list has not loaded yet', () => {
        // A `|| []` fallback allocates a fresh array per call, so an input the store
        // has not populated (here the user-habit registry) would miss the memo on
        // every render and rebuild every row — silently undoing the memo for the
        // whole screen. The fallback must be one shared identity.
        const instance: any = withHabit(buildInstance('habits'));
        delete instance.props.habits.userHabits;

        expect(instance.getHabitsRows()).toBe(instance.getHabitsRows());
    });

    it('derives the split and the rows from one shared entry', () => {
        // `render` reads both — the rows for the list, the split for the header's
        // progress summary — so computing them separately did the work twice.
        const instance: any = withHabit(buildInstance('habits'));

        expect(instance.getHabitsByPactState()).toBe(instance.getHabitsByPactState());
    });
});
