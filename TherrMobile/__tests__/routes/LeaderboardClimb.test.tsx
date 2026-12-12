import { AccessibilityInfo, FlatList, Text } from 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect } from '@jest/globals';

import { UsersService } from 'therr-react/services';
import { getLeaderboardLeagues } from 'therr-js-utilities/config';
import { CURRENT_BRAND_VARIATION } from '../../main/config/brandConfig';
import { Leaderboard } from '../../main/routes/Leaderboard';
import { ClimbCount, ClimbGlow, ClimbSlide, LinePulse, splitAroundValue } from '../../main/routes/Leaderboard/ClimbMotion';
import { ILeaderboardLeagueStatus, planLeaderboardClimb } from '../../main/routes/Leaderboard/leagues';
import translator from '../../main/utilities/translator';

jest.mock('therr-react/services', () => ({
    UsersService: {
        getLeaderboard: jest.fn(),
    },
}));
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => () => null);
// Counts mounts by initials, to tell a row that stayed from one that was rebuilt.
const mockAvatarMounts: string[] = [];
jest.mock('../../main/components/BaseAvatar', () => {
    const { useEffect } = jest.requireActual('react') as typeof React;
    return {
        Avatar: ({ source }: any) => {
            useEffect(() => { mockAvatarMounts.push(source.uri); }, [source.uri]);
            return null;
        },
    };
});

const league = (overrides: Partial<ILeaderboardLeagueStatus> = {}): ILeaderboardLeagueStatus => ({
    id: getLeaderboardLeagues(CURRENT_BRAND_VARIATION)[2].id,
    leagueIndex: 2,
    leagueCount: 6,
    size: 10,
    promoteCount: 2,
    demoteCount: 2,
    ...overrides,
});

const rows = (count: number, me?: number) => Array.from({ length: count }, (_, i) => ({
    userId: i + 1 === me ? 'me' : `user-${i + 1}`,
    userName: `name-${i + 1}`,
    points: 200 - i * 10,
    rank: i + 1,
    isRequestingUser: i + 1 === me,
}));

describe('leaderboard climb — plan', () => {
    const climb = (overrides: any = {}) => ({
        fromRank: 6, fromPoints: 120, leagueId: league().id, key: 1, ...overrides,
    });
    const leagueBoard = (overrides: any = {}) => ({
        servedScope: 'league',
        period: 'week',
        league: league(),
        entries: rows(10, 2),
        currentUser: { rank: 2, points: 190 },
        ...overrides,
    });

    it('slides the row up from the slot it left and counts its points from where they were', () => {
        expect(planLeaderboardClimb(climb(), leagueBoard())).toEqual({
            key: 1,
            fromRank: 6,
            toRank: 2,
            fromPoints: 120,
            toPoints: 190,
            slots: 4,
            crossesPromotionLine: true,
        });
    });

    it('only pulses the promotion line when the climb crossed it', () => {
        const board = leagueBoard({ entries: rows(10, 5), currentUser: { rank: 5, points: 160 } });

        expect(planLeaderboardClimb(climb({ fromRank: 8 }), board)?.crossesPromotionLine).toBe(false);
        // Already above the line before the climb.
        expect(planLeaderboardClimb(climb({ fromRank: 2 }), leagueBoard({
            entries: rows(10, 1), currentUser: { rank: 1, points: 200 },
        }))?.crossesPromotionLine).toBe(false);
    });

    it('starts a climb from past the page just below the last row', () => {
        expect(planLeaderboardClimb(climb({ fromRank: 80 }), leagueBoard())?.slots).toBe(9);
    });

    it('counts in place on the rank bar when the row is past the page', () => {
        const plan = planLeaderboardClimb(climb({ fromRank: 80 }), leagueBoard({
            entries: rows(10), currentUser: { rank: 60, points: 15 },
        }));

        expect(plan).toMatchObject({ slots: 0, toPoints: 15 });
    });

    it('plays nothing on a different board, a closed week, or without a climb', () => {
        expect(planLeaderboardClimb(climb(), leagueBoard({ servedScope: 'global' }))).toBeNull();
        expect(planLeaderboardClimb(climb(), leagueBoard({ servedScope: 'connections' }))).toBeNull();
        expect(planLeaderboardClimb(climb(), leagueBoard({ period: 'allTime' }))).toBeNull();
        // The week closed and the user is in a new league.
        expect(planLeaderboardClimb(climb({ leagueId: 'other' }), leagueBoard())).toBeNull();
        // No longer above where they started.
        expect(planLeaderboardClimb(climb({ fromRank: 2 }), leagueBoard())).toBeNull();
        expect(planLeaderboardClimb(null, leagueBoard())).toBeNull();
    });

    it('plays on the global weekly board for a climb measured there', () => {
        const plan = planLeaderboardClimb(climb({ leagueId: null }), leagueBoard({ servedScope: 'global', league: null }));

        expect(plan).toMatchObject({ slots: 4, crossesPromotionLine: false });
    });

    it('splits a translated points label around the number', () => {
        const translate = (key: string, params?: any) => translator('en-us', key, params);

        expect(splitAroundValue(translate, 'pages.leaderboard.labels.xpPoints', 'points')).toEqual({ prefix: '', suffix: ' XP' });
    });
});

describe('Leaderboard screen — climb', () => {
    const getLeaderboard = UsersService.getLeaderboard as unknown as jest.Mock<any>;
    const navigation = { setOptions: jest.fn(), navigate: jest.fn() };
    const placementProps = { pendingPlacements: [], acknowledgePlacement: jest.fn() };
    const user = { details: { id: 'me' }, settings: { locale: 'en-us', mobileThemeName: 'light' } };
    const climbParam = (overrides: any = {}) => ({
        fromRank: 6, fromPoints: 120, leagueId: league().id, key: 7, ...overrides,
    });
    const board = (overrides: any = {}) => ({
        data: {
            entries: rows(10, 2),
            currentUser: { userId: 'me', rank: 2, points: 190 },
            periodEnd: '2026-12-14',
            scope: 'league',
            league: league(),
            ...overrides,
        },
    });

    const renderScreen = async (params?: any) => {
        let component: renderer.ReactTestRenderer;
        await act(async () => {
            component = renderer.create(
                <Leaderboard
                    navigation={navigation}
                    route={params ? { params } as any : undefined}
                    user={user as any}
                    {...placementProps}
                />
            );
            await Promise.resolve();
        });
        await act(async () => { await Promise.resolve(); });
        return component!;
    };

    beforeEach(() => {
        getLeaderboard.mockReset();
        mockAvatarMounts.length = 0;
    });

    // The user's own row always sits in a slide; only one with slots to cover is climbing.
    const climbingSlides = (component: renderer.ReactTestRenderer) => component.root
        .findAllByType(ClimbSlide).filter((slide) => slide.props.slots > 0);

    it('plays the climb once when opened from the rank-up toast', async () => {
        jest.useFakeTimers();
        getLeaderboard.mockResolvedValue(board());

        const component = await renderScreen({ climb: climbParam() });
        // The climb waits a beat for the list to say whether the row is on screen (#3436).
        await act(async () => { jest.advanceTimersByTime(200); });

        expect(climbingSlides(component)).toHaveLength(1);
        expect(climbingSlides(component)[0].props.slots).toBe(4);
        expect(component.root.findAllByType(ClimbGlow)).toHaveLength(1);
        expect(component.root.findByType(ClimbCount).props).toMatchObject({ fromValue: 120, toValue: 190 });
        // Climbing over the promotion line pulses it.
        expect(component.root.findAllByType(LinePulse)).toHaveLength(1);

        // Once played, the board settles; a refresh does not replay it.
        await act(async () => { jest.advanceTimersByTime(5000); });
        expect(climbingSlides(component)).toHaveLength(0);
        await act(async () => { jest.advanceTimersByTime(5000); await Promise.resolve(); });
        await act(async () => { component.unmount(); });
        jest.useRealTimers();
    });

    // The row used to change wrapper when the climb ended, which rebuilt it: the avatar blinked out.
    it('keeps the same row when the climb ends', async () => {
        jest.useFakeTimers();
        getLeaderboard.mockResolvedValue(board());

        const component = await renderScreen({ climb: climbParam() });
        // The climb starts once the list has had its chance to report the row on screen (#3436).
        await act(async () => { jest.advanceTimersByTime(200); });
        expect(component.root.findAllByType(ClimbGlow)).toHaveLength(1);
        const mountsWhileClimbing = mockAvatarMounts.length;
        expect(mountsWhileClimbing).toBeGreaterThan(0);
        await act(async () => { jest.advanceTimersByTime(5000); });

        expect(component.root.findAllByType(ClimbGlow)).toHaveLength(0);
        expect(mockAvatarMounts).toHaveLength(mountsWhileClimbing);
        await act(async () => { component.unmount(); });
        jest.useRealTimers();
    });

    // The glow and the count are siblings in the row and were both keyed by the climb alone.
    it('gives the climbing row\'s parts distinct keys', async () => {
        const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
        getLeaderboard.mockResolvedValue(board());

        const component = await renderScreen({ climb: climbParam() });

        expect(consoleError.mock.calls.filter(([message]) => String(message).includes('same key'))).toHaveLength(0);
        await act(async () => { component.unmount(); });
        consoleError.mockRestore();
    });

    it('shows the board settled when opened any other way', async () => {
        getLeaderboard.mockResolvedValue(board());

        const component = await renderScreen();

        expect(climbingSlides(component)).toHaveLength(0);
        expect(component.root.findAllByType(ClimbCount)).toHaveLength(0);
        expect(component.root.findAllByType(LinePulse)).toHaveLength(0);
        await act(async () => { component.unmount(); });
    });

    it('counts the rank bar up in place when the user is past the page', async () => {
        getLeaderboard.mockResolvedValue(board({
            entries: rows(10),
            currentUser: { userId: 'me', rank: 40, points: 30 },
        }));

        const component = await renderScreen({ climb: climbParam({ fromRank: 55, fromPoints: 20 }) });

        expect(climbingSlides(component)).toHaveLength(0);
        const count = component.root.findByProps({ testID: 'leaderboard-rank-bar-points' });
        expect(count.props).toMatchObject({ fromValue: 20, toValue: 30 });
        await act(async () => { component.unmount(); });
    });

    it('ignores a malformed climb param', async () => {
        getLeaderboard.mockResolvedValue(board());

        const component = await renderScreen({ climb: { fromRank: 'six' } });

        expect(climbingSlides(component)).toHaveLength(0);
        expect(component.root.findAllByType(Text).length).toBeGreaterThan(0);
        await act(async () => { component.unmount(); });
    });
});

/**
 * #3436: a row below the first screenful would climb where the user cannot see it, so the board
 * scrolls to it first. A row already in view does not move the list, and nothing else scrolls.
 */
describe('Leaderboard screen — bringing the climbing row on screen', () => {
    const getLeaderboard = UsersService.getLeaderboard as unknown as jest.Mock<any>;
    const navigation = { setOptions: jest.fn(), navigate: jest.fn() };
    const user = { details: { id: 'me' }, settings: { locale: 'en-us', mobileThemeName: 'light' } };
    const entries = rows(40, 30);
    const climbFromBelow = {
        fromRank: 35, fromPoints: 100, leagueId: null, key: 11,
    };

    const renderBoard = async (params?: any) => {
        getLeaderboard.mockResolvedValue({
            data: {
                entries, currentUser: { userId: 'me', rank: 30, points: 110 }, periodEnd: '2026-12-14', scope: 'global',
            },
        });
        let component: renderer.ReactTestRenderer;
        await act(async () => {
            component = renderer.create(
                <Leaderboard
                    navigation={navigation}
                    route={params ? { params } as any : undefined}
                    user={user as any}
                    pendingPlacements={[]}
                    acknowledgePlacement={jest.fn()}
                />
            );
            await Promise.resolve();
        });
        await act(async () => { await Promise.resolve(); });
        const list = component!.root.findByType(FlatList);
        const scrollToIndex = jest.spyOn(list.instance as any, 'scrollToIndex').mockImplementation(() => {});
        const reportVisible = (from: number, to: number) => act(() => {
            list.props.onViewableItemsChanged({
                viewableItems: entries.slice(from, to).map((item, index) => ({ item, index: from + index, isViewable: true })),
                changed: [],
            });
        });
        // The test renderer lays nothing out, so a row this far down is never rendered; the plan the
        // list is handed says whether the climb is playing.
        const playingClimb = () => component!.root.findByType(FlatList).props.extraData;
        return {
            component: component!, scrollToIndex, reportVisible, playingClimb,
        };
    };

    beforeEach(() => {
        getLeaderboard.mockReset();
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('scrolls a row below the first screenful into view, then plays the climb', async () => {
        const {
            component, scrollToIndex, reportVisible, playingClimb,
        } = await renderBoard({ climb: climbFromBelow });
        reportVisible(0, 8);

        await act(async () => { jest.advanceTimersByTime(200); });
        expect(scrollToIndex).toHaveBeenCalledWith({ index: 29, viewPosition: 0.5, animated: true });
        expect(playingClimb()).toBeNull();

        await act(async () => { jest.advanceTimersByTime(500); });
        expect(playingClimb()).toMatchObject({ toRank: 30, slots: 5 });
        await act(async () => { component.unmount(); });
    });

    it('does not scroll a row already in view', async () => {
        const {
            component, scrollToIndex, reportVisible, playingClimb,
        } = await renderBoard({ climb: climbFromBelow });
        reportVisible(24, 34);

        await act(async () => { jest.advanceTimersByTime(200); });
        expect(scrollToIndex).not.toHaveBeenCalled();
        expect(playingClimb()).toMatchObject({ toRank: 30, slots: 5 });
        await act(async () => { component.unmount(); });
    });

    it('does not scroll when the board is opened any other way', async () => {
        const { component, scrollToIndex, reportVisible } = await renderBoard();
        reportVisible(0, 8);

        await act(async () => { jest.advanceTimersByTime(1000); });
        expect(scrollToIndex).not.toHaveBeenCalled();
        await act(async () => { component.unmount(); });
    });

    it('jumps rather than scrolls under reduced motion', async () => {
        jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
        const {
            component, scrollToIndex, reportVisible, playingClimb,
        } = await renderBoard({ climb: climbFromBelow });
        reportVisible(0, 8);

        await act(async () => { jest.advanceTimersByTime(200); });
        expect(scrollToIndex).toHaveBeenCalledWith({ index: 29, viewPosition: 0.5, animated: false });
        await act(async () => { jest.advanceTimersByTime(150); });
        expect(playingClimb()).toMatchObject({ toRank: 30, slots: 5 });
        await act(async () => { component.unmount(); });
    });

    // A tab tapped while the climb waits for its row moves to a board the climb was not planned on (#3454).
    const tapTab = (component: renderer.ReactTestRenderer, labelKey: string) => {
        const label = translator('en-us', labelKey);
        let node: any = component.root.findAll((n) => n.type === Text && n.props.children === label)[0];
        while (node && !node.props.onPress) {
            node = node.parent;
        }
        return act(async () => { node.props.onPress(); await Promise.resolve(); });
    };

    it.each([
        'pages.leaderboard.tabs.allTime',
        'pages.leaderboard.tabs.friends',
    ])('plays no climb when %s is tapped while it waits for its row', async (labelKey) => {
        const {
            component, scrollToIndex, reportVisible, playingClimb,
        } = await renderBoard({ climb: climbFromBelow });
        reportVisible(0, 8);

        await act(async () => { jest.advanceTimersByTime(50); });
        await tapTab(component, labelKey);
        await act(async () => { await Promise.resolve(); });
        await act(async () => { jest.advanceTimersByTime(2000); });

        expect(scrollToIndex).not.toHaveBeenCalled();
        expect(playingClimb()).toBeNull();
        await act(async () => { component.unmount(); });
    });

    it('plays no climb when a tab is tapped after the scroll began', async () => {
        const {
            component, scrollToIndex, reportVisible, playingClimb,
        } = await renderBoard({ climb: climbFromBelow });
        reportVisible(0, 8);

        await act(async () => { jest.advanceTimersByTime(200); });
        expect(scrollToIndex).toHaveBeenCalledTimes(1);
        await tapTab(component, 'pages.leaderboard.tabs.allTime');
        await act(async () => { await Promise.resolve(); });
        await act(async () => { jest.advanceTimersByTime(2000); });

        expect(playingClimb()).toBeNull();
        await act(async () => { component.unmount(); });
    });

    it('still plays the climb when the tab tapped is the board already showing', async () => {
        const {
            component, reportVisible, playingClimb,
        } = await renderBoard({ climb: climbFromBelow });
        reportVisible(0, 8);

        await act(async () => { jest.advanceTimersByTime(50); });
        await tapTab(component, 'pages.leaderboard.tabs.everyone');
        await act(async () => { jest.advanceTimersByTime(700); });

        expect(playingClimb()).toMatchObject({ toRank: 30, slots: 5 });
        await act(async () => { component.unmount(); });
    });
});
