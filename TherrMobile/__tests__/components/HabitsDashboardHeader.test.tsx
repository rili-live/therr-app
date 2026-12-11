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

/** The Habits dashboard header (#3425): companion, greeting and today ring. */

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

    it('hides the ring when nothing is due, and the companion is not celebrating "0 of 0"', () => {
        const root = mount({ done: 0, total: 0 });

        expect(root.findAllByType(ProgressRing)).toHaveLength(0);
        expect(texts(root)).toEqual(['Good morning!']);
        expect(root.findByType(PixelChameleon).props.expression).toBe('neutral');
    });

    it('is happy for as long as the day is done, and not after a rollback', () => {
        const root = mount({ done: 3 });
        expect(root.findByType(PixelChameleon).props.expression).toBe('happy');

        act(() => component.update(<HabitsDashboardHeader {...baseProps} done={2} />));
        expect(component.root.findByType(PixelChameleon).props.expression).toBe('neutral');
    });

    it('opens Achievements instead of recolouring the sprite', () => {
        const root = mount();
        const outer = root.findAll((node: any) => node.props.accessibilityHint === 'Opens your achievements' && node.props.onPress)[0];

        outer.props.onPress();
        expect(baseProps.onPressCompanion).toHaveBeenCalledTimes(1);
        // The sprite's own button must not take the touch or appear as a second control.
        const shield = root.findAll((node: any) => node.props.importantForAccessibility === 'no-hide-descendants')[0];
        expect(shield.props.pointerEvents).toBe('none');
        expect(shield.findAllByType(PixelChameleon)).toHaveLength(1);
    });

    it('shows the companion at its current growth stage', () => {
        expect(mount().findByType(PixelChameleon).props.stageId).toBe('egg');
    });

    it('puts the companion at the right edge, after the ring', () => {
        const order = mount().findAll((node: any) => node.type === ProgressRing || node.type === PixelChameleon);

        expect(order.map((node: any) => node.type)).toEqual([ProgressRing, PixelChameleon]);
    });

    it('leaves the companion out where Achievements is not available', () => {
        expect(mount({ isCompanionShown: false }).findAllByType(PixelChameleon)).toHaveLength(0);
    });

    it('has every string in all three locales, and never calls the companion a buddy (#3289)', () => {
        ['en-us', 'es', 'fr-ca'].forEach((locale) => {
            ['dashboardCompanionLabel', 'dashboardCompanionHint', 'dashboardTodayLabel', 'widget.nothingDue'].forEach((key) => {
                const fullKey = `pages.habits.${key}`;
                const value = translator(locale, fullKey, { stageName: 'X', done: 1, total: 2 });
                expect(value).not.toContain(fullKey);
                expect(value).not.toMatch(/buddy|compañero|\{/i);
            });
        });
    });
});
