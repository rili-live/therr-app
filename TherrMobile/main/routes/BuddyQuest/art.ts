import { QuestBiome, QuestEnemyKind, QuestRelicId } from './level';

/**
 * Buddy Quest's pixel art: the bad habits, the relics, the chests, the Great Branch (B) and the
 * nest the buddy starts from (A). Same format as the habit companion's sprites
 * (components/HabitCompanion/sprites.ts): one character per pixel, `.` transparent, every other
 * character a key into the sprite's palette. Every grid is ART_SIZE square.
 *
 * The buddy itself is the user's own habit companion, drawn from COMPANION_SPRITES at its current
 * growth stage, so the hero is whatever the user has grown.
 *
 * Unlike the companion, these colors are fixed rather than theme tokens: they are the game
 * world's, and they sit on the world's own ground (QUEST_BIOME_COLORS), not on the app surface.
 */

export const ART_SIZE = 12;

export interface IPixelArt {
    rows: ReadonlyArray<string>;
    palette: { [key: string]: string };
}

const OUTLINE = '#2B2340';

export const ENEMY_ART: Record<QuestEnemyKind, IPixelArt> = {
    // A sleepy slime: eyes shut, mouth open in a yawn. Drifts about at random.
    snooze: {
        rows: [
            '............',
            '............',
            '.....KK.....',
            '....KSSK....',
            '...KSWSSK...',
            '..KSWSSSSK..',
            '..KSSSSSSK..',
            '.KSKKSSKKSK.',
            '.KSSSSSSSSK.',
            '.KSSSRRSSSK.',
            '.KsSSSSSSsK.',
            '..KKKKKKKK..',
        ],
        palette: {
            K: OUTLINE, S: '#9C8CF0', s: '#7562D6', W: '#FFFFFF', R: '#E8708A',
        },
    },
    // A little phone with bat wings and a glare. Notices the buddy and follows it.
    doomscroll: {
        rows: [
            '............',
            '.K........K.',
            'KMK.KKKK.KMK',
            'KMMKPPPPKMMK',
            'KMMKEPPEKMMK',
            '.KMKPPPPKMK.',
            '..KKPRRPKK..',
            '...KPPPPK...',
            '...KDDDDK...',
            '...KDWWDK...',
            '....KKKK....',
            '....K..K....',
        ],
        palette: {
            K: OUTLINE, M: '#5A4680', P: '#7FE3F0', E: '#1B1530', R: '#E8506A', D: '#8A8FA3', W: '#DDE3EE',
        },
    },
    // A beetle with a hard shell of reasons. Paces back and forth.
    excuse: {
        rows: [
            '............',
            '..K......K..',
            '...K....K...',
            '...KKKKKK...',
            '..KHWHHWHK..',
            '..KHEHHEHK..',
            '.KKKKKKKKKK.',
            'KOLOOKKOOLOK',
            'KOOOOKKOOOOK',
            'KOOLOKKOLOOK',
            '.KOOOKKOOOK.',
            'K.KKK..KKK.K',
        ],
        palette: {
            K: '#22182A', H: '#3A2E3F', W: '#FFFFFF', E: '#111111', O: '#E8743B', L: '#F6B26B',
        },
    },
};

export const RELIC_ART: Record<QuestRelicId, IPixelArt> = {
    focusFeather: {
        rows: [
            '............',
            '........KK..',
            '.......KTTK.',
            '......KTTLK.',
            '.....KTTLK..',
            '....KTTLK...',
            '...KTTLK....',
            '..KTTLK.....',
            '..KTLK......',
            '.KKKK.......',
            '.K..........',
            '............',
        ],
        palette: { K: '#1F4E5A', T: '#3CC6C0', L: '#D9FBF7' },
    },
    gritStone: {
        rows: [
            '............',
            '............',
            '....KKKK....',
            '...KLLSSK...',
            '..KLSSSSSK..',
            '..KSSSSSSK..',
            '..KSSSSSDK..',
            '..KDSSSDDK..',
            '...KDDDDK...',
            '....KKKK....',
            '............',
            '............',
        ],
        palette: {
            K: '#2E2A3A', L: '#D7D2E6', S: '#9A92B4', D: '#6C6486',
        },
    },
    sparkSeed: {
        rows: [
            '............',
            '.....Y......',
            '....YWY.....',
            '.....Y.KK...',
            '......KOOK..',
            '.....KOLOOK.',
            '.....KOOOOK.',
            '....KOOOOK..',
            '....KOOOK...',
            '....KOOK....',
            '.....KK.....',
            '............',
        ],
        palette: {
            K: '#5A3A12', O: '#E2A33A', L: '#F8DC8C', Y: '#FFE066', W: '#FFFFFF',
        },
    },
    calmShell: {
        rows: [
            '............',
            '............',
            '....KKKK....',
            '...KPLPLK...',
            '..KPLPLPLK..',
            '..KLPLPLPK..',
            '..KPLPLPLK..',
            '...KPLPLK...',
            '....KDDK....',
            '...KDDDDK...',
            '....KKKK....',
            '............',
        ],
        palette: {
            K: '#6A3045', P: '#F59AB5', L: '#FFD3DF', D: '#D96F8F',
        },
    },
    dawnDew: {
        rows: [
            '............',
            '.....KK.....',
            '....KBBK....',
            '....KBBK....',
            '...KBWBBK...',
            '...KBWBBK...',
            '..KBBBBBBK..',
            '..KBBBBBDK..',
            '..KBBBBDDK..',
            '...KBDDDK...',
            '....KKKK....',
            '............',
        ],
        palette: {
            K: '#1E3A66', B: '#5FA8F0', D: '#3A78C8', W: '#FFFFFF',
        },
    },
    braveBerry: {
        rows: [
            '............',
            '......GG....',
            '.....GGK....',
            '....KKKK....',
            '...KRRRRK...',
            '..KRWRRRRK..',
            '..KRRRRRRK..',
            '..KRRRRRDK..',
            '..KRRRRDDK..',
            '...KRDDDK...',
            '....KKKK....',
            '............',
        ],
        palette: {
            K: '#4A1420', R: '#E5404F', D: '#B52A3A', W: '#FFFFFF', G: '#4CAF50',
        },
    },
};

const CHEST_PALETTE = {
    K: '#3B2A1C', B: '#B7793E', b: '#8A5528', G: '#F2C14E', E: '#2A1E14',
};

export const CHEST_CLOSED_ART: IPixelArt = {
    rows: [
        '............',
        '............',
        '..KKKKKKKK..',
        '.KBBBBBBBBK.',
        '.KBBBBBBBBK.',
        '.KbbbbbbbbK.',
        'KKGGGKKGGGKK',
        'KBBBBGGBBBBK',
        'KBBBBBBBBBBK',
        'KbbbbbbbbbbK',
        'KKKKKKKKKKKK',
        '............',
    ],
    palette: CHEST_PALETTE,
};

export const CHEST_OPEN_ART: IPixelArt = {
    rows: [
        '..KKKKKKKK..',
        '.KbbbbbbbbK.',
        '.KBBBBBBBBK.',
        '..KKKKKKKK..',
        '............',
        'KKKKKKKKKKKK',
        'KEEEEEEEEEEK',
        'KGGGGGGGGGGK',
        'KBBBBBBBBBBK',
        'KbbbbbbbbbbK',
        'KKKKKKKKKKKK',
        '............',
    ],
    palette: CHEST_PALETTE,
};

const GOAL_ROWS = [
    '....LLLL....',
    '..LLGGGGLL..',
    '.LGGGLLGGGL.',
    'LGGKKKKKKGGL',
    'LGKYYYYYYKGL',
    '.GKYYWWYYKG.',
    '..KYYWWYYK..',
    '..KYYYYYYK..',
    '..KYYYYYYK..',
    'BBKKKKKKKKBB',
    'bbbbbbbbbbbb',
    '............',
];

const GOAL_BASE_PALETTE = {
    L: '#9BE07A', G: '#55A84A', K: '#2E4A2A', B: '#8A5A34', b: '#5E3C22',
};

/** The Great Branch (B). Its doorway glows once all three relics are in hand. */
export const getGoalArt = (isReady: boolean): IPixelArt => ({
    rows: GOAL_ROWS,
    palette: {
        ...GOAL_BASE_PALETTE,
        Y: isReady ? '#FFE27A' : '#6E7A6A',
        W: isReady ? '#FFFFFF' : '#8A9486',
    },
});

/** The nest the buddy sets out from (A). */
export const NEST_ART: IPixelArt = {
    rows: [
        '............',
        '............',
        '............',
        '............',
        '............',
        '............',
        '............',
        '............',
        '.BB.B..B.BB.',
        'BbBBbBBbBBbB',
        '.BbbbbbbbbB.',
        '..BBBBBBBB..',
    ],
    palette: { B: '#A8763F', b: '#7A5228' },
};

export interface IQuestBiomeColors {
    border: string;
    floor: string;
    floorAlt: string;
    wall: string;
    wallTop: string;
    pit: string;
    pitShine: string;
    bush: string;
    bushDot: string;
    /** Text drawn on the world, e.g. the overlay scrim's tint. */
    ink: string;
}

export const QUEST_BIOME_COLORS: Record<QuestBiome, IQuestBiomeColors> = {
    meadow: {
        border: '#2F5A2C',
        floor: '#CFE8B4',
        floorAlt: '#C4E1A7',
        wall: '#4E8A4A',
        wallTop: '#6FAF5E',
        pit: '#3C6E9E',
        pitShine: '#7FB2DE',
        bush: '#3F7A35',
        bushDot: '#E86A6A',
        ink: '#1E3A1C',
    },
    autumn: {
        border: '#6E3420',
        floor: '#F1DDB0',
        floorAlt: '#EAD29E',
        wall: '#B3542E',
        wallTop: '#D9773F',
        pit: '#5A4A7A',
        pitShine: '#8F7FB8',
        bush: '#8A6A1E',
        bushDot: '#F2C14E',
        ink: '#3A1A10',
    },
    twilight: {
        border: '#15122A',
        floor: '#5A5288',
        floorAlt: '#524A7E',
        wall: '#241F3D',
        wallTop: '#3A3260',
        pit: '#0F0C1F',
        pitShine: '#6B5FB0',
        bush: '#2F6B5A',
        bushDot: '#FFE27A',
        ink: '#F0ECFF',
    },
    frost: {
        border: '#3E5A70',
        floor: '#E6F1F7',
        floorAlt: '#DAE9F2',
        wall: '#6C8FA8',
        wallTop: '#9CB9CC',
        pit: '#2B5C80',
        pitShine: '#A7D3EE',
        bush: '#3F7A6A',
        bushDot: '#FFFFFF',
        ink: '#1A2E3C',
    },
};

/**
 * A sprite cropped to its drawn pixels and padded back to a square, sitting on its bottom edge,
 * so a small creature on a big canvas (the habit companion is 24x24 with room to grow) fills
 * a game tile instead of floating in the middle of it.
 */
export const cropToSquare = (rows: ReadonlyArray<string>): string[] => {
    let top = rows.length;
    let bottom = -1;
    let left = Infinity;
    let right = -1;
    rows.forEach((row, y) => {
        row.split('').forEach((char, x) => {
            if (char === '.') return;
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
            left = Math.min(left, x);
            right = Math.max(right, x);
        });
    });
    if (bottom < 0) return [...rows];
    const width = right - left + 1;
    const height = bottom - top + 1;
    const side = Math.max(width, height);
    const padLeft = Math.floor((side - width) / 2);
    const padRight = side - width - padLeft;
    const cropped = rows.slice(top, bottom + 1)
        .map((row) => `${'.'.repeat(padLeft)}${row.slice(left, right + 1)}${'.'.repeat(padRight)}`);
    return [...Array.from({ length: side - height }, () => '.'.repeat(side)), ...cropped];
};
