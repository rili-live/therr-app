import 'react-native';
import React from 'react';
import { Text } from 'react-native';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

import {
    it, describe, expect, jest, beforeEach, afterEach,
} from '@jest/globals';

import HabitsDashboardHeader from '../../main/components/Habits/HabitsDashboardHeader';
import PixelChameleon from '../../main/components/HabitCompanion/PixelChameleon';
import ProgressRing from '../../main/components/Motion/ProgressRing';
import { buildStyles } from '../../main/styles/habits';
import translator from '../../main/utilities/translator';

/**
 * The Habits dashboard header (#3425): greeting and today ring. The companion
 * takes the ring's place once every habit due today is checked in. Under the greeting, the streak
 * and league line that replaced the progress card (#3445).
 */

const themeHabits = buildStyles('light') as any;
const baseProps = {
    greeting: 'Good morning!',
    done: 1,
    total: 3,
    isCompanionShown: true,
    achievements: {},
    accountCreatedAt: '2026-01-01T00:00:00.000Z',
    hopSignal: 0,
    danceSignal: 0,
    onPressCompanion: jest.fn() as any,
    themeHabits,
    translate: (key: string, params?: any) => translator('en-us', key, params),
};

describe('HabitsDashboardHeader', () => {
    let component: renderer.ReactTestRenderer;

    beforeEach(() => {
        jest.useFakeTimers();
        baseProps.onPressCompanion.mockClear();
    });

    afterEach(() => {
        act(() => component.unmount());
        jest.useRealTimers();
    });

    const mount = (overrides: Partial<React.ComponentProps<typeof HabitsDashboardHeader>> = {}) => {
        act(() => {
            component = renderer.create(<HabitsDashboardHeader {...baseProps} {...overrides} />);
        });
        return component.root;
    };
    const texts = (root: any) => root.findAllByType(Text).map((node: any) => node.props.children);

    it('shows today\'s count in the ring and reads it out as progress', () => {
        const root = mount();

        expect(root.findByType(ProgressRing).props.progress).toBeCloseTo(1 / 3);
        expect(texts(root)).toEqual(['Good morning!', '1/3']);
        const bar = root.findAll((node: any) => node.props.accessibilityRole === 'progressbar')[0];
        expect(bar.props.accessibilityLabel).toBe('1 of 3 habits done today');
        expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 3, now: 1 });
    });

    it('leaves the companion out while habits are still to do', () => {
        // The ring is the status until the day is done; the companion is the reward for finishing.
        expect(mount().findAllByType(PixelChameleon)).toHaveLength(0);
    });

    it('hides the ring when nothing is due, and the companion does not celebrate "0 of 0"', () => {
        const root = mount({ done: 0, total: 0 });

        expect(root.findAllByType(ProgressRing)).toHaveLength(0);
        expect(root.findAllByType(PixelChameleon)).toHaveLength(0);
        expect(texts(root)).toEqual(['Good morning!']);
    });

    it('puts the happy companion in the ring\'s place once the day is done', () => {
        const root = mount({ done: 3 });

        expect(root.findAllByType(ProgressRing)).toHaveLength(0);
        expect(root.findByType(PixelChameleon).props.expression).toBe('happy');
    });

    it('gives the ring its place back if the last check-in is rolled back', () => {
        mount({ done: 3 });
        act(() => component.update(<HabitsDashboardHeader {...baseProps} done={2} />));

        expect(component.root.findAllByType(PixelChameleon)).toHaveLength(0);
        expect(component.root.findByType(ProgressRing).props.progress).toBeCloseTo(2 / 3);
    });

    it('dances in on the last check-in', () => {
        // Mounted by the check-in that finished the day, with that check-in's signals.
        expect(mount({ done: 3, danceSignal: 1 }).findByType(PixelChameleon).props.danceSignal).toBe(1);
    });

    it('opens Achievements instead of recolouring the sprite', () => {
        const root = mount({ done: 3 });
        const outer = root.findAll((node: any) => node.props.accessibilityHint === 'Opens your achievements' && node.props.onPress)[0];

        outer.props.onPress();
        expect(baseProps.onPressCompanion).toHaveBeenCalledTimes(1);
        // The sprite's own button must not take the touch or appear as a second control.
        const shield = root.findAll((node: any) => node.props.importantForAccessibility === 'no-hide-descendants')[0];
        expect(shield.props.pointerEvents).toBe('none');
        expect(shield.findAllByType(PixelChameleon)).toHaveLength(1);
    });

    it('shows the companion at its current growth stage', () => {
        expect(mount({ done: 3 }).findByType(PixelChameleon).props.stageId).toBe('egg');
    });

    // Regression: the header dated the companion from the Therr account's creation, so a years-old
    // account that had just joined Friends with Habits saw a more grown-up buddy than it had earned.
    it('dates the companion from joining this app, not from the account\'s creation', () => {
        const achievements = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`a${i}`, {
            id: `a${i}`, achievementClass: 'habitBuilder', completedAt: '2026-01-02T00:00:00.000Z',
        }]));
        const joined = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
        const root = mount({
            done: 3,
            achievements,
            accountCreatedAt: '2020-09-30T00:00:00.000Z',
            brandMemberships: [{ brand: 'habits', firstSeenAt: joined }],
        });

        // 30 achievements but 10 days: held at the juvenile stage by the 30-day floor.
        expect(root.findByType(PixelChameleon).props.stageId).toBe('juvenile');
    });

    it('keeps the full ring where the companion is switched off', () => {
        const root = mount({ done: 3, isCompanionShown: false });

        expect(root.findAllByType(PixelChameleon)).toHaveLength(0);
        expect(root.findByType(ProgressRing).props.progress).toBe(1);
    });

    it('holds only the greeting and the ring: no Pacts button, which lives in the drawer and under the list', () => {
        const root = mount({ onPressPacts: jest.fn(), pactInviteCount: 2 } as any);

        expect(root.findAll((node: any) => node.props.testID === 'dashboard-pacts-button')).toHaveLength(0);
    });

    describe('progress line under the greeting (#3445)', () => {
        const part = (root: any, testID: string) => root.findAll(
            (node: any) => node.props.testID === testID && typeof node.props.onPress === 'function',
        )[0];
        const line = (root: any) => root.findAll(
            (node: any) => node.props.testID === 'dashboard-progress-line' && typeof node.type === 'string',
        );
        // The flame is a font icon, drawn through `Text` too; the words are the string children.
        const words = (node: any) => texts(node).filter((child: any) => typeof child === 'string' && child.length > 1);
        const leagueProps = {
            leaderboardLabel: '#2 Jade League',
            leaderboardAccessibilityLabel: '#2 in Jade League. 340 XP · See the leaderboard',
            onPressLeaderboard: jest.fn(),
        };

        it('shows the streak and the league rank, each opening its own screen', () => {
            const onPressStreak = jest.fn();
            const onPressLeaderboard = jest.fn();
            const root = mount({
                streakDays: 63, onPressStreak, ...leagueProps, onPressLeaderboard,
            } as any);

            const streak = part(root, 'dashboard-progress-line-streak');
            const league = part(root, 'dashboard-progress-line-leaderboard');
            expect(words(streak)).toEqual(['63-day streak']);
            expect(words(league)).toEqual(['#2 Jade League']);
            expect(streak.props.accessibilityRole).toBe('button');
            expect(streak.props.accessibilityLabel).toBe('Overall streak: 63 days');
            expect(streak.props.accessibilityHint).toBe('Opens your streak calendar and streak freezes');
            expect(league.props.accessibilityLabel).toBe('#2 in Jade League. 340 XP · See the leaderboard');

            streak.props.onPress();
            league.props.onPress();
            expect(onPressStreak).toHaveBeenCalledTimes(1);
            expect(onPressLeaderboard).toHaveBeenCalledTimes(1);
        });

        it('gives each half a touch target of at least 44dp', () => {
            const root = mount({ streakDays: 3, onPressStreak: jest.fn(), ...leagueProps } as any);
            const lineHeight = themeHabits.styles.dashboardProgressLineStreak.fontSize * 1.2;

            ['dashboard-progress-line-streak', 'dashboard-progress-line-leaderboard'].forEach((testID) => {
                const { hitSlop } = part(root, testID).props;
                expect(lineHeight + hitSlop.top + hitSlop.bottom).toBeGreaterThanOrEqual(44);
            });
        });

        it('on two lines: a tap on the streak never lands on the leaderboard, and both keep 44dp', () => {
            const root = mount({ streakDays: 0, onPressStreak: jest.fn(), ...leagueProps } as any);
            const layoutLeaderboard = (y: number) => act(() => {
                root.findAll((node: any) => node.props.testID === 'dashboard-progress-line-leaderboard-part'
                    && typeof node.props.onLayout === 'function')[0].props.onLayout({ nativeEvent: { layout: { y } } });
            });
            const slopOf = (testID: string) => part(root, testID).props.hitSlop;
            const lineHeight = themeHabits.styles.dashboardProgressLineStreak.fontSize * 1.2;

            layoutLeaderboard(19);
            const streak = slopOf('dashboard-progress-line-streak');
            const league = slopOf('dashboard-progress-line-leaderboard');
            expect(streak.bottom).toBe(0);
            expect(league.top).toBe(0);
            [streak, league].forEach(({ top, bottom }) => {
                expect(lineHeight + top + bottom).toBeGreaterThanOrEqual(44);
            });

            // Back on one line, e.g. a shorter label: both reach up and down again.
            layoutLeaderboard(0.5);
            expect(slopOf('dashboard-progress-line-streak').bottom).toBeGreaterThan(0);
            expect(slopOf('dashboard-progress-line-leaderboard').top).toBeGreaterThan(0);
        });

        it('no league: shows the streak alone', () => {
            const root = mount({ streakDays: 5, onPressStreak: jest.fn() } as any);

            expect(words(part(root, 'dashboard-progress-line-streak'))).toEqual(['5-day streak']);
            expect(root.findAll((node: any) => node.props.testID === 'dashboard-progress-line-leaderboard')).toHaveLength(0);
            expect(texts(line(root)[0])).not.toContain('·');
        });

        it('zero streak: invites to start one instead of reporting "0-day streak"', () => {
            const root = mount({ streakDays: 0, onPressStreak: jest.fn() } as any);
            const streak = part(root, 'dashboard-progress-line-streak');

            expect(words(streak)).toEqual(['Check in today to start your streak']);
            expect(streak.props.accessibilityLabel).toBe('Check in today to start your streak');
            expect(JSON.stringify(texts(root))).not.toContain('0-day');
        });

        it('loading: renders nothing rather than a "0" that changes a moment later', () => {
            // The dashboard passes null until the daily streak summary has loaded, and with no habits.
            expect(line(mount({ streakDays: null, ...leagueProps } as any))).toHaveLength(0);
            act(() => component.unmount());
            expect(line(mount({ ...leagueProps } as any))).toHaveLength(0);
        });

        it('200% font scale: wraps instead of truncating, and leaves the system scale uncapped', () => {
            const root = mount({ streakDays: 63, onPressStreak: jest.fn(), ...leagueProps } as any);
            const [row] = line(root);

            expect(row.props.style.flexWrap).toBe('wrap');
            row.findAllByType(Text).forEach((node: any) => {
                expect(node.props.numberOfLines).toBeUndefined();
                expect(node.props.adjustsFontSizeToFit).toBeUndefined();
                expect(node.props.maxFontSizeMultiplier).toBeUndefined();
            });
            // The separator travels with the league half, so a wrapped line never starts with "·".
            const league = part(root, 'dashboard-progress-line-leaderboard');
            const leagueGroup = row.findAll((node: any) => node.props.style === themeHabits.styles.dashboardProgressLinePart
                && node.findAll((child: any) => child === league).length > 0)[0];
            expect(texts(leagueGroup)).toContain('·');
        });

        it('stays under "All done today!" when the companion takes the ring\'s place', () => {
            const root = mount({
                greeting: 'All done today!', done: 3, streakDays: 64, onPressStreak: jest.fn(), ...leagueProps,
            } as any);

            expect(root.findAllByType(PixelChameleon)).toHaveLength(1);
            const column = root.findAll((node: any) => node.props.style === themeHabits.styles.dashboardHeaderGreeting)[0];
            expect(texts(column)[0]).toBe('All done today!');
            expect(line(column)).toHaveLength(1);
        });

        it.each(['dark', 'retro'])('draws every part of the line in the %s theme', (themeName) => {
            const themed = buildStyles(themeName as any) as any;
            [
                'dashboardProgressLine', 'dashboardProgressLineStreak', 'dashboardProgressLineFlame',
                'dashboardProgressLineLeague', 'dashboardProgressLineSeparator', 'dashboardProgressLineText',
            ].forEach((key) => expect(themed.styles[key]).toBeDefined());
            expect(themed.styles.dashboardProgressLineStreak.color).not.toBe(themed.styles.dashboardProgressLineText.color);
        });
    });

    it('has every string in all three locales, and never calls the companion a buddy (#3289)', () => {
        ['en-us', 'es', 'fr-ca'].forEach((locale) => {
            [
                'dashboardCompanionLabel', 'dashboardCompanionHint', 'dashboardTodayLabel', 'widget.nothingDue',
                'dashboardAllDone',
                'dashboardStreakLine', 'dashboardLeagueLine', 'overallStreakAccessibility', 'overallStreakHint',
                'widget.streakStart',
            ].forEach((key) => {
                const fullKey = `pages.habits.${key}`;
                const value = translator(locale, fullKey, {
                    stageName: 'X', done: 1, total: 2, count: 2, rank: 2, league: 'X',
                });
                expect(value).not.toContain(fullKey);
                expect(value).not.toMatch(/buddy|compañero|\{/i);
            });
        });
    });
});
