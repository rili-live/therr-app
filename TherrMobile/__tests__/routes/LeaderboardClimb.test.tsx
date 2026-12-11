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

    const list = (component: renderer.ReactTestRenderer) => component.root.findByType(FlatList);
    const reportVisible = (component: renderer.ReactTestRenderer, indices: number[]) => {
        act(() => {
            list(component).props.onViewableItemsChanged({
                viewableItems: indices.map((index) => ({ index, isViewable: true })),
                changed: [],
            });
        });
    };
    // A row near rank 30 is past the test list's render window, so the plan it hands its cells
    // (`extraData`) says whether the climb is playing.
    const isClimbing = (component: renderer.ReactTestRenderer) => !!list(component).props.extraData;
    const spyScroll = (component: renderer.ReactTestRenderer) => {
        const instance: any = list(component).instance;
        instance.scrollToIndex = jest.fn();
        return instance.scrollToIndex as jest.Mock;
    };

    beforeEach(() => {
        getLeaderboard.mockReset();
    });

    describe('bringing the row on screen first (#3436)', () => {
        // A row around rank 30, below the first screenful.
        const farBoard = () => board({
            entries: rows(40, 30),
            currentUser: { userId: 'me', rank: 30, points: 190 },
        });

        it('scrolls a row below the fold to the middle, and plays only once it is in view', async () => {
            getLeaderboard.mockResolvedValue(farBoard());
            const component = await renderScreen({ climb: climbParam({ fromRank: 34 }) });
            const scrollToIndex = spyScroll(component);

            reportVisible(component, [0, 1, 2, 3, 4, 5, 6, 7]);
            expect(scrollToIndex).toHaveBeenCalledWith({ index: 29, viewPosition: 0.5, animated: true });
            expect(isClimbing(component)).toBe(false);

            reportVisible(component, [25, 26, 27, 28, 29, 30, 31, 32]);
            expect(isClimbing(component)).toBe(true);
            expect(scrollToIndex).toHaveBeenCalledTimes(1);
            await act(async () => { component.unmount(); });
        });

        it('does not scroll for a row already on screen', async () => {
            getLeaderboard.mockResolvedValue(board());
            const component = await renderScreen({ climb: climbParam() });
            const scrollToIndex = spyScroll(component);

            reportVisible(component, [0, 1, 2, 3, 4]);

            expect(scrollToIndex).not.toHaveBeenCalled();
            expect(component.root.findAllByType(ClimbSlide)).toHaveLength(1);
            await act(async () => { component.unmount(); });
        });

        it('does not scroll when the board was opened any other way', async () => {
            getLeaderboard.mockResolvedValue(farBoard());
            const component = await renderScreen();
            const scrollToIndex = spyScroll(component);

            reportVisible(component, [0, 1, 2, 3, 4, 5, 6, 7]);

            expect(scrollToIndex).not.toHaveBeenCalled();
            await act(async () => { component.unmount(); });
        });

        it('jumps without animation under reduced motion, and still plays', async () => {
            // Replaced and put back by hand: the jest setup's own mock would lose its implementation
            // to a spy's mockRestore, and every later test would crash on it.
            const original = AccessibilityInfo.isReduceMotionEnabled;
            (AccessibilityInfo as any).isReduceMotionEnabled = jest.fn(() => Promise.resolve(true));
            getLeaderboard.mockResolvedValue(farBoard());
            const component = await renderScreen({ climb: climbParam({ fromRank: 34 }) });
            const scrollToIndex = spyScroll(component);

            reportVisible(component, [0, 1, 2]);
            expect(scrollToIndex).toHaveBeenCalledWith({ index: 29, viewPosition: 0.5, animated: false });
            reportVisible(component, [28, 29, 30]);
            expect(isClimbing(component)).toBe(true);

            await act(async () => { component.unmount(); });
            (AccessibilityInfo as any).isReduceMotionEnabled = original;
        });

        it('plays anyway if the list never reports its row', async () => {
            jest.useFakeTimers();
            getLeaderboard.mockResolvedValue(farBoard());
            const component = await renderScreen({ climb: climbParam({ fromRank: 34 }) });

            expect(isClimbing(component)).toBe(false);
            await act(async () => { jest.advanceTimersByTime(1500); });
            expect(isClimbing(component)).toBe(true);

            await act(async () => { component.unmount(); });
            jest.useRealTimers();
        });
    });

    it('plays the climb once when opened from the rank-up toast', async () => {
        jest.useFakeTimers();
        getLeaderboard.mockResolvedValue(board());

        const component = await renderScreen({ climb: climbParam() });
        // The list reports the row on screen after its first layout; that is what starts it.
        reportVisible(component, [0, 1, 2, 3, 4]);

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
