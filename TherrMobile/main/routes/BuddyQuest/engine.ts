/**
 * Buddy Quest — the simulation. Advances a game by a slice of time given what the player is
 * pressing. No React, no timers, no randomness of its own beyond a seeded generator, so the
 * rules are testable in isolation (`__tests__/routes/BuddyQuestEngine.test.ts`).
 *
 * The state is mutated in place by `tickQuest` and `queueQuestInput`; the screen keeps it in a
 * ref and re-renders when a tick reports a change. Each tick returns the events it produced
 * (a relic found, an enemy defeated, a hit taken…) for the screen to turn into sound, haptics
 * and a line of text.
 *
 * The rules, briefly: walk the maze with the D-pad; the fire button spits a fireball that
 * defeats bad habits and burns bushes; the action button opens a chest in front of the buddy,
 * otherwise jumps two tiles — over a pit or an enemy. Find the three relics and step onto the
 * Great Branch (B) to win. Touching a bad habit costs a heart; three hearts.
 */
import {
    createRng,
    DIRECTION_DELTAS,
    DIRECTIONS,
    getDistances,
    IQuestChest,
    IQuestEnemy,
    IQuestLevel,
    IQuestPos,
    OPPOSITE_DIRECTION,
    QUEST_RELIC_COUNT,
    QuestDirection,
    QuestEnemyKind,
    QuestTile,
} from './level';

export const QUEST_START_HEARTS = 3;
/** How often a held D-pad steps, in ms. */
export const MOVE_REPEAT_MS = 150;
/** A jump covers two tiles and takes a little longer than a step. */
export const JUMP_DURATION_MS = 280;
export const FIRE_COOLDOWN_MS = 420;
export const FIREBALL_STEP_MS = 60;
export const FIREBALL_RANGE = 6;
export const MAX_FIREBALLS = 2;
export const HURT_INVULNERABLE_MS = 1500;

/** How each bad habit moves. `stepMs` is the time between its steps. */
export const ENEMY_BEHAVIOR: Record<QuestEnemyKind, { stepMs: number; chaseRange: number }> = {
    // Snooze: a sleepy slime that drifts about at random.
    snooze: { stepMs: 850, chaseRange: 0 },
    // Doomscroll: notices the buddy from a few tiles away and follows it.
    doomscroll: { stepMs: 620, chaseRange: 5 },
    // Excuse: a beetle that paces back and forth, turning only when it bumps into something.
    excuse: { stepMs: 420, chaseRange: 0 },
};

// Scoring: finishing is worth something, and so are speed and bad habits beaten.
export const SCORE_COMPLETION = 500;
export const SCORE_PER_ENEMY = 200;
export const SCORE_PER_SECOND_UNDER_PAR = 10;
export const SCORE_PAR_SECONDS = 180;

export type QuestStatus = 'playing' | 'won' | 'lost';

export type QuestEvent =
    | { type: 'step' }
    | { type: 'bump' }
    | { type: 'jump' }
    | { type: 'fire' }
    | { type: 'burn'; x: number; y: number }
    | { type: 'defeat'; kind: QuestEnemyKind; x: number; y: number }
    | { type: 'relic'; relicIndex: number; collected: number }
    | { type: 'hurt'; hearts: number }
    | { type: 'needRelics'; collected: number }
    | { type: 'won' }
    | { type: 'lost' };

export interface IQuestFireball extends IQuestPos {
    id: number;
    dir: QuestDirection;
    sinceMoveMs: number;
    travelled: number;
}

export interface IQuestPlayer extends IQuestPos {
    facing: QuestDirection;
    hearts: number;
    /** While above 0, a touch from a bad habit does nothing (and the buddy blinks). */
    invulnerableMs: number;
    /** While above 0, the buddy is in the air: enemies pass beneath it. */
    airborneMs: number;
}

export interface IQuestInput {
    /** The direction the D-pad is held in, or null. */
    heldDirection: QuestDirection | null;
}

export interface IQuestState {
    level: IQuestLevel;
    /** The level's tiles, as changed by play (bushes burn). */
    tiles: QuestTile[][];
    player: IQuestPlayer;
    chests: IQuestChest[];
    enemies: IQuestEnemy[];
    fireballs: IQuestFireball[];
    relicsCollected: number;
    enemiesDefeated: number;
    elapsedMs: number;
    status: QuestStatus;
    moveCooldownMs: number;
    fireCooldownMs: number;
    /** One-shot presses waiting for the next tick: a D-pad tap, fire, the action button. */
    queuedDirection: QuestDirection | null;
    queuedFire: boolean;
    queuedAction: boolean;
    /** Bumps whenever the tiles change, so the board can skip redrawing them otherwise. */
    tilesVersion: number;
    nextId: number;
    rng: () => number;
}

export const createQuestState = (level: IQuestLevel): IQuestState => ({
    level,
    tiles: level.tiles.map((row) => [...row]),
    player: {
        x: level.start.x,
        y: level.start.y,
        facing: 'up',
        hearts: QUEST_START_HEARTS,
        invulnerableMs: 0,
        airborneMs: 0,
    },
    chests: level.chests.map((chest) => ({ ...chest })),
    enemies: level.enemies.map((enemy) => ({ ...enemy })),
    fireballs: [],
    relicsCollected: 0,
    enemiesDefeated: 0,
    elapsedMs: 0,
    status: 'playing',
    moveCooldownMs: 0,
    fireCooldownMs: 0,
    queuedDirection: null,
    queuedFire: false,
    queuedAction: false,
    tilesVersion: 0,
    nextId: 1,
    // Enemy wandering draws from its own stream, offset from the level's, so it is
    // deterministic for tests but not a replay of the generator.
    // eslint-disable-next-line no-bitwise
    rng: createRng((level.seed ^ 0x5bd1e995) >>> 0),
});

export type QuestButton = 'fire' | 'action';

/** Record a press so the next tick acts on it, even if the finger has already lifted. */
export const queueQuestInput = (state: IQuestState, input: QuestDirection | QuestButton) => {
    if (input === 'fire') {
        state.queuedFire = true;
    } else if (input === 'action') {
        state.queuedAction = true;
    } else {
        state.queuedDirection = input;
    }
};

const step = (pos: IQuestPos, dir: QuestDirection, distance = 1): IQuestPos => ({
    x: pos.x + (DIRECTION_DELTAS[dir].x * distance),
    y: pos.y + (DIRECTION_DELTAS[dir].y * distance),
});

const samePos = (a: IQuestPos, b: IQuestPos) => a.x === b.x && a.y === b.y;

const tileAt = (state: IQuestState, pos: IQuestPos): QuestTile => {
    if (pos.y < 0 || pos.y >= state.tiles.length || pos.x < 0 || pos.x >= state.tiles[0].length) return 'wall';
    return state.tiles[pos.y][pos.x];
};

const chestAt = (state: IQuestState, pos: IQuestPos) => state.chests.find((chest) => samePos(chest, pos));
const enemyAt = (state: IQuestState, pos: IQuestPos) => state.enemies.find((enemy) => !enemy.isDefeated && samePos(enemy, pos));

/** Where the buddy may stand: open ground that no chest occupies. */
const isStandable = (state: IQuestState, pos: IQuestPos) => tileAt(state, pos) === 'floor' && !chestAt(state, pos);

/** Where a bad habit may walk: open ground, not a chest, not another enemy, never A or B. */
const isEnemyWalkable = (state: IQuestState, pos: IQuestPos, self: IQuestEnemy) => isStandable(state, pos)
    && !samePos(pos, state.level.start)
    && !samePos(pos, state.level.goal)
    && !state.enemies.some((other) => other !== self && !other.isDefeated && samePos(other, pos));

const hurtPlayer = (state: IQuestState, events: QuestEvent[]) => {
    const { player } = state;
    if (player.invulnerableMs > 0 || player.airborneMs > 0 || state.status !== 'playing') return;
    player.hearts -= 1;
    player.invulnerableMs = HURT_INVULNERABLE_MS;
    events.push({ type: 'hurt', hearts: player.hearts });
    if (player.hearts <= 0) {
        state.status = 'lost';
        events.push({ type: 'lost' });
    }
};

const checkGoal = (state: IQuestState, events: QuestEvent[]) => {
    if (!samePos(state.player, state.level.goal)) return;
    if (state.relicsCollected >= QUEST_RELIC_COUNT) {
        state.status = 'won';
        events.push({ type: 'won' });
    } else {
        events.push({ type: 'needRelics', collected: state.relicsCollected });
    }
};

const movePlayer = (state: IQuestState, dir: QuestDirection, events: QuestEvent[]) => {
    const { player } = state;
    player.facing = dir;
    state.moveCooldownMs = MOVE_REPEAT_MS;
    const target = step(player, dir);
    if (!isStandable(state, target)) {
        events.push({ type: 'bump' });
        return;
    }
    player.x = target.x;
    player.y = target.y;
    events.push({ type: 'step' });
    checkGoal(state, events);
};

/** The action button: open the chest in front, else jump two tiles. */
const act = (state: IQuestState, events: QuestEvent[]) => {
    const { player } = state;
    const front = step(player, player.facing);
    const chest = chestAt(state, front);
    if (chest) {
        if (!chest.isOpen) {
            chest.isOpen = true;
            state.relicsCollected += 1;
            events.push({ type: 'relic', relicIndex: chest.relicIndex, collected: state.relicsCollected });
        } else {
            events.push({ type: 'bump' });
        }
        return;
    }
    const over = tileAt(state, front);
    const landing = step(player, player.facing, 2);
    // A jump clears a pit, an enemy or plain ground — never a wall or a bush, which are too tall.
    const canJump = (over === 'floor' || over === 'pit') && isStandable(state, landing) && !enemyAt(state, landing);
    if (!canJump) {
        events.push({ type: 'bump' });
        return;
    }
    player.x = landing.x;
    player.y = landing.y;
    player.airborneMs = JUMP_DURATION_MS;
    state.moveCooldownMs = JUMP_DURATION_MS;
    events.push({ type: 'jump' });
    checkGoal(state, events);
};

/** Resolve a fireball on its current tile. Returns false when it is spent. */
const resolveFireball = (state: IQuestState, fireball: IQuestFireball, events: QuestEvent[]): boolean => {
    const tile = tileAt(state, fireball);
    if (tile === 'wall' || chestAt(state, fireball)) return false;
    if (tile === 'bush') {
        state.tiles[fireball.y][fireball.x] = 'floor';
        state.tilesVersion += 1;
        events.push({ type: 'burn', x: fireball.x, y: fireball.y });
        return false;
    }
    const enemy = enemyAt(state, fireball);
    if (enemy) {
        enemy.isDefeated = true;
        state.enemiesDefeated += 1;
        events.push({
            type: 'defeat', kind: enemy.kind, x: enemy.x, y: enemy.y,
        });
        return false;
    }
    return fireball.travelled < FIREBALL_RANGE;
};

const spitFire = (state: IQuestState, events: QuestEvent[]) => {
    if (state.fireCooldownMs > 0 || state.fireballs.length >= MAX_FIREBALLS) return;
    state.fireCooldownMs = FIRE_COOLDOWN_MS;
    const { player } = state;
    const start = step(player, player.facing);
    const fireball: IQuestFireball = {
        id: state.nextId++,
        x: start.x,
        y: start.y,
        dir: player.facing,
        sinceMoveMs: 0,
        travelled: 1,
    };
    events.push({ type: 'fire' });
    if (resolveFireball(state, fireball, events)) {
        state.fireballs.push(fireball);
    }
};

const advanceFireballs = (state: IQuestState, dtMs: number, events: QuestEvent[]) => {
    state.fireballs = state.fireballs.filter((fireball) => {
        fireball.sinceMoveMs += dtMs;
        while (fireball.sinceMoveMs >= FIREBALL_STEP_MS) {
            fireball.sinceMoveMs -= FIREBALL_STEP_MS;
            const next = step(fireball, fireball.dir);
            fireball.x = next.x;
            fireball.y = next.y;
            fireball.travelled += 1;
            if (!resolveFireball(state, fireball, events)) return false;
        }
        return true;
    });
};

const manhattan = (a: IQuestPos, b: IQuestPos) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

const chooseEnemyDirection = (state: IQuestState, enemy: IQuestEnemy): QuestDirection | null => {
    const open = DIRECTIONS.filter((dir) => isEnemyWalkable(state, step(enemy, dir), enemy)
        // An enemy may step onto the buddy — that is how it hurts — even though the buddy's
        // tile is otherwise "occupied".
        || samePos(step(enemy, dir), state.player));
    const canGo = (dir: QuestDirection) => open.includes(dir);
    if (!open.length) return null;

    const { chaseRange } = ENEMY_BEHAVIOR[enemy.kind];
    if (chaseRange > 0 && manhattan(enemy, state.player) <= chaseRange) {
        // Follow the maze toward the buddy, not a straight line through walls.
        const distances = getDistances(state.tiles, state.player, (x, y) => isStandable(state, { x, y }));
        const best = open
            .map((dir) => ({ dir, distance: distances.get(`${step(enemy, dir).x},${step(enemy, dir).y}`) }))
            .filter((option): option is { dir: QuestDirection; distance: number } => option.distance !== undefined)
            .sort((a, b) => a.distance - b.distance)[0];
        if (best && best.distance <= chaseRange + 2) return best.dir;
    }

    if (enemy.kind === 'excuse') {
        if (canGo(enemy.dir)) return enemy.dir;
        if (canGo(OPPOSITE_DIRECTION[enemy.dir])) return OPPOSITE_DIRECTION[enemy.dir];
    }

    // Wander: usually keep going, sometimes turn, rarely turn back.
    if (canGo(enemy.dir) && state.rng() < 0.6) return enemy.dir;
    const turns = open.filter((dir) => dir !== OPPOSITE_DIRECTION[enemy.dir]);
    const choices = turns.length ? turns : open;
    return choices[Math.floor(state.rng() * choices.length)];
};

const advanceEnemies = (state: IQuestState, dtMs: number, events: QuestEvent[]) => {
    state.enemies.forEach((enemy) => {
        if (enemy.isDefeated) return;
        enemy.sinceMoveMs += dtMs;
        const { stepMs } = ENEMY_BEHAVIOR[enemy.kind];
        if (enemy.sinceMoveMs < stepMs) return;
        enemy.sinceMoveMs -= stepMs;
        const dir = chooseEnemyDirection(state, enemy);
        if (!dir) return;
        enemy.dir = dir;
        const next = step(enemy, dir);
        enemy.x = next.x;
        enemy.y = next.y;
        // Walked into a fireball's tile: the fireball wins.
        const fireball = state.fireballs.find((candidate) => samePos(candidate, enemy));
        if (fireball) {
            enemy.isDefeated = true;
            state.enemiesDefeated += 1;
            state.fireballs = state.fireballs.filter((candidate) => candidate !== fireball);
            events.push({
                type: 'defeat', kind: enemy.kind, x: enemy.x, y: enemy.y,
            });
            return;
        }
    });
};

/**
 * Advance the game by `dtMs`. Returns the events that happened; an empty list with an unchanged
 * clock second means nothing on screen needs to change.
 */
export const tickQuest = (state: IQuestState, input: IQuestInput, dtMs: number): QuestEvent[] => {
    const events: QuestEvent[] = [];
    if (state.status !== 'playing') return events;
    // A long frame (the app was backgrounded) must not teleport enemies across the map.
    const dt = Math.max(0, Math.min(dtMs, 100));
    state.elapsedMs += dt;

    const { player } = state;
    player.invulnerableMs = Math.max(0, player.invulnerableMs - dt);
    player.airborneMs = Math.max(0, player.airborneMs - dt);
    state.moveCooldownMs = Math.max(0, state.moveCooldownMs - dt);
    state.fireCooldownMs = Math.max(0, state.fireCooldownMs - dt);

    // Opening a chest is instant; a jump waits for the step in progress to finish, so a press
    // right after a step is kept rather than dropped.
    if (state.queuedAction && (state.moveCooldownMs <= 0 || chestAt(state, step(player, player.facing)))) {
        state.queuedAction = false;
        act(state, events);
    }
    if (state.queuedFire) {
        state.queuedFire = false;
        spitFire(state, events);
    }
    if (state.status === 'playing' && state.moveCooldownMs <= 0) {
        const direction = state.queuedDirection || input.heldDirection;
        state.queuedDirection = null;
        if (direction) movePlayer(state, direction, events);
    }

    if (state.status === 'playing') advanceFireballs(state, dt, events);
    if (state.status === 'playing') advanceEnemies(state, dt, events);
    // One place decides contact, whoever moved: the buddy onto an enemy, an enemy onto the
    // buddy, or a landing where an enemy walked in during the jump. hurtPlayer ignores it while
    // the buddy is airborne or still blinking from the last hit.
    if (state.status === 'playing' && enemyAt(state, player)) hurtPlayer(state, events);

    return events;
};

export interface IQuestScore {
    completion: number;
    speedBonus: number;
    enemyBonus: number;
    total: number;
}

/** Points for finishing, for speed (under a three-minute par) and for each bad habit beaten. */
export const computeQuestScore = ({ elapsedMs, enemiesDefeated }: { elapsedMs: number; enemiesDefeated: number }): IQuestScore => {
    const seconds = Math.floor(Math.max(0, elapsedMs) / 1000);
    const speedBonus = Math.max(0, SCORE_PAR_SECONDS - seconds) * SCORE_PER_SECOND_UNDER_PAR;
    const enemyBonus = Math.max(0, enemiesDefeated) * SCORE_PER_ENEMY;
    return {
        completion: SCORE_COMPLETION,
        speedBonus,
        enemyBonus,
        total: SCORE_COMPLETION + speedBonus + enemyBonus,
    };
};
