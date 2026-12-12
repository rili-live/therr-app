/**
 * Buddy Quest — the level generator. Pure and seeded, so a level is reproducible from its seed
 * (tests walk hundreds of them) and every play gets a new one (the screen seeds from the clock).
 *
 * A level is a small top-down maze on an odd-sized grid. Odd coordinates are "cells" (always
 * floor); a tile between two cells is a "connector" (floor when the maze opens that wall);
 * even-even tiles are pillars (always wall). The generator:
 *
 *   1. carves a perfect maze with a "growing tree" (half newest-cell, half random-cell), which
 *      branches more than plain depth-first search and so leaves dead ends to hide chests in;
 *   2. puts the start (A) on the bottom row and the goal (B, the Great Branch) on the cell
 *      farthest from it, so every map is a real journey;
 *   3. hides the three relic chests in dead ends — a chest blocks its tile, and a dead end is
 *      a place a blocking tile can never cut the maze in two (on the rare map without enough of
 *      them, a cell whose blocking provably leaves the rest connected);
 *   4. knocks out extra walls (never next to a chest) so the maze has loops to dodge through;
 *   5. drops pits (jump over) and bushes (burn with fire) on connectors, at least one of each
 *      on the way from A to B when the path is long enough;
 *   6. places the bad habits (enemies) on open ground away from the start.
 *
 * Every obstacle can be crossed with the buddy's two abilities, so every level is winnable —
 * `__tests__/routes/BuddyQuestEngine.test.ts` checks that across many seeds.
 */

export type QuestDirection = 'up' | 'down' | 'left' | 'right';
export type QuestTile = 'floor' | 'wall' | 'pit' | 'bush';
export type QuestEnemyKind = 'snooze' | 'doomscroll' | 'excuse';
export type QuestRelicId = 'focusFeather' | 'gritStone' | 'sparkSeed' | 'calmShell' | 'dawnDew' | 'braveBerry';
export type QuestBiome = 'meadow' | 'autumn' | 'twilight' | 'frost';

export interface IQuestPos {
    x: number;
    y: number;
}

export interface IQuestChest extends IQuestPos {
    id: number;
    /** Which of the level's three relics is inside (an index into `relics`). */
    relicIndex: number;
    isOpen: boolean;
}

export interface IQuestEnemy extends IQuestPos {
    id: number;
    kind: QuestEnemyKind;
    dir: QuestDirection;
    /** Time since its last step, in ms. */
    sinceMoveMs: number;
    isDefeated: boolean;
}

export interface IQuestLevel {
    seed: number;
    width: number;
    height: number;
    /** tiles[y][x] */
    tiles: QuestTile[][];
    start: IQuestPos;
    goal: IQuestPos;
    chests: IQuestChest[];
    enemies: IQuestEnemy[];
    relics: QuestRelicId[];
    biome: QuestBiome;
}

export const QUEST_WIDTH = 13;
export const QUEST_HEIGHT = 15;
export const QUEST_RELIC_COUNT = 3;

export const QUEST_RELIC_IDS: ReadonlyArray<QuestRelicId> = ['focusFeather', 'gritStone', 'sparkSeed', 'calmShell', 'dawnDew', 'braveBerry'];
export const QUEST_BIOMES: ReadonlyArray<QuestBiome> = ['meadow', 'autumn', 'twilight', 'frost'];

export const DIRECTIONS: ReadonlyArray<QuestDirection> = ['up', 'down', 'left', 'right'];
export const DIRECTION_DELTAS: Record<QuestDirection, IQuestPos> = {
    up: { x: 0, y: -1 },
    down: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
};
export const OPPOSITE_DIRECTION: Record<QuestDirection, QuestDirection> = {
    up: 'down',
    down: 'up',
    left: 'right',
    right: 'left',
};

/** mulberry32: a tiny, fast, well-mixed seeded PRNG returning floats in [0, 1). */
/* eslint-disable no-bitwise -- a hash is bit twiddling by nature */
export const createRng = (seed: number) => {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};
/* eslint-enable no-bitwise */

type Rng = () => number;

const randInt = (rng: Rng, maxExclusive: number) => Math.floor(rng() * maxExclusive);
const pick = <T>(rng: Rng, items: ReadonlyArray<T>): T => items[randInt(rng, items.length)];
const shuffle = <T>(rng: Rng, items: T[]): T[] => {
    const next = [...items];
    for (let i = next.length - 1; i > 0; i -= 1) {
        const j = randInt(rng, i + 1);
        [next[i], next[j]] = [next[j], next[i]];
    }
    return next;
};

const key = (x: number, y: number) => `${x},${y}`;
const samePos = (a: IQuestPos, b: IQuestPos) => a.x === b.x && a.y === b.y;
const isCell = (x: number, y: number) => x % 2 === 1 && y % 2 === 1;

const inBounds = (tiles: QuestTile[][], x: number, y: number) => y >= 0 && y < tiles.length && x >= 0 && x < tiles[0].length;

/** Breadth-first distances from `from` over tiles `isPassable` allows. Unreached tiles are absent. */
export const getDistances = (
    tiles: QuestTile[][],
    from: IQuestPos,
    isPassable: (x: number, y: number) => boolean,
): Map<string, number> => {
    const distances = new Map<string, number>([[key(from.x, from.y), 0]]);
    const queue: IQuestPos[] = [from];
    while (queue.length) {
        const current = queue.shift() as IQuestPos;
        const distance = distances.get(key(current.x, current.y)) as number;
        DIRECTIONS.forEach((dir) => {
            const nx = current.x + DIRECTION_DELTAS[dir].x;
            const ny = current.y + DIRECTION_DELTAS[dir].y;
            if (inBounds(tiles, nx, ny) && !distances.has(key(nx, ny)) && isPassable(nx, ny)) {
                distances.set(key(nx, ny), distance + 1);
                queue.push({ x: nx, y: ny });
            }
        });
    }
    return distances;
};

/** One shortest path from `from` to `to` (inclusive of both), or [] when there is none. */
const getPath = (tiles: QuestTile[][], from: IQuestPos, to: IQuestPos): IQuestPos[] => {
    const isFloor = (x: number, y: number) => tiles[y][x] === 'floor';
    const distances = getDistances(tiles, to, isFloor);
    if (!distances.has(key(from.x, from.y))) return [];
    const path = [from];
    let current = from;
    while (!samePos(current, to)) {
        const here = distances.get(key(current.x, current.y)) as number;
        const next = DIRECTIONS
            .map((dir) => ({ x: current.x + DIRECTION_DELTAS[dir].x, y: current.y + DIRECTION_DELTAS[dir].y }))
            .find((pos) => distances.get(key(pos.x, pos.y)) === here - 1);
        if (!next) return [];
        path.push(next);
        current = next;
    }
    return path;
};

const countOpenNeighbors = (tiles: QuestTile[][], x: number, y: number) => DIRECTIONS
    .filter((dir) => {
        const nx = x + DIRECTION_DELTAS[dir].x;
        const ny = y + DIRECTION_DELTAS[dir].y;
        return inBounds(tiles, nx, ny) && tiles[ny][nx] !== 'wall';
    }).length;

interface IGenerateOptions {
    width?: number;
    height?: number;
}

export const generateQuestLevel = (seed: number, { width = QUEST_WIDTH, height = QUEST_HEIGHT }: IGenerateOptions = {}): IQuestLevel => {
    const rng = createRng(seed);
    const tiles: QuestTile[][] = Array.from({ length: height }, () => Array.from({ length: width }, () => 'wall' as QuestTile));

    // 1. Perfect maze over the odd cells, by a growing tree: extend from the newest cell half
    //    the time (long corridors) and from a random open cell otherwise (branches).
    const cellsX = (width - 1) / 2;
    const cellsY = (height - 1) / 2;
    const toTile = (cx: number, cy: number) => ({ x: (cx * 2) + 1, y: (cy * 2) + 1 });
    const visited = new Set<string>();
    const first = { x: randInt(rng, cellsX), y: randInt(rng, cellsY) };
    const active = [first];
    visited.add(key(first.x, first.y));
    tiles[toTile(first.x, first.y).y][toTile(first.x, first.y).x] = 'floor';
    while (active.length) {
        const index = rng() < 0.5 ? active.length - 1 : randInt(rng, active.length);
        const current = active[index];
        const options = shuffle(rng, [...DIRECTIONS]).filter((dir) => {
            const nx = current.x + DIRECTION_DELTAS[dir].x;
            const ny = current.y + DIRECTION_DELTAS[dir].y;
            return nx >= 0 && ny >= 0 && nx < cellsX && ny < cellsY && !visited.has(key(nx, ny));
        });
        if (!options.length) {
            active.splice(index, 1);
        } else {
            const dir = options[0];
            const next = { x: current.x + DIRECTION_DELTAS[dir].x, y: current.y + DIRECTION_DELTAS[dir].y };
            const from = toTile(current.x, current.y);
            const to = toTile(next.x, next.y);
            tiles[(from.y + to.y) / 2][(from.x + to.x) / 2] = 'floor';
            tiles[to.y][to.x] = 'floor';
            visited.add(key(next.x, next.y));
            active.push(next);
        }
    }

    // 2. Start on the bottom row; the goal is the cell farthest from it.
    const start = toTile(randInt(rng, cellsX), cellsY - 1);
    const isFloor = (x: number, y: number) => tiles[y][x] === 'floor';
    const fromStart = getDistances(tiles, start, isFloor);
    let goal = start;
    let goalDistance = -1;
    fromStart.forEach((distance, position) => {
        const [x, y] = position.split(',').map(Number);
        if (isCell(x, y) && distance > goalDistance) {
            goal = { x, y };
            goalDistance = distance;
        }
    });

    // 3. Chests in dead ends, spread out, away from A and B.
    const otherCells = shuffle(rng, Array.from(fromStart.keys())
        .map((position) => {
            const [x, y] = position.split(',').map(Number);
            return { x, y };
        })
        .filter(({ x, y }) => isCell(x, y) && !samePos({ x, y }, start) && !samePos({ x, y }, goal)));
    const chestSpots: IQuestPos[] = [];
    const placeChests = (candidates: IQuestPos[]) => {
        // Prefer spots far apart; relax the spacing if the maze is too tight for it.
        [8, 6, 4, 0].forEach((minSpacing) => {
            candidates.forEach((spot) => {
                if (chestSpots.length >= QUEST_RELIC_COUNT || chestSpots.some((placed) => samePos(placed, spot))) return;
                const spacingOk = chestSpots.every((placed) => Math.abs(placed.x - spot.x) + Math.abs(placed.y - spot.y) >= minSpacing);
                if (spacingOk) chestSpots.push(spot);
            });
        });
    };
    const isDeadEnd = ({ x, y }: IQuestPos) => countOpenNeighbors(tiles, x, y) === 1;
    placeChests(otherCells.filter((spot) => isDeadEnd(spot) && (fromStart.get(key(spot.x, spot.y)) as number) >= 4));
    placeChests(otherCells.filter(isDeadEnd));
    // Last resort, for a map with too few dead ends: any cell whose blocking leaves every other
    // open tile reachable from the start.
    otherCells.forEach((spot) => {
        if (chestSpots.length >= QUEST_RELIC_COUNT || chestSpots.some((placed) => samePos(placed, spot))) return;
        const blocked = [...chestSpots, spot];
        const reach = getDistances(tiles, start, (x, y) => isFloor(x, y) && !blocked.some((b) => b.x === x && b.y === y));
        const openCount = tiles.flat().filter((tile) => tile === 'floor').length;
        if (reach.size === openCount - blocked.length) chestSpots.push(spot);
    });

    const nearChest = (x: number, y: number) => chestSpots.some((chest) => Math.abs(chest.x - x) + Math.abs(chest.y - y) <= 1);

    // 4. Loops: open a share of the remaining walls between cells, never beside a chest.
    for (let y = 1; y < height - 1; y += 1) {
        for (let x = 1; x < width - 1; x += 1) {
            const isConnector = (x % 2) !== (y % 2);
            if (isConnector && tiles[y][x] === 'wall' && !nearChest(x, y) && rng() < 0.16) {
                tiles[y][x] = 'floor';
            }
        }
    }

    // 5. Obstacles on connectors. A connector's open neighbours are the two cells it joins, in a
    //    straight line, so a pit there can always be jumped and a bush always burnt.
    const isObstacleSpot = (pos: IQuestPos) => {
        if (isCell(pos.x, pos.y) || tiles[pos.y][pos.x] !== 'floor') return false;
        if (nearChest(pos.x, pos.y)) return false;
        // Keep the tiles beside A and B clear so the start and the finish are never blocked.
        return Math.abs(pos.x - start.x) + Math.abs(pos.y - start.y) > 1
            && Math.abs(pos.x - goal.x) + Math.abs(pos.y - goal.y) > 1;
    };
    const mainPathSpots = getPath(tiles, start, goal).filter(isObstacleSpot);
    const obstacles: Array<{ pos: IQuestPos; tile: QuestTile }> = [];
    if (mainPathSpots.length >= 2) {
        const [pitSpot, bushSpot] = shuffle(rng, mainPathSpots);
        obstacles.push({ pos: pitSpot, tile: 'pit' }, { pos: bushSpot, tile: 'bush' });
    }
    const otherSpots = shuffle(rng, Array.from({ length: width * height }, (_, i) => ({ x: i % width, y: Math.floor(i / width) }))
        .filter((pos) => isObstacleSpot(pos) && !obstacles.some((o) => samePos(o.pos, pos))));
    const extraCount = 3 + randInt(rng, 3);
    otherSpots.slice(0, extraCount).forEach((pos, i) => {
        obstacles.push({ pos, tile: i % 2 === 0 ? 'pit' : 'bush' });
    });
    obstacles.forEach(({ pos, tile }) => { tiles[pos.y][pos.x] = tile; });

    // 6. Bad habits at least five steps (and three tiles) from the start, never bunched together.
    const enemyKinds: QuestEnemyKind[] = ['snooze', 'doomscroll', 'excuse'];
    const enemyCount = 4 + randInt(rng, 3);
    const enemySpots = shuffle(rng, Array.from(fromStart.entries())
        .filter(([position, distance]) => {
            const [x, y] = position.split(',').map(Number);
            return distance >= 5
                && Math.abs(x - start.x) + Math.abs(y - start.y) >= 3
                && tiles[y][x] === 'floor'
                && !samePos({ x, y }, goal)
                && !chestSpots.some((chest) => samePos(chest, { x, y }));
        })
        .map(([position]) => position.split(',').map(Number)));
    const enemies: IQuestEnemy[] = [];
    // Each play gets a different mix, always at least two kinds.
    const kindsThisPlay = shuffle(rng, enemyKinds).slice(0, 2 + randInt(rng, 2));
    enemySpots.forEach(([x, y]) => {
        if (enemies.length >= enemyCount) return;
        if (enemies.some((enemy) => Math.abs(enemy.x - x) + Math.abs(enemy.y - y) < 3)) return;
        const kind = kindsThisPlay[enemies.length % kindsThisPlay.length];
        const openDirs = DIRECTIONS.filter((dir) => {
            const nx = x + DIRECTION_DELTAS[dir].x;
            const ny = y + DIRECTION_DELTAS[dir].y;
            return inBounds(tiles, nx, ny) && tiles[ny][nx] === 'floor';
        });
        enemies.push({
            id: enemies.length + 1,
            kind,
            x,
            y,
            dir: openDirs.length ? pick(rng, openDirs) : 'up',
            // Stagger their first steps so they do not all move in lockstep.
            sinceMoveMs: randInt(rng, 400),
            isDefeated: false,
        });
    });

    const relics = shuffle(rng, [...QUEST_RELIC_IDS]).slice(0, QUEST_RELIC_COUNT);
    const chests: IQuestChest[] = chestSpots.slice(0, QUEST_RELIC_COUNT).map((spot, index) => ({
        id: index + 1,
        x: spot.x,
        y: spot.y,
        relicIndex: index,
        isOpen: false,
    }));

    return {
        seed,
        width,
        height,
        tiles,
        start,
        goal,
        chests,
        enemies,
        relics,
        biome: pick(rng, QUEST_BIOMES),
    };
};
