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
 * The Habits dashboard header (#3425): greeting, today ring, and the Pacts button. The companion
 * takes the ring's place once every habit due today is checked in.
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

    const mount = (overrides: Partial<typeof baseProps> = {}) => {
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

    it('keeps the full ring where the companion is switched off', () => {
        const root = mount({ done: 3, isCompanionShown: false });

        expect(root.findAllByType(PixelChameleon)).toHaveLength(0);
        expect(root.findByType(ProgressRing).props.progress).toBe(1);
    });

    it('offers the Pacts view, badged with invites waiting on the user', () => {
        const onPressPacts = jest.fn();
        const root = mount({ onPressPacts, pactInviteCount: 2 } as any);
        const button = root.findAll((node: any) => node.props.testID === 'dashboard-pacts-button' && node.props.onPress)[0];

        expect(button.props.accessibilityLabel).toBe('Pacts, 2 invites need your answer');
        const badge = root.findAll((node: any) => node.props.style === themeHabits.styles.dashboardPactsBadge)[0];
        expect(texts(badge)).toEqual(['2']);
        button.props.onPress();
        expect(onPressPacts).toHaveBeenCalledTimes(1);
    });

    it('shows a handshake on the habit list, for the Pacts view', () => {
        const root = mount({ onPressPacts: jest.fn() } as any);

        expect(root.findAll((node: any) => node.props.testID === 'dashboard-pacts-button-pacts-icon')[0].props.name)
            .toBe('handshake');
    });

    it('shows the Habits icon in the Pacts view and goes back from there, without the invite badge', () => {
        const onPressPacts = jest.fn();
        const root = mount({ onPressPacts, pactInviteCount: 2, isPactsViewShown: true } as any);
        const button = root.findAll((node: any) => node.props.testID === 'dashboard-pacts-button' && node.props.onPress)[0];

        expect(button.props.accessibilityLabel).toBe('Back to habits');
        expect(root.findAll((node: any) => node.props.testID === 'dashboard-pacts-button-habits-icon')[0].props.name)
            .toBe('check-circle');
        expect(root.findAll((node: any) => node.props.style === themeHabits.styles.dashboardPactsBadge)).toHaveLength(0);
        button.props.onPress();
        expect(onPressPacts).toHaveBeenCalledTimes(1);
    });

    it('leaves the Pacts button out where pacts are off, and unbadged with nothing to answer', () => {
        expect(mount().findAll((node: any) => node.props.testID === 'dashboard-pacts-button')).toHaveLength(0);

        act(() => component.unmount());
        const root = mount({ onPressPacts: jest.fn() } as any);
        const button = root.findAll((node: any) => node.props.testID === 'dashboard-pacts-button' && node.props.onPress)[0];
        expect(button.props.accessibilityLabel).toBe('Pacts');
        expect(root.findAll((node: any) => node.props.style === themeHabits.styles.dashboardPactsBadge)).toHaveLength(0);
    });

    it('has every string in all three locales, and never calls the companion a buddy (#3289)', () => {
        ['en-us', 'es', 'fr-ca'].forEach((locale) => {
            [
                'dashboardCompanionLabel', 'dashboardCompanionHint', 'dashboardTodayLabel', 'widget.nothingDue',
                'pactsButtonAccessibility', 'pactsButtonAccessibilityWithInvites', 'dashboardAllDone',
            ].forEach((key) => {
                const fullKey = `pages.habits.${key}`;
                const value = translator(locale, fullKey, {
                    stageName: 'X', done: 1, total: 2, count: 2,
                });
                expect(value).not.toContain(fullKey);
                expect(value).not.toMatch(/buddy|compañero|\{/i);
            });
        });
    });
});
