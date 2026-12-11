import { Text } from 'react-native';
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
