import { AccessibilityInfo, FlatList, Text } from 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect } from '@jest/globals';

import { UsersService } from 'therr-react/services';
import { getLeaderboardLeagues } from 'therr-js-utilities/config';
import { CURRENT_BRAND_VARIATION } from '../../main/config/brandConfig';
import { CLIMB_SCROLL_FALLBACK_MS, Leaderboard } from '../../main/routes/Leaderboard';
import { ClimbCount, ClimbGlow, ClimbSlide, LinePulse, splitAroundValue } from '../../main/routes/Leaderboard/ClimbMotion';
import { ILeaderboardLeagueStatus, planLeaderboardClimb } from '../../main/routes/Leaderboard/leagues';
import translator from '../../main/utilities/translator';

jest.mock('therr-react/services', () => ({
    UsersService: {
        getLeaderboard: jest.fn(),
    },
}));
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => () => null);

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
    });

    // The test renderer does no layout, so the list never reports what is on screen by itself.
    const reportVisibleRows = async (component: renderer.ReactTestRenderer, from: number, to: number) => {
        const list = component.root.findByType(FlatList);
        const viewableItems = Array.from({ length: to - from + 1 }, (_, i) => ({
            index: from + i, isViewable: true, item: null, key: `${from + i}`,
        }));
        await act(async () => { list.props.onViewableItemsChanged({ viewableItems, changed: viewableItems }); });
    };
    const spyOnScroll = (component: renderer.ReactTestRenderer) => {
        const list = component.root.findByType(FlatList).instance as any;
        list.scrollToIndex = jest.fn();
        return list.scrollToIndex as jest.Mock;
    };

    it('plays the climb once when opened from the rank-up toast', async () => {
        jest.useFakeTimers();
        getLeaderboard.mockResolvedValue(board());

        const component = await renderScreen({ climb: climbParam() });
        const scrollToIndex = spyOnScroll(component);
        // The climb waits until the list says the user's row is on screen.
        expect(component.root.findAllByType(ClimbSlide)).toHaveLength(0);
        await reportVisibleRows(component, 0, 9);
        // Already visible: it plays where it is, with no scrolling.
        expect(scrollToIndex).not.toHaveBeenCalled();

        expect(component.root.findAllByType(ClimbSlide)).toHaveLength(1);
        expect(component.root.findByType(ClimbSlide).props.slots).toBe(4);
        expect(component.root.findAllByType(ClimbGlow)).toHaveLength(1);
        expect(component.root.findByType(ClimbCount).props).toMatchObject({ fromValue: 120, toValue: 190 });
        // Climbing over the promotion line pulses it.
        expect(component.root.findAllByType(LinePulse)).toHaveLength(1);

        // Once played, the board settles; a refresh does not replay it.
        await act(async () => { jest.advanceTimersByTime(5000); });
        expect(component.root.findAllByType(ClimbSlide)).toHaveLength(0);
        await act(async () => { jest.advanceTimersByTime(5000); await Promise.resolve(); });
        await act(async () => { component.unmount(); });
        jest.useRealTimers();
    });

    it('scrolls a row below the fold into view before it climbs (#3436)', async () => {
        jest.useFakeTimers();
        getLeaderboard.mockResolvedValue(board({
            entries: rows(40, 30),
            currentUser: { userId: 'me', rank: 30, points: 0 },
            scope: 'global',
            league: null,
        }));

        const component = await renderScreen({ climb: climbParam({ fromRank: 36, fromPoints: -100, leagueId: null }) });
        const scrollToIndex = spyOnScroll(component);

        await reportVisibleRows(component, 0, 8);
        expect(scrollToIndex).toHaveBeenCalledTimes(1);
        expect(scrollToIndex).toHaveBeenCalledWith({ index: 29, viewPosition: 0.5, animated: true });
        // The test renderer only renders the first window of rows, so the climb is read from the
        // list's extraData, which re-renders its cells when the climb starts.
        const playingClimb = () => component.root.findByType(FlatList).props.extraData;
        expect(playingClimb()).toBeNull();

        // Mid-scroll reports do not aim again.
        await reportVisibleRows(component, 10, 20);
        expect(scrollToIndex).toHaveBeenCalledTimes(1);

        await reportVisibleRows(component, 24, 34);
        expect(playingClimb()).toMatchObject({ toRank: 30, slots: 6 });
        await act(async () => { component.unmount(); });
        jest.useRealTimers();
    });

    it('jumps to the row without animating under reduced motion', async () => {
        const original = AccessibilityInfo.isReduceMotionEnabled;
        AccessibilityInfo.isReduceMotionEnabled = () => Promise.resolve(true);
        getLeaderboard.mockResolvedValue(board({
            entries: rows(40, 30),
            currentUser: { userId: 'me', rank: 30, points: 0 },
            scope: 'global',
            league: null,
        }));

        const component = await renderScreen({ climb: climbParam({ fromRank: 36, fromPoints: -100, leagueId: null }) });
        const scrollToIndex = spyOnScroll(component);
        await reportVisibleRows(component, 0, 8);

        expect(scrollToIndex).toHaveBeenCalledWith({ index: 29, viewPosition: 0.5, animated: false });
        await act(async () => { component.unmount(); });
        AccessibilityInfo.isReduceMotionEnabled = original;
    });

    it('starts the climb anyway if the row is never reported on screen', async () => {
        jest.useFakeTimers();
        getLeaderboard.mockResolvedValue(board());

        const component = await renderScreen({ climb: climbParam() });
        expect(component.root.findAllByType(ClimbSlide)).toHaveLength(0);

        await act(async () => { jest.advanceTimersByTime(CLIMB_SCROLL_FALLBACK_MS); });
        expect(component.root.findAllByType(ClimbSlide)).toHaveLength(1);
        await act(async () => { component.unmount(); });
        jest.useRealTimers();
    });

    it('does not scroll when opened any other way', async () => {
        getLeaderboard.mockResolvedValue(board({ entries: rows(40, 30), currentUser: { userId: 'me', rank: 30, points: 0 } }));

        const component = await renderScreen();
        const scrollToIndex = spyOnScroll(component);
        await reportVisibleRows(component, 0, 8);

        expect(scrollToIndex).not.toHaveBeenCalled();
        await act(async () => { component.unmount(); });
    });

    it('shows the board settled when opened any other way', async () => {
        getLeaderboard.mockResolvedValue(board());

        const component = await renderScreen();

        expect(component.root.findAllByType(ClimbSlide)).toHaveLength(0);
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

        expect(component.root.findAllByType(ClimbSlide)).toHaveLength(0);
        const count = component.root.findByProps({ testID: 'leaderboard-rank-bar-points' });
        expect(count.props).toMatchObject({ fromValue: 20, toValue: 30 });
        await act(async () => { component.unmount(); });
    });

    it('ignores a malformed climb param', async () => {
        getLeaderboard.mockResolvedValue(board());

        const component = await renderScreen({ climb: { fromRank: 'six' } });

        expect(component.root.findAllByType(ClimbSlide)).toHaveLength(0);
        expect(component.root.findAllByType(Text).length).toBeGreaterThan(0);
        await act(async () => { component.unmount(); });
    });
});
