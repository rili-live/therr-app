import 'react-native';
import React from 'react';
// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';
// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect, beforeEach, afterEach, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
// jest.mock calls below are hoisted above these imports by babel-jest.
import { BuddyQuest } from '../../main/routes/BuddyQuest';
import BuddyQuestService from '../../main/utilities/BuddyQuestService';
import { getQuestRecords } from '../../main/utilities/buddyQuestScores';
import { logEvent } from '@react-native-firebase/analytics';

jest.mock('../../main/components/BaseStatusBar', () => () => null);
jest.mock('@react-native-firebase/analytics', () => ({
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../main/config/brandConfig', () => ({ CURRENT_BRAND_VARIATION: 'habits' }));
jest.mock('../../main/utilities/BuddyQuestService', () => ({
    __esModule: true,
    default: { completeQuest: jest.fn() },
}));
// A tiny fixed map instead of a random one: the buddy (A) starts boxed in by three chests and
// the Great Branch (B), so a game is four presses and a step.
//
//   #####
//   ##C##
//   #CAB#
//   ##C##
//   #####
jest.mock('../../main/routes/BuddyQuest/level', () => {
    const actual: any = jest.requireActual('../../main/routes/BuddyQuest/level');
    const rows = ['#####', '##C##', '#CAB#', '##C##', '#####'];
    return {
        ...actual,
        generateQuestLevel: (seed: number) => {
            const chests: any[] = [];
            const tiles = rows.map((row, y) => row.split('').map((char, x) => {
                if (char === 'C') chests.push({ id: chests.length + 1, x, y, relicIndex: chests.length, isOpen: false });
                return char === '#' ? 'wall' : 'floor';
            }));
            return {
                seed,
                width: 5,
                height: 5,
                tiles,
                start: { x: 2, y: 2 },
                goal: { x: 3, y: 2 },
                chests,
                enemies: [],
                relics: ['focusFeather', 'gritStone', 'sparkSeed'],
                biome: 'meadow',
            };
        },
    };
});

/**
 * Buddy Quest's screen: it starts behind a ready card, plays with the D-pad and buttons,
 * and a win shows the score, keeps a local high score and reports the win for the day's bonus
 * point.
 */

const completeQuest = BuddyQuestService.completeQuest as unknown as jest.Mock<any>;
const logged = logEvent as unknown as jest.Mock<any>;
const eventsNamed = (name: string) => logged.mock.calls.filter((call) => call[1] === name).map((call) => call[2] as any);

const user = {
    achievements: {},
    details: { id: 'user-1', createdAt: new Date(Date.now() - (3 * 24 * 60 * 60 * 1000)).toISOString() },
    settings: { locale: 'en-us' },
} as any;

const mounted: renderer.ReactTestRenderer[] = [];

const render = async () => {
    const navigation = {
        setOptions: jest.fn(), navigate: jest.fn(), goBack: jest.fn(), addListener: jest.fn(() => jest.fn()),
    };
    let tree: renderer.ReactTestRenderer;
    // Async, so the stored high scores and the reduce-motion query settle inside act.
    await act(async () => {
        tree = renderer.create(<BuddyQuest navigation={navigation} user={user} />);
    });
    mounted.push(tree!);
    // The board measures itself before it draws.
    const boardArea = tree!.root.findAll((node) => typeof node.props.onLayout === 'function')[0];
    act(() => {
        boardArea.props.onLayout({ nativeEvent: { layout: { width: 360, height: 420 } } });
    });
    return { tree: tree!, navigation };
};

const allText = (tree: renderer.ReactTestRenderer) => tree.root
    .findAll((node) => typeof node.props.children === 'string' || typeof node.props.children === 'number')
    .map((node) => String(node.props.children));

const findByLabel = (tree: renderer.ReactTestRenderer, label: string) => tree.root
    .findAll((node) => node.props.accessibilityLabel === label && (typeof node.props.onPress === 'function' || typeof node.props.onPressIn === 'function'))[0];

const pressButton = (tree: renderer.ReactTestRenderer, label: string) => {
    const button = findByLabel(tree, label);
    act(() => { (button.props.onPressIn || button.props.onPress)(); });
};

const dpadStep = (tree: renderer.ReactTestRenderer, direction: string) => {
    const pad = tree.root.findAll((node) => node.props.accessibilityLabel === 'Direction pad' && typeof node.props.onAccessibilityAction === 'function')[0];
    act(() => { pad.props.onAccessibilityAction({ nativeEvent: { actionName: direction } }); });
};

const advance = (ms: number) => {
    act(() => { jest.advanceTimersByTime(ms); });
};

beforeEach(() => {
    jest.useFakeTimers();
    completeQuest.mockReset();
    logged.mockClear();
    completeQuest.mockImplementation(() => Promise.resolve({ data: { awarded: true, bonusXp: 1, localDate: '2026-12-12' } }));
    (AsyncStorage as any).clear?.();
});

afterEach(() => {
    // Unmount inside act, so nothing is left to render after the environment is torn down.
    act(() => { mounted.splice(0).forEach((tree) => tree.unmount()); });
    jest.clearAllTimers();
    jest.useRealTimers();
});

describe('BuddyQuest screen', () => {
    it('waits behind the ready card until the quest starts', async () => {
        const { tree, navigation } = await render();
        expect(navigation.setOptions).toHaveBeenCalledWith({ title: 'Buddy Quest' });
        expect(allText(tree)).toContain('Start quest');
        expect(allText(tree)).toContain('Win to earn 1 bonus XP, once a day.');

        // Buttons do nothing before the start.
        pressButton(tree, 'Open');
        advance(200);
        expect(allText(tree)).toContain('Start quest');
        expect(allText(tree)).toContain('0:00');
        // Opening the screen is not a start.
        expect(eventsNamed('buddy_quest_start')).toEqual([]);
    });

    it('plays to a win: three chests, the Great Branch, a score and the day\'s bonus point', async () => {
        const { tree } = await render();
        pressButton(tree, 'Start quest');

        // Facing up at the start, with a chest in front: the action button reads "Open".
        expect(findByLabel(tree, 'Open')).toBeTruthy();
        pressButton(tree, 'Open');
        advance(100);
        expect(allText(tree).some((text) => text.startsWith('Found the Feather of Focus!'))).toBe(true);

        dpadStep(tree, 'left');
        advance(200);
        pressButton(tree, 'Open');
        advance(100);
        dpadStep(tree, 'down');
        advance(200);
        pressButton(tree, 'Open');
        advance(100);
        expect(allText(tree)).toContain('Found the Spark Seed! Now head for the Great Branch.');

        dpadStep(tree, 'right');
        advance(200);
        await act(async () => { await Promise.resolve(); });

        const text = allText(tree);
        expect(text).toContain('Quest complete!');
        expect(text).toContain('New high score!');
        expect(text).toContain('+1 bonus XP, added to this week\'s leaderboard');
        expect(completeQuest).toHaveBeenCalledTimes(1);
        const report = completeQuest.mock.calls[0][0] as any;
        expect(report.enemiesDefeated).toBe(0);
        expect(report.score).toBeGreaterThanOrEqual(500);

        const records = await getQuestRecords('user-1');
        expect(records.wins).toBe(1);
        expect(records.top[0].score).toBe(report.score);

        // One start, one win, logged for measuring whether players come back.
        expect(eventsNamed('buddy_quest_start')).toEqual([{ source: 'ready', biome: 'meadow', buddy_stage: expect.any(String) }]);
        expect(eventsNamed('buddy_quest_win')).toEqual([{
            score: report.score,
            duration_seconds: expect.any(Number),
            enemies_defeated: 0,
            hearts_left: 3,
            biome: 'meadow',
            buddy_stage: expect.any(String),
        }]);

        // A replay is a start of its own, and says where it came from.
        pressButton(tree, 'Play again');
        expect(eventsNamed('buddy_quest_start').map((event) => event.source)).toEqual(['ready', 'play_again']);
    });

    it('says so when today\'s bonus point was already earned', async () => {
        completeQuest.mockImplementation(() => Promise.resolve({ data: { awarded: false, bonusXp: 0, localDate: '2026-12-12' } }));
        const { tree } = await render();
        pressButton(tree, 'Start quest');
        ['up', 'left', 'down'].forEach((direction) => {
            dpadStep(tree, direction);
            advance(200);
            pressButton(tree, 'Open');
            advance(100);
        });
        dpadStep(tree, 'right');
        advance(200);
        await act(async () => { await Promise.resolve(); });
        expect(allText(tree)).toContain('You already earned today\'s bonus XP. Come back tomorrow for another.');
    });

    it('will not let the buddy onto the Great Branch without every relic', async () => {
        const { tree } = await render();
        pressButton(tree, 'Start quest');
        dpadStep(tree, 'right');
        advance(200);
        expect(allText(tree)).toContain('The Great Branch needs all the relics (0/3).');
        expect(allText(tree)).not.toContain('Quest complete!');
        expect(completeQuest).not.toHaveBeenCalled();
        expect(eventsNamed('buddy_quest_win')).toEqual([]);
    });

    it('pauses when the app goes to the background, and the clock stops with it', async () => {
        const listeners: Array<(state: string) => void> = [];
        const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type: any, listener: any) => {
            listeners.push(listener);
            return { remove: jest.fn() } as any;
        });
        const { tree } = await render();
        pressButton(tree, 'Start quest');
        advance(1100);
        expect(allText(tree)).toContain('0:01');

        act(() => { listeners.forEach((listener) => listener('background')); });
        expect(allText(tree)).toContain('Paused');
        advance(5000);
        expect(allText(tree)).toContain('0:01');

        pressButton(tree, 'Resume');
        advance(1000);
        expect(allText(tree)).toContain('0:02');
        spy.mockRestore();
    });
});
