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
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AccessibilityInfo, Platform } from 'react-native';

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
    details: {
        id: 'user-1',
        createdAt: daysAgo(ageDays),
        brandVariations: [{ brand: 'habits', firstSeenAt: daysAgo(ageDays), lastSeenAt: daysAgo(0), isActive: true }],
    },
    settings: { locale: 'en-us' },
}) as any;

const buildNavigation = () => {
    const focusListeners: Array<() => void> = [];
    return {
        setOptions: jest.fn(),
        navigate: jest.fn(),
        addListener: jest.fn((event: string, listener: () => void) => {
            if (event === 'focus') focusListeners.push(listener);
            return () => { focusListeners.splice(focusListeners.indexOf(listener), 1); };
        }),
        focus: () => focusListeners.forEach((listener) => listener()),
    };
};

const render = (user: any) => {
    const navigation = buildNavigation();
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
        // createdAt and this app's first-seen date are present, so no backfill fetch.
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

    it('opens Buddy Quest from the button under the toys', () => {
        const { tree, navigation } = render(buildUser(5, 10));
        pressButton(tree, 'Play Buddy Quest');
        expect(navigation.navigate).toHaveBeenCalledWith('BuddyQuest');
        act(() => tree.unmount());
    });

    // Regression: "days together" counted from the account's creation, so a Therr account from
    // years back that joined Friends with Habits weeks ago showed 2,000+ days together.
    it('counts days together from joining this app, not from the account\'s creation', () => {
        const user = buildUser(5, 10);
        user.details.createdAt = daysAgo(2275);
        user.details.brandVariations = [
            { brand: 'therr', firstSeenAt: daysAgo(2275), lastSeenAt: daysAgo(3), isActive: true },
            { brand: 'habits', firstSeenAt: daysAgo(10), lastSeenAt: daysAgo(0), isActive: true },
        ];
        const { tree, getMe } = render(user);
        expect(getMe).not.toHaveBeenCalled();
        expect(tree.root.findAll((node) => node.props.accessibilityLabel === '10 Days together').length).toBeGreaterThan(0);
        expect(allText(tree)).toContain('Days together: 10 / 30');
        act(() => tree.unmount());
    });

    it('fetches the account again when this app\'s first-seen date is missing', () => {
        const user = buildUser(5, 10);
        delete user.details.brandVariations;
        const { tree, getMe } = render(user);
        expect(getMe).toHaveBeenCalled();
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

describe('HabitBuddy treat counter', () => {
    const storageKey = 'therr:habitBuddy:treatsGiven:user-1';
    const treatsShown = (tree: renderer.ReactTestRenderer) => tree.root
        .findAll((node) => typeof node.props.accessibilityLabel === 'string' && node.props.accessibilityLabel.endsWith(' Treats given'))[0]
        .props.accessibilityLabel.replace(' Treats given', '');
    const flush = async () => {
        for (let i = 0; i < 5; i += 1) {
            await act(async () => { await Promise.resolve(); });
        }
    };

    beforeEach(async () => {
        await AsyncStorage.clear();
    });

    it('shows the stored count once it loads', async () => {
        await AsyncStorage.setItem(storageKey, '5');
        const { tree } = render(buildUser(5, 10));
        await flush();
        expect(treatsShown(tree)).toBe('5');
        act(() => tree.unmount());
    });

    // Regression (#3306): a treat tapped before the stored count loaded saved 1 over the total.
    it('keeps a treat tapped before the stored count loads', async () => {
        await AsyncStorage.setItem(storageKey, '5');
        const { tree } = render(buildUser(5, 10));
        pressButton(tree, 'Give a treat');
        await flush();
        expect(treatsShown(tree)).toBe('6');
        expect(await AsyncStorage.getItem(storageKey)).toBe('6');
        act(() => tree.unmount());
    });

    it('never carries one account\'s treats into another\'s count', async () => {
        await AsyncStorage.setItem(storageKey, '5');
        const { tree } = render(buildUser(5, 10));
        await flush();
        const other = { ...buildUser(5, 10), details: { id: 'user-2', createdAt: daysAgo(10) } };
        act(() => {
            tree.update(
                <HabitBuddy navigation={{ setOptions: jest.fn(), navigate: jest.fn() }} user={other}
                    getMe={jest.fn(() => Promise.resolve())} getMyAchievements={jest.fn(() => Promise.resolve())} />,
            );
        });
        await flush();
        expect(treatsShown(tree)).toBe('0');
        expect(await AsyncStorage.getItem('therr:habitBuddy:treatsGiven:user-2')).toBeNull();
        act(() => tree.unmount());
    });
});

describe('HabitBuddy reaction announcements', () => {
    const originalOS = Platform.OS;
    afterEach(() => {
        Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOS });
        jest.restoreAllMocks();
    });

    // Regression (#3307): Android's live region already reads the bubble; announcing it too doubled it.
    it.each([
        ['android', 0],
        ['ios', 1],
    ])('on %s announces a reaction %i time(s) explicitly', (os, times) => {
        Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        // The preset's AccessibilityInfo is already a shared jest.fn, so drop calls from earlier tests.
        announce.mockClear();
        const { tree } = render(buildUser(5, 10));
        pressButton(tree, 'Give a treat');
        expect(announce).toHaveBeenCalledTimes(times as number);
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

describe('HabitBuddy quest high score', () => {
    const recordsKey = 'therr:habitBuddy:questRecords:user-1';
    const flush = async () => {
        for (let i = 0; i < 5; i += 1) {
            await act(async () => { await Promise.resolve(); });
        }
    };
    const record = (score: number) => ({ score, durationMs: 60000, enemiesDefeated: 2, at: daysAgo(1) });

    beforeEach(async () => {
        await AsyncStorage.clear();
    });

    it('invites a first win when there is no high score yet', async () => {
        const { tree } = render(buildUser(5, 10));
        await flush();
        expect(allText(tree)).toContain('Win a run to set your high score');
        act(() => tree.unmount());
    });

    it('shows the best score and the win count under the game button', async () => {
        await AsyncStorage.setItem(recordsKey, JSON.stringify({ top: [record(800), record(1240)], wins: 3 }));
        const { tree } = render(buildUser(5, 10));
        await flush();
        expect(allText(tree)).toContain('High score: 1240 · Wins: 3');
        act(() => tree.unmount());
    });

    it('picks up a high score set in the game when the page regains focus', async () => {
        const { tree, navigation } = render(buildUser(5, 10));
        await flush();
        await AsyncStorage.setItem(recordsKey, JSON.stringify({ top: [record(950)], wins: 1 }));
        act(() => { (navigation as any).focus(); });
        await flush();
        expect(allText(tree)).toContain('High score: 950 · Wins: 1');
        act(() => tree.unmount());
        expect(navigation.addListener).toHaveBeenCalledWith('focus', expect.any(Function));
    });

    it('has the high score strings in every locale', () => {
        ['en-us', 'es', 'fr-ca'].forEach((locale) => {
            const dictionary = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'main', 'locales', locale, 'dictionary.json'), 'utf8'));
            expect(dictionary.pages.habitBuddy.quest.record).toContain('{score}');
            expect(dictionary.pages.habitBuddy.quest.record).toContain('{wins}');
            expect(dictionary.pages.habitBuddy.quest.noWins).toEqual(expect.any(String));
        });
    });
});
