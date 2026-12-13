// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect } from '@jest/globals';
import {
    DIRECTION_DELTAS,
    DIRECTIONS,
    generateQuestLevel,
    IQuestLevel,
    IQuestPos,
    QUEST_HEIGHT,
    QUEST_RELIC_COUNT,
    QUEST_WIDTH,
    QuestEnemyKind,
    QuestTile,
} from '../../main/routes/BuddyQuest/level';
import {
    computeQuestScore,
    createQuestState,
    ENEMY_BEHAVIOR,
    FIRE_COOLDOWN_MS,
    HURT_INVULNERABLE_MS,
    IQuestState,
    JUMP_DURATION_MS,
    MOVE_REPEAT_MS,
    queueQuestInput,
    QuestEvent,
    tickQuest,
} from '../../main/routes/BuddyQuest/engine';

/**
 * Buddy Quest's rules, without the screen: every generated map can be won with the buddy's two
 * abilities, and walking, fire, jumping, chests, the goal, hearts and the score behave as the
 * screen's instructions promise.
 */

const IDLE = { heldDirection: null };
const key = (pos: IQuestPos) => `${pos.x},${pos.y}`;

/**
 * Builds a level from a picture. `#` wall, `.` floor, `o` pit, `*` bush, `A` start, `B` goal,
 * `C` chest, `S`/`D`/`E` a snooze / doomscroll / excuse enemy (standing on floor).
 */
const levelFromRows = (rows: string[]): IQuestLevel => {
    const kinds: Record<string, QuestEnemyKind> = { S: 'snooze', D: 'doomscroll', E: 'excuse' };
    const level: IQuestLevel = {
        seed: 7,
        width: rows[0].length,
        height: rows.length,
        tiles: [],
        start: { x: 0, y: 0 },
        goal: { x: 0, y: 0 },
        chests: [],
        enemies: [],
        relics: ['focusFeather', 'gritStone', 'sparkSeed'],
        biome: 'meadow',
    };
    level.tiles = rows.map((row, y) => row.split('').map((char, x): QuestTile => {
        if (char === '#') return 'wall';
        if (char === 'o') return 'pit';
        if (char === '*') return 'bush';
        if (char === 'A') level.start = { x, y };
        if (char === 'B') level.goal = { x, y };
        if (char === 'C') {
            level.chests.push({ id: level.chests.length + 1, x, y, relicIndex: level.chests.length, isOpen: false });
        }
        if (kinds[char]) {
            level.enemies.push({ id: level.enemies.length + 1, kind: kinds[char], x, y, dir: 'left', sinceMoveMs: 0, isDefeated: false });
        }
        return 'floor';
    }));
    return level;
};

const run = (state: IQuestState, ms: number, heldDirection: IQuestState['queuedDirection'] = null): QuestEvent[] => {
    const events: QuestEvent[] = [];
    for (let t = 0; t < ms; t += 20) {
        events.push(...tickQuest(state, { heldDirection }, 20));
    }
    return events;
};

const press = (state: IQuestState, input: Parameters<typeof queueQuestInput>[1]) => {
    queueQuestInput(state, input);
    return tickQuest(state, IDLE, 20);
};

/**
 * Every tile the buddy can reach from the start with its abilities: walk onto floor, burn a
 * bush from beside it (then walk on), and jump over one floor-or-pit tile onto floor.
 */
const reachableWithAbilities = (level: IQuestLevel): Set<string> => {
    const chestKeys = new Set(level.chests.map(key));
    const at = (pos: IQuestPos): QuestTile => level.tiles[pos.y]?.[pos.x] ?? 'wall';
    const standable = (pos: IQuestPos) => at(pos) === 'floor' && !chestKeys.has(key(pos));
    const seen = new Set<string>([key(level.start)]);
    const queue: IQuestPos[] = [level.start];
    while (queue.length) {
        const current = queue.shift() as IQuestPos;
        DIRECTIONS.forEach((dir) => {
            const delta = DIRECTION_DELTAS[dir];
            const one = { x: current.x + delta.x, y: current.y + delta.y };
            const two = { x: current.x + (delta.x * 2), y: current.y + (delta.y * 2) };
            const targets: IQuestPos[] = [];
            if (standable(one) || (at(one) === 'bush' && !chestKeys.has(key(one)))) targets.push(one);
            if ((at(one) === 'floor' || at(one) === 'pit') && standable(two)) targets.push(two);
            targets.forEach((target) => {
                if (!seen.has(key(target))) {
                    seen.add(key(target));
                    queue.push(target);
                }
            });
        });
    }
    return seen;
};

describe('Buddy Quest — level generator', () => {
    it('is reproducible from its seed and different between seeds', () => {
        expect(generateQuestLevel(1234)).toEqual(generateQuestLevel(1234));
        const layouts = new Set([1, 2, 3, 4, 5].map((seed) => JSON.stringify(generateQuestLevel(seed).tiles)));
        expect(layouts.size).toBe(5);
    });

    it('makes every map winnable: B and a spot beside each chest are reachable with walk, fire and jump', () => {
        for (let seed = 1; seed <= 300; seed += 1) {
            const level = generateQuestLevel(seed);
            const reachable = reachableWithAbilities(level);
            expect(level.width).toBe(QUEST_WIDTH);
            expect(level.height).toBe(QUEST_HEIGHT);
            expect(level.tiles[level.start.y][level.start.x]).toBe('floor');
            expect(level.start.y).toBe(QUEST_HEIGHT - 2);
            expect(level.tiles[level.goal.y][level.goal.x]).toBe('floor');
            expect(key(level.goal)).not.toBe(key(level.start));
            expect(reachable.has(key(level.goal))).toBe(true);

            expect(level.chests).toHaveLength(QUEST_RELIC_COUNT);
            level.chests.forEach((chest) => {
                const besideReachable = DIRECTIONS.some((dir) => reachable.has(key({
                    x: chest.x + DIRECTION_DELTAS[dir].x,
                    y: chest.y + DIRECTION_DELTAS[dir].y,
                })));
                expect(besideReachable).toBe(true);
            });
            expect(new Set(level.relics).size).toBe(QUEST_RELIC_COUNT);
        }
    });

    it('never lets a chest cut the maze in two, and mostly hides them in dead ends', () => {
        let inDeadEnds = 0;
        let chestCount = 0;
        for (let seed = 1; seed <= 200; seed += 1) {
            const level = generateQuestLevel(seed);
            const reachable = reachableWithAbilities(level);
            level.tiles.forEach((row, y) => row.forEach((tile, x) => {
                const isChest = level.chests.some((chest) => chest.x === x && chest.y === y);
                if ((tile === 'floor' || tile === 'bush') && !isChest) {
                    expect(reachable.has(key({ x, y }))).toBe(true);
                }
            }));
            level.chests.forEach((chest) => {
                chestCount += 1;
                const open = DIRECTIONS.filter((dir) => level.tiles[chest.y + DIRECTION_DELTAS[dir].y][chest.x + DIRECTION_DELTAS[dir].x] !== 'wall');
                if (open.length === 1) inDeadEnds += 1;
            });
        }
        expect(inDeadEnds / chestCount).toBeGreaterThan(0.95);
    });

    it('sets the bad habits on open ground, away from the start, in at least two kinds', () => {
        for (let seed = 1; seed <= 200; seed += 1) {
            const level = generateQuestLevel(seed);
            expect(level.enemies.length).toBeGreaterThanOrEqual(3);
            level.enemies.forEach((enemy) => {
                expect(level.tiles[enemy.y][enemy.x]).toBe('floor');
                expect(Math.abs(enemy.x - level.start.x) + Math.abs(enemy.y - level.start.y)).toBeGreaterThanOrEqual(3);
                expect(key(enemy)).not.toBe(key(level.goal));
                expect(level.chests.some((chest) => key(chest) === key(enemy))).toBe(false);
            });
            expect(new Set(level.enemies.map((enemy) => enemy.kind)).size).toBeGreaterThanOrEqual(2);
        }
    });

    it('puts at least one pit and one bush on most maps', () => {
        let withBoth = 0;
        for (let seed = 1; seed <= 100; seed += 1) {
            const flat = generateQuestLevel(seed).tiles.flat();
            if (flat.includes('pit') && flat.includes('bush')) withBoth += 1;
        }
        expect(withBoth).toBeGreaterThanOrEqual(95);
    });
});

describe('Buddy Quest — rules', () => {
    it('walks onto open ground and only turns to face a wall', () => {
        const state = createQuestState(levelFromRows([
            '#####',
            '#..B#',
            '#A..#',
            '#####',
        ]));
        press(state, 'right');
        expect(state.player).toMatchObject({ x: 2, y: 2, facing: 'right' });
        run(state, MOVE_REPEAT_MS);
        press(state, 'down');
        expect(state.player).toMatchObject({ x: 2, y: 2, facing: 'down' });
    });

    it('keeps stepping while the D-pad is held', () => {
        const state = createQuestState(levelFromRows([
            '########',
            '#A.....#',
            '#.....B#',
            '########',
        ]));
        // Ticks are 20ms, so a held step lands every 160ms: four steps by 500ms.
        run(state, 520, 'right');
        expect(state.player.x).toBe(5);
    });

    it('spits fire that defeats the first bad habit in line, counting it', () => {
        const state = createQuestState(levelFromRows([
            '########',
            '#A...S.#',
            '#.....B#',
            '########',
        ]));
        state.player.facing = 'right';
        // Hold the enemy still for the shot.
        state.enemies[0].sinceMoveMs = -10000;
        const events = [...press(state, 'fire'), ...run(state, 400)];
        expect(events).toContainEqual({
            type: 'defeat', kind: 'snooze', x: 5, y: 1,
        });
        expect(state.enemiesDefeated).toBe(1);
        expect(state.enemies[0].isDefeated).toBe(true);
    });

    it('cannot shoot through a wall, and cools down between shots', () => {
        const state = createQuestState(levelFromRows([
            '########',
            '#A.#.S.#',
            '#.....B#',
            '########',
        ]));
        state.player.facing = 'right';
        state.enemies[0].sinceMoveMs = -10000;
        press(state, 'fire');
        run(state, 400);
        expect(state.enemiesDefeated).toBe(0);
        expect(state.fireballs).toHaveLength(0);

        const state2 = createQuestState(levelFromRows([
            '#########',
            '#A......#',
            '#......B#',
            '#########',
        ]));
        state2.player.facing = 'right';
        press(state2, 'fire');
        const second = press(state2, 'fire');
        expect(second).not.toContainEqual({ type: 'fire' });
        run(state2, FIRE_COOLDOWN_MS);
        expect(press(state2, 'fire')).toContainEqual({ type: 'fire' });
    });

    it('burns a bush into open ground', () => {
        const state = createQuestState(levelFromRows([
            '######',
            '#A*.B#',
            '######',
        ]));
        state.player.facing = 'right';
        const events = press(state, 'fire');
        expect(events).toContainEqual({ type: 'burn', x: 2, y: 1 });
        expect(state.tiles[1][2]).toBe('floor');
        run(state, MOVE_REPEAT_MS);
        press(state, 'right');
        expect(state.player.x).toBe(2);
    });

    it('jumps over a pit, but not over a wall or a bush', () => {
        const pit = createQuestState(levelFromRows([
            '######',
            '#Ao.B#',
            '######',
        ]));
        pit.player.facing = 'right';
        expect(press(pit, 'action')).toContainEqual({ type: 'jump' });
        expect(pit.player.x).toBe(3);

        const wall = createQuestState(levelFromRows([
            '######',
            '#A#.B#',
            '######',
        ]));
        wall.player.facing = 'right';
        expect(press(wall, 'action')).toContainEqual({ type: 'bump' });
        expect(wall.player.x).toBe(1);

        const bush = createQuestState(levelFromRows([
            '######',
            '#A*.B#',
            '######',
        ]));
        bush.player.facing = 'right';
        press(bush, 'action');
        expect(bush.player.x).toBe(1);
    });

    it('cannot walk into a pit', () => {
        const state = createQuestState(levelFromRows([
            '######',
            '#Ao.B#',
            '######',
        ]));
        press(state, 'right');
        expect(state.player.x).toBe(1);
    });

    it('keeps a jump pressed right after a step instead of dropping it', () => {
        const state = createQuestState(levelFromRows([
            '#######',
            '#A.o.B#',
            '#######',
        ]));
        press(state, 'right');
        expect(state.player.x).toBe(2);
        press(state, 'action');
        run(state, MOVE_REPEAT_MS);
        expect(state.player.x).toBe(4);
    });

    it('opens the chest in front for its relic, once', () => {
        const state = createQuestState(levelFromRows([
            '#####',
            '#AC.#',
            '#..B#',
            '#####',
        ]));
        state.player.facing = 'right';
        expect(press(state, 'action')).toContainEqual({ type: 'relic', relicIndex: 0, collected: 1 });
        expect(state.relicsCollected).toBe(1);
        expect(press(state, 'action')).toContainEqual({ type: 'bump' });
        expect(state.relicsCollected).toBe(1);
        // An open chest still blocks the way.
        press(state, 'right');
        expect(state.player.x).toBe(1);
    });

    it('wins only on reaching the Great Branch with all three relics', () => {
        const state = createQuestState(levelFromRows([
            '#####',
            '#AB.#',
            '#####',
        ]));
        expect(press(state, 'right')).toContainEqual({ type: 'needRelics', collected: 0 });
        expect(state.status).toBe('playing');

        const ready = createQuestState(levelFromRows([
            '#####',
            '#AB.#',
            '#####',
        ]));
        ready.relicsCollected = QUEST_RELIC_COUNT;
        expect(press(ready, 'right')).toContainEqual({ type: 'won' });
        expect(ready.status).toBe('won');
        // A finished game no longer runs.
        const clock = ready.elapsedMs;
        run(ready, 1000);
        expect(ready.elapsedMs).toBe(clock);
    });

    it('loses a heart on contact, blinks safe for a moment, and ends at zero hearts', () => {
        const state = createQuestState(levelFromRows([
            '######',
            '#AS.B#',
            '######',
        ]));
        state.enemies[0].sinceMoveMs = -100000;
        const first = press(state, 'right');
        expect(first).toContainEqual({ type: 'hurt', hearts: 2 });
        run(state, HURT_INVULNERABLE_MS - 100);
        expect(state.player.hearts).toBe(2);
        run(state, 200);
        expect(state.player.hearts).toBe(1);
        const last = run(state, HURT_INVULNERABLE_MS + 100);
        expect(last).toContainEqual({ type: 'lost' });
        expect(state.status).toBe('lost');
        expect(state.player.hearts).toBe(0);
    });

    it('jumps clean over a bad habit', () => {
        const state = createQuestState(levelFromRows([
            '#######',
            '#AS..B#',
            '#######',
        ]));
        state.enemies[0].sinceMoveMs = -100000;
        state.player.facing = 'right';
        press(state, 'action');
        run(state, JUMP_DURATION_MS + 100);
        expect(state.player.x).toBe(3);
        expect(state.player.hearts).toBe(3);
    });

    it('sends a doomscroll after the buddy once it is close', () => {
        const state = createQuestState(levelFromRows([
            '###########',
            '#A....D...#',
            '#........B#',
            '###########',
        ]));
        // Facing away, so wandering would mostly carry it the other way.
        state.enemies[0].dir = 'right';
        run(state, (ENEMY_BEHAVIOR.doomscroll.stepMs * 3) + 20);
        expect(state.enemies[0]).toMatchObject({ x: 3, y: 1 });
    });

    it('paces an excuse back and forth along its corridor', () => {
        const state = createQuestState(levelFromRows([
            '#######',
            '#A#E.##',
            '#.####B',
            '#######',
        ]));
        state.enemies[0].dir = 'right';
        run(state, ENEMY_BEHAVIOR.excuse.stepMs + 10);
        expect(state.enemies[0].x).toBe(4);
        run(state, ENEMY_BEHAVIOR.excuse.stepMs);
        expect(state.enemies[0].x).toBe(3);
    });
});

describe('Buddy Quest — score', () => {
    it('scores finishing, speed under a three-minute par and each bad habit beaten', () => {
        expect(computeQuestScore({ elapsedMs: 70500, enemiesDefeated: 3 })).toEqual({
            completion: 500,
            speedBonus: 1100,
            enemyBonus: 600,
            total: 2200,
        });
        expect(computeQuestScore({ elapsedMs: 400000, enemiesDefeated: 0 }).speedBonus).toBe(0);
    });
});
