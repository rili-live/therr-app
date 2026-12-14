import 'react-native';
import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';

/**
 * The leaderboard half of the habits dashboard's progress line, under the greeting (#3445).
 *
 * The leaderboard is only reachable from Achievements otherwise, and the habits dashboard is the
 * screen users open every day. These lock in that the line loads the user's own weekly rank — in
 * their league while leagues run, the same board the Leaderboard screen opens on — keeps
 * the last one when a refresh comes back empty offline, invites rather than reporting a rank the
 * user has not earned, and opens the board when tapped.
 */

const mockGetLeaderboard = jest.fn() as any;

jest.mock('therr-react/services', () => ({
    UsersService: {
        getLeaderboard: (...args: any[]) => mockGetLeaderboard(...args),
    },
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
import Toast from 'react-native-toast-message';
import { logEvent } from '@react-native-firebase/analytics';
import { HabitsDashboard } from '../../main/routes/Habits/Dashboard';
import celebrationQueue from '../../main/utilities/celebrationQueue';
import * as habitsWidget from '../../main/utilities/habitsWidget';

const flushPromises = () => new Promise<void>((resolve) => { setImmediate(resolve); });

const buildInstance = ({ isFocused = true }: { isFocused?: boolean } = {}) => {
    const focus = { value: isFocused };
    const props: any = {
        user: { settings: { locale: 'en-us' }, details: { id: 'me' } },
        habits: {
            habitGoals: [], todayCheckins: [], streaks: [], pacts: [], activePacts: [], pendingInvites: [],
        },
        navigation: {
            navigate: jest.fn(), addListener: jest.fn(), setOptions: jest.fn(), isFocused: () => focus.value,
        },
        route: { params: {} },
        createCheckin: jest.fn(() => Promise.resolve({ id: 'checkin-1' })),
        getActiveStreaks: jest.fn(() => Promise.resolve([])),
    };

    const instance = new HabitsDashboard(props);
    (instance as any).setFocused = (value: boolean) => { focus.value = value; };
    instance.setState = jest.fn((partial: any) => {
        instance.state = { ...instance.state, ...partial };
    }) as any;

    return instance;
};

describe('habits dashboard leaderboard row', () => {
    beforeEach(() => {
        mockGetLeaderboard.mockReset();
        (Toast.show as any).mockClear();
        celebrationQueue.reset();
    });

    it('loads only the requester\'s weekly rank, from their league board', async () => {
        mockGetLeaderboard.mockResolvedValue({
            data: {
                entries: [], currentUser: { userId: 'me', rank: 5, points: 61 }, scope: 'league', league: { id: 'sprout' },
            },
        });
        const instance = buildInstance();

        instance.fetchWeeklyRank();
        await flushPromises();

        expect(mockGetLeaderboard).toHaveBeenCalledWith({ period: 'week', scope: 'league', limit: 1 });
        expect(instance.state.weeklyRank).toEqual({ rank: 5, points: 61, leagueId: 'sprout' });
    });

    it('falls back to the global rank when the server serves the global board', async () => {
        // Leagues not running for the brand: the server answers a league request globally.
        mockGetLeaderboard.mockResolvedValue({
            data: {
                entries: [], currentUser: { userId: 'me', rank: 7, points: 120 }, scope: 'global', league: null,
            },
        });
        const instance = buildInstance();

        instance.fetchWeeklyRank();
        await flushPromises();

        expect(instance.state.weeklyRank).toEqual({ rank: 7, points: 120, leagueId: null });
    });

    it('keeps the last rank when an offline refresh resolves empty', async () => {
        mockGetLeaderboard.mockResolvedValue({ data: {}, isOfflineFallback: true });
        const instance = buildInstance();
        instance.state = { ...instance.state, weeklyRank: { rank: 3, points: 90, leagueId: null } };

        instance.fetchWeeklyRank();
        await flushPromises();

        expect(instance.state.weeklyRank).toEqual({ rank: 3, points: 90, leagueId: null });
    });

    it('swallows a failed lookup rather than surfacing it on the dashboard', async () => {
        mockGetLeaderboard.mockRejectedValue(new Error('500'));
        const instance = buildInstance();

        instance.fetchWeeklyRank();
        await flushPromises();

        expect(instance.state.weeklyRank).toBeNull();
    });

    it('names the league rank, "#5 Jade League", and reads the XP out to screen readers', () => {
        const instance = buildInstance();
        instance.state = { ...instance.state, weeklyRank: { rank: 5, points: 61, leagueId: 'sprout' } };

        expect(instance.getLeaderboardLine()).toEqual({
            label: '#5 Jade League',
            accessibilityLabel: '#5 in Jade League. 61 XP · See the leaderboard',
        });
    });

    // Regression: the line under the greeting dropped the leaderboard whenever there was no league
    // rank with XP behind it, so on a Monday, and for every new user, the dashboard had no way in
    // to the leaderboard at all. It is now always there while the leaderboard is on.
    it('shows the weekly rank on the global board (leagues not running)', () => {
        const instance = buildInstance();
        instance.state = { ...instance.state, weeklyRank: { rank: 12, points: 340, leagueId: null } };

        expect(instance.getLeaderboardLine()).toEqual({
            label: '#12 this week',
            accessibilityLabel: '#12 this week. 340 XP · See the leaderboard',
        });
    });

    it('shows the weekly rank for a league this build does not know, rather than naming the wrong one', () => {
        const instance = buildInstance();
        instance.state = { ...instance.state, weeklyRank: { rank: 5, points: 61, leagueId: 'from-a-newer-server' } };

        expect(instance.getLeaderboardLine()?.label).toBe('#5 this week');
    });

    it('invites to the leaderboard at 0 XP or before a rank loads, never reporting an unearned last place', () => {
        const instance = buildInstance();
        const invitation = {
            label: 'This week\'s leaderboard',
            accessibilityLabel: 'This week\'s leaderboard. Check in to earn XP and claim your spot',
        };
        expect(instance.getLeaderboardLine()).toEqual(invitation);

        instance.state = { ...instance.state, weeklyRank: { rank: 48, points: 0, leagueId: 'sprout' } };
        expect(instance.getLeaderboardLine()).toEqual(invitation);
    });

    it('opens the leaderboard, and logs where from (#3445 measures the line by it)', () => {
        const instance = buildInstance();

        instance.goToLeaderboard();

        expect(instance.props.navigation.navigate).toHaveBeenCalledWith('Leaderboard');
        expect(logEvent).toHaveBeenCalledWith(
            expect.anything(),
            'leaderboard_open',
            expect.objectContaining({ source: 'habitsDashboard' }),
        );
    });
});

/**
 * The "you climbed to #N" toast after a check-in. The check-in toast is the only route to the
 * note/photo screen, so the rank-up must wait for it, and must stand down entirely when a streak
 * celebration or the note screen has the user's attention — the new rank is on the card anyway.
 */
describe('habits dashboard rank-up toast', () => {
    const shownTitles = () => (Toast.show as any).mock.calls.map((call: any[]) => call[0].text1);
    const RANK_UP = '🏆 You climbed to #9 this week';

    beforeEach(() => {
        mockGetLeaderboard.mockReset();
        (Toast.show as any).mockClear();
        celebrationQueue.reset();
    });

    const withRank = (rank: number, points: number) => {
        mockGetLeaderboard.mockResolvedValue({
            data: { entries: [], currentUser: { userId: 'me', rank, points } },
        });
    };

    it('announces the new rank once the check-in toast has gone', async () => {
        withRank(9, 150);
        const instance = buildInstance();
        instance.state = { ...instance.state, weeklyRank: { rank: 14, points: 100, leagueId: null } };

        instance.submitCheckin({ id: 'goal-1', name: 'Read' } as any);
        await flushPromises();

        // Only the check-in toast so far; the rank-up is waiting behind it.
        expect(shownTitles()).not.toContain(RANK_UP);
        expect(instance.state.weeklyRank).toEqual({ rank: 9, points: 150, leagueId: null });

        const checkinToast = (Toast.show as any).mock.calls[0][0];
        checkinToast.onHide();

        expect(shownTitles()).toContain(RANK_UP);
        const rankUpToast = (Toast.show as any).mock.calls.find((call: any[]) => call[0].text1 === RANK_UP)[0];
        rankUpToast.onPress();
        // The tap carries the climb, so the board can play it from the rank the user left.
        expect(instance.props.navigation.navigate).toHaveBeenCalledWith('Leaderboard', {
            climb: {
                fromRank: 14, fromPoints: 100, leagueId: null, key: expect.any(Number),
            },
        });
    });

    it('waits for the note screen to close, then announces', async () => {
        withRank(9, 150);
        const instance = buildInstance();
        instance.state = { ...instance.state, weeklyRank: { rank: 14, points: 100, leagueId: null } };

        instance.submitCheckin({ id: 'goal-1', name: 'Read' } as any);
        await flushPromises();

        // The user tapped through to the note screen, which holds the queue until it closes.
        celebrationQueue.block();
        (Toast.show as any).mock.calls[0][0].onHide();
        expect(shownTitles()).not.toContain(RANK_UP);

        celebrationQueue.unblock();
        expect(shownTitles().filter((title: string) => title === RANK_UP)).toHaveLength(1);
    });

    // #3434: the day's first check-in earns both, and the rank-up used to be dropped.
    describe('with a streak celebration earned by the same check-in', () => {
        const withStreakCelebration = (instance: HabitsDashboard) => {
            (instance.props as any).createCheckin = jest.fn(() => Promise.resolve({
                id: 'checkin-1',
                dailyStreak: {
                    today: '2026-12-11',
                    week: [],
                    pendingCelebration: {
                        streak: 3, kind: 'daily', isPerfectWeek: false, isNewLongest: false,
                    },
                },
            }));
        };

        beforeEach(() => {
            mockRootNavigate.mockClear();
        });

        const checkInAndCloseToast = async (instance: HabitsDashboard) => {
            instance.state = { ...instance.state, weeklyRank: { rank: 14, points: 100, leagueId: null } };
            withStreakCelebration(instance);
            instance.submitCheckin({ id: 'goal-1', name: 'Read' } as any);
            await flushPromises();
            (Toast.show as any).mock.calls[0][0].onHide();
        };

        it('announces once the celebration closes, never on top of it', async () => {
            withRank(9, 150);
            const instance = buildInstance();

            await checkInAndCloseToast(instance);

            expect(mockRootNavigate).toHaveBeenCalledWith('Celebration', expect.objectContaining({ type: 'streak' }));
            expect(shownTitles()).not.toContain(RANK_UP);

            celebrationQueue.onDismissed();

            expect(shownTitles().filter((title: string) => title === RANK_UP)).toHaveLength(1);
            const rankUpToast = (Toast.show as any).mock.calls.find((call: any[]) => call[0].text1 === RANK_UP)[0];
            rankUpToast.onPress();
            expect(instance.props.navigation.navigate).toHaveBeenCalledWith('Leaderboard', {
                climb: expect.objectContaining({ fromRank: 14, fromPoints: 100 }),
            });
        });

        it('waits for the dashboard to regain focus as the celebration closes', async () => {
            withRank(9, 150);
            const instance = buildInstance();
            await checkInAndCloseToast(instance);

            (instance as any).setFocused(false);
            celebrationQueue.onDismissed();
            expect(shownTitles()).not.toContain(RANK_UP);

            (instance as any).setFocused(true);
            instance.handleRankUpRefocus();
            expect(shownTitles().filter((title: string) => title === RANK_UP)).toHaveLength(1);
        });

        it('shows nothing if the user has left the dashboard by then', async () => {
            withRank(9, 150);
            const instance = buildInstance();
            await checkInAndCloseToast(instance);

            (instance as any).setFocused(false);
            const now = jest.spyOn(Date, 'now');
            now.mockReturnValue(1_000_000);
            celebrationQueue.onDismissed();

            // They came back to the dashboard much later, from somewhere else.
            now.mockReturnValue(1_000_000 + 60_000);
            (instance as any).setFocused(true);
            instance.handleRankUpRefocus();
            instance.showPendingRankUp();
            now.mockRestore();

            expect(shownTitles()).not.toContain(RANK_UP);
        });
    });

    it('stays quiet when the rank did not improve', async () => {
        withRank(14, 150);
        const instance = buildInstance();
        instance.state = { ...instance.state, weeklyRank: { rank: 14, points: 100, leagueId: null } };

        instance.submitCheckin({ id: 'goal-1', name: 'Read' } as any);
        await flushPromises();
        (Toast.show as any).mock.calls[0][0].onHide();

        expect(shownTitles()).not.toContain(RANK_UP);
    });

    it('never announces the first rank it sees, with nothing to compare against', async () => {
        withRank(9, 150);
        const instance = buildInstance();

        instance.submitCheckin({ id: 'goal-1', name: 'Read' } as any);
        await flushPromises();
        (Toast.show as any).mock.calls[0][0].onHide();

        expect(shownTitles()).not.toContain(RANK_UP);
    });

    it('names the league when announcing a league climb', async () => {
        mockGetLeaderboard.mockResolvedValue({
            data: {
                entries: [], currentUser: { userId: 'me', rank: 2, points: 150 }, scope: 'league', league: { id: 'sprout' },
            },
        });
        const instance = buildInstance();
        instance.state = { ...instance.state, weeklyRank: { rank: 4, points: 100, leagueId: 'sprout' } };

        instance.submitCheckin({ id: 'goal-1', name: 'Read' } as any);
        await flushPromises();
        (Toast.show as any).mock.calls[0][0].onHide();

        expect(shownTitles()).toContain('🏆 You climbed to #2 in Jade League');
    });

    it('does not compare ranks across boards', async () => {
        // The card held a global rank; the league board's #2 is not a climb from global #14.
        mockGetLeaderboard.mockResolvedValue({
            data: {
                entries: [], currentUser: { userId: 'me', rank: 2, points: 150 }, scope: 'league', league: { id: 'sprout' },
            },
        });
        const instance = buildInstance();
        instance.state = { ...instance.state, weeklyRank: { rank: 14, points: 100, leagueId: null } };

        instance.submitCheckin({ id: 'goal-1', name: 'Read' } as any);
        await flushPromises();
        (Toast.show as any).mock.calls[0][0].onHide();

        expect(Toast.show).toHaveBeenCalledTimes(1);
    });

    it('does not announce on an ordinary refresh', async () => {
        withRank(9, 150);
        const instance = buildInstance();
        instance.state = { ...instance.state, weeklyRank: { rank: 14, points: 100, leagueId: null } };

        instance.fetchWeeklyRank();
        await flushPromises();

        expect(Toast.show).not.toHaveBeenCalled();
    });
});

/**
 * The Android home-screen widget is fed from the same refresh. It carries both the friends and
 * the global board, so its Friends / Everyone toggle switches without a fetch, and defaults to
 * friends — the app is Friends with Habits — unless the user has nobody on theirs, in which case
 * it defaults to global and offers an invite instead of a one-person ranking.
 */
describe('habits dashboard home-screen widget feed', () => {
    let publish: jest.SpiedFunction<typeof habitsWidget.publishHabitsWidget>;

    const board = (entries: any[], rank = 2) => ({
        data: { entries, currentUser: { userId: 'me', rank, points: 300, dailyStreak: 5 }, periodEnd: '2026-09-28' },
    });
    const me = { rank: 2, userName: 'me', points: 300, isRequestingUser: true };
    const friend = { rank: 1, userName: 'maya', points: 400, isRequestingUser: false };

    beforeEach(() => {
        mockGetLeaderboard.mockReset();
        jest.spyOn(habitsWidget, 'isHabitsWidgetSupported').mockReturnValue(true);
        publish = jest.spyOn(habitsWidget, 'publishHabitsWidget').mockImplementation(() => {});
        // spyOn hands back the same spy on a second call, calls and all.
        publish.mockClear();
    });

    it('publishes both boards, defaulting to friends when the user has friends on it', async () => {
        mockGetLeaderboard.mockImplementation((args: any) => Promise.resolve(
            args.scope === 'connections' ? board([friend, me]) : board([friend, me], 48),
        ));
        const instance = buildInstance();

        instance.refreshHabitsWidget();
        await flushPromises();

        expect(mockGetLeaderboard).toHaveBeenCalledWith({ period: 'week', scope: 'connections', limit: 3 });
        expect(mockGetLeaderboard).toHaveBeenCalledWith({ period: 'week', scope: 'global', limit: 3 });
        const snapshot = publish.mock.calls[0][0];
        expect(snapshot.scope).toBe('connections');
        expect(snapshot.boards.connections.you).toEqual({ rank: 2, points: 300, dailyStreak: 5 });
        expect(snapshot.boards.global.you.rank).toBe(48);
    });

    it('defaults to the global board for a user with no friends on theirs', async () => {
        mockGetLeaderboard.mockImplementation((args: any) => Promise.resolve(
            args.scope === 'connections' ? board([me], 1) : board([friend, me], 2),
        ));
        const instance = buildInstance();

        instance.refreshHabitsWidget();
        await flushPromises();

        expect(publish).toHaveBeenCalledWith(expect.objectContaining({ scope: 'global', hasFriends: false }));
    });

    it('keeps the last snapshot when either board fails, so neither side of the toggle is empty', async () => {
        mockGetLeaderboard.mockImplementation((args: any) => Promise.resolve(
            args.scope === 'connections' ? board([friend, me]) : { data: {}, isOfflineFallback: true },
        ));
        const instance = buildInstance();

        instance.refreshHabitsWidget();
        await flushPromises();

        expect(publish).not.toHaveBeenCalled();
    });

    it('keeps the last snapshot when offline', async () => {
        mockGetLeaderboard.mockResolvedValue({ data: {}, isOfflineFallback: true });
        const instance = buildInstance();

        instance.refreshHabitsWidget();
        await flushPromises();

        expect(publish).not.toHaveBeenCalled();
    });

    it('makes no request where there is no widget to feed', async () => {
        (habitsWidget.isHabitsWidgetSupported as jest.Mock).mockReturnValue(false);
        const instance = buildInstance();

        instance.refreshHabitsWidget();
        await flushPromises();

        expect(mockGetLeaderboard).not.toHaveBeenCalled();
    });

    it('republishes when today\'s check-ins change', async () => {
        mockGetLeaderboard.mockResolvedValue(board([friend, me]));
        const instance = buildInstance();
        instance.refreshHabitsWidget();
        await flushPromises();
        publish.mockClear();

        const prevProps = instance.props;
        (instance as any).props = { ...prevProps, habits: { ...prevProps.habits, todayCheckins: [] } };
        instance.componentDidUpdate(prevProps);

        expect(publish).toHaveBeenCalledTimes(1);
    });

    it.each(['habitGoals', 'activePacts', 'pacts', 'userHabits'])(
        'republishes when %s changes, since it moves the habit count the widget divides by',
        async (key) => {
            mockGetLeaderboard.mockResolvedValue(board([friend, me]));
            const instance = buildInstance();
            instance.refreshHabitsWidget();
            await flushPromises();
            publish.mockClear();

            const prevProps = instance.props;
            (instance as any).props = { ...prevProps, habits: { ...prevProps.habits, [key]: [] } };
            instance.componentDidUpdate(prevProps);

            expect(publish).toHaveBeenCalledTimes(1);
        },
    );

    it('does not republish when nothing today\'s count reads has changed', async () => {
        mockGetLeaderboard.mockResolvedValue(board([friend, me]));
        const instance = buildInstance();
        instance.refreshHabitsWidget();
        await flushPromises();
        publish.mockClear();

        const prevProps = instance.props;
        (instance as any).props = { ...prevProps, habits: { ...prevProps.habits, pendingInvites: [] } };
        instance.componentDidUpdate(prevProps);

        expect(publish).not.toHaveBeenCalled();
    });
});
