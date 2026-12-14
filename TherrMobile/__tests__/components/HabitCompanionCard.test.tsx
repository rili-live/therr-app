import 'react-native';
import React from 'react';
// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';
// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect, beforeEach, afterEach } from '@jest/globals';
import { BrandVariations } from 'therr-js-utilities/constants';
import { Path } from 'react-native-svg';
import HabitCompanionCard from '../../main/components/HabitCompanion/HabitCompanionCard';
import { COMPANION_STAGES } from '../../main/utilities/companionGrowth';
import { buildStyles as buildAchievementStyles } from '../../main/styles/achievements';
import translator from '../../main/utilities/translator';

/**
 * Renders the habit companion card the way the Achievements screen does and checks what a
 * user sees: the stage name, what the next stage needs, and that tapping the chameleon
 * recolors it.
 */

const themeAchievements = buildAchievementStyles();
const translate = (key: string, params?: any) => translator('en-us', key, params);
const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
const completed = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [
    `a${i}`,
    { id: `a${i}`, achievementClass: 'habitBuilder', completedAt: daysAgo(1) },
]));

const render = (achievementCount: number, ageDays: number, onPress?: () => void) => {
    let tree: renderer.ReactTestRenderer;
    act(() => {
        tree = renderer.create(
            <HabitCompanionCard
                achievements={completed(achievementCount)}
                accountCreatedAt={daysAgo(ageDays)}
                brandVariation={BrandVariations.HABITS}
                themeAchievements={themeAchievements}
                translate={translate}
                onPress={onPress}
            />,
        );
    });
    return tree!;
};

const findButtons = (tree: renderer.ReactTestRenderer) => tree.root
    .findAll((node) => node.props.accessibilityRole === 'button' && typeof node.props.onPress === 'function');

const allText = (tree: renderer.ReactTestRenderer) => tree.root
    .findAll((node) => typeof node.props.children === 'string')
    .map((node) => node.props.children as string);

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
});

describe('HabitCompanionCard', () => {
    it('shows an egg and what it takes to hatch for a brand-new account', () => {
        const tree = render(0, 0);
        const text = allText(tree);
        expect(text).toContain('Egg');
        expect(text).toContain(`Stage 1 of ${COMPANION_STAGES.length}`);
        expect(text).toContain('Next: Hatchling');
        expect(text).toContain('Achievements: 0 / 1');
        // Hatching has no age floor, so no days requirement is shown.
        expect(text.some((t) => t.startsWith('Days together'))).toBe(false);
        act(() => tree.unmount());
    });

    it('shows both requirements once the next stage has an age floor', () => {
        const tree = render(2, 3);
        const text = allText(tree);
        expect(text).toContain('Hatchling');
        expect(text).toContain('Next: Little Climber');
        expect(text).toContain('Achievements: 2 / 4');
        expect(text).toContain('Days together: 3 / 7');
        act(() => tree.unmount());
    });

    it('drops the requirements at the final stage', () => {
        const final = COMPANION_STAGES[COMPANION_STAGES.length - 1];
        const tree = render(final.minAchievements, final.minAccountAgeDays + 1);
        const text = allText(tree);
        expect(text).toContain('Habit Legend');
        expect(text).toContain(translate('components.habitCompanion.fullyGrown'));
        expect(text.some((t) => t.startsWith('Next:'))).toBe(false);
        act(() => tree.unmount());
    });

    it('keeps a Change Champion growing toward the next stage', () => {
        const champion = COMPANION_STAGES.find((s) => s.id === 'champion')!;
        const tree = render(champion.minAchievements, champion.minAccountAgeDays + 1);
        const text = allText(tree);
        expect(text).toContain('Change Champion');
        expect(text).toContain('Next: Trailblazer');
        expect(text).not.toContain(translate('components.habitCompanion.fullyGrown'));
        act(() => tree.unmount());
    });

    it('changes color when the chameleon is tapped', () => {
        const tree = render(1, 1);
        const bodyColors = () => tree.root.findAllByType(Path).map((p) => p.props.fill).sort().join(',');
        const before = bodyColors();
        act(() => {
            // The sprite is the card's only button.
            findButtons(tree)[0].props.onPress();
        });
        expect(bodyColors()).not.toBe(before);
        act(() => tree.unmount());
    });

    it('makes the whole card one button that calls onPress when given one', () => {
        const onPress = jest.fn();
        const tree = render(1, 1, onPress);
        const bodyColors = () => tree.root.findAllByType(Path).map((p) => p.props.fill).sort().join(',');
        const before = bodyColors();
        // The sprite gives up its own button so screen readers meet a single control.
        const buttons = findButtons(tree).filter((node, i, all) => all.findIndex((n) => n.props.onPress === node.props.onPress) === i);
        expect(buttons).toHaveLength(1);
        expect(buttons[0].props.accessibilityHint).toBe(translate('components.habitCompanion.openHint'));
        act(() => {
            buttons[0].props.onPress();
        });
        expect(onPress).toHaveBeenCalledTimes(1);
        // Navigating, not recoloring.
        expect(bodyColors()).toBe(before);
        act(() => tree.unmount());
    });
});
