import 'react-native';
import React from 'react';
// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';
// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect, beforeEach, afterEach, jest } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import { COMPANION_SPRITES, getHappyRows } from '../../main/components/HabitCompanion/sprites';
import { COMPANION_STAGES } from '../../main/utilities/companionGrowth';
import {
    COMPANION_JINGLE_COUNT,
    getCompanionJingleDurationMs,
} from '../../main/utilities/rewardFeedback';
// jest.mock calls below are hoisted above these imports by babel-jest.
import { HabitBuddy } from '../../main/routes/HabitBuddy';

jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => () => null);
jest.mock('../../main/components/BaseStatusBar', () => () => null);
// Brand selection is a niche-branch concern; the screen itself is brand-agnostic.
jest.mock('../../main/config/brandConfig', () => ({ CURRENT_BRAND_VARIATION: 'habits' }));

/**
 * The Habit Buddy screen: the buddy's stage and growth path render, and the toys (a treat,
 * a jingle) react — a smile, a speech bubble, a treat counter — without touching growth.
 */

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
const completed = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [
    `a${i}`,
    { id: `a${i}`, achievementClass: 'habitBuilder', completedAt: daysAgo(1) },
]));

const buildUser = (achievementCount: number, ageDays: number) => ({
    achievements: completed(achievementCount),
    details: { id: 'user-1', createdAt: daysAgo(ageDays) },
    settings: { locale: 'en-us' },
}) as any;

const render = (user: any) => {
    const navigation = { setOptions: jest.fn(), navigate: jest.fn() };
    const getMyAchievements = jest.fn(() => Promise.resolve());
    const getMe = jest.fn(() => Promise.resolve());
    let tree: renderer.ReactTestRenderer;
    act(() => {
        tree = renderer.create(
            <HabitBuddy navigation={navigation} user={user} getMe={getMe} getMyAchievements={getMyAchievements} />,
        );
    });
    return { tree: tree!, navigation, getMe, getMyAchievements };
};

const allText = (tree: renderer.ReactTestRenderer) => tree.root
    .findAll((node) => typeof node.props.children === 'string' || typeof node.props.children === 'number')
    .map((node) => String(node.props.children));

const pressButton = (tree: renderer.ReactTestRenderer, label: string) => {
    const button = tree.root.findAll((node) => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
    act(() => { button.props.onPress(); });
};

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
});

describe('HabitBuddy screen', () => {
    it('shows the stage, what the next one needs and the whole growth path', () => {
        const { tree, navigation, getMyAchievements, getMe } = render(buildUser(5, 10));
        const text = allText(tree);
        expect(navigation.setOptions).toHaveBeenCalledWith({ title: 'Habit Buddy' });
        expect(getMyAchievements).toHaveBeenCalled();
        // createdAt is present, so no backfill fetch.
        expect(getMe).not.toHaveBeenCalled();
        expect(text).toContain('Little Climber');
        expect(text).toContain(`Stage 3 of ${COMPANION_STAGES.length}`);
        expect(text).toContain('Achievements: 5 / 12');
        expect(text).toContain('Days together: 10 / 30');
        // Every stage appears on the path, the current one marked "Now".
        expect(text).toContain('Habit Legend');
        expect(text).toContain('Now');
        expect(text).toContain('50 achievements · 365 days together');
        act(() => tree.unmount());
    });

    it('smiles, speaks and counts the treat when given one, then stops smiling', () => {
        const { tree } = render(buildUser(5, 10));
        const isHappy = () => tree.root.findAll((node) => node.props.expression === 'happy').length > 0;
        expect(isHappy()).toBe(false);

        pressButton(tree, 'Give a treat');
        expect(isHappy()).toBe(true);
        const reactions = ['Yum! Thank you!', 'Crunchy! My favorite!', 'Nom nom nom... more please?', 'You always know what I like!'];
        expect(allText(tree).some((t) => reactions.includes(t))).toBe(true);

        act(() => { jest.advanceTimersByTime(5000); });
        expect(isHappy()).toBe(false);
        act(() => tree.unmount());
    });

    it('dances to a jingle and walks to the next jingle each time', () => {
        const { tree } = render(buildUser(5, 10));
        const danceSignal = () => tree.root.findAll((node) => typeof node.props.danceSignal === 'number')[0].props.danceSignal;
        pressButton(tree, 'Play a jingle');
        expect(danceSignal()).toBe(1);
        pressButton(tree, 'Play a jingle');
        expect(danceSignal()).toBe(2);
        act(() => tree.unmount());
    });

    it('gives the egg its own reactions', () => {
        const { tree, getMe } = render({ achievements: {}, details: { id: 'user-1' }, settings: { locale: 'en-us' } });
        // No createdAt yet → it backfills it.
        expect(getMe).toHaveBeenCalled();
        pressButton(tree, 'Give a treat');
        expect(allText(tree)).toContain('The egg wiggles. Someone in there is hungry!');
        act(() => tree.unmount());
    });
});

describe('habit buddy happy face', () => {
    it('closes the eyes of every hatched stage and leaves the egg alone', () => {
        COMPANION_STAGES.forEach(({ id }) => {
            const rows = COMPANION_SPRITES[id];
            const happy = getHappyRows(rows);
            expect(happy).toHaveLength(rows.length);
            happy.forEach((row) => expect(row).toHaveLength(rows[0].length));
            if (id === 'egg') {
                expect(happy).toEqual([...rows]);
            } else {
                // The open-eye highlight is gone, so the face visibly changed.
                expect(rows.join('')).toContain('WE');
                expect(happy.join('')).not.toContain('WE');
            }
        });
    });
});

describe('habit buddy jingles', () => {
    it('has jingles of a sensible length', () => {
        for (let i = 0; i < COMPANION_JINGLE_COUNT; i += 1) {
            const ms = getCompanionJingleDurationMs(i);
            expect(ms).toBeGreaterThan(800);
            expect(ms).toBeLessThan(3000);
        }
        // Indexes wrap rather than throw.
        expect(getCompanionJingleDurationMs(COMPANION_JINGLE_COUNT)).toBe(getCompanionJingleDurationMs(0));
    });

    it('has every Habit Buddy string in every locale', () => {
        const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'main', 'locales', 'en-us', 'dictionary.json'), 'utf8'));
        ['es', 'fr-ca'].forEach((locale) => {
            const dictionary = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'main', 'locales', locale, 'dictionary.json'), 'utf8'));
            expect(Object.keys(dictionary.pages.habitBuddy.reactions).sort()).toEqual(Object.keys(en.pages.habitBuddy.reactions).sort());
            expect(dictionary.components.headerMenuRight.menuItems.habitBuddy).toEqual(expect.any(String));
        });
    });
});
