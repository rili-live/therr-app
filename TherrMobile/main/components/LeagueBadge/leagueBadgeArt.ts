/**
 * League badge artwork — pure geometry, no React, so it can be unit-tested and previewed outside
 * the app. `LeagueBadge.tsx` draws what this returns with react-native-svg.
 *
 * Every badge is the same crest on a 64×64 canvas, dressed up one step per league, so the ladder
 * reads as a climb rather than six unrelated stickers:
 *
 *   tier 0  a faceted scale (hexagon) in the league colour
 *   tier 1  + an inner ring
 *   tier 2  + a pair of leaves either side
 *   tier 3  + a third pair of leaves
 *   tier 4  + a crown
 *   tier 5+ + a sunburst behind it all
 *
 * The top league of any ladder is iridescent (`isTop`) instead of a flat colour: a chameleon's
 * last colour is all of them.
 *
 * The emblem in the middle is the brand's: Friends with Habits wears its chameleon mascot, Therr a
 * compass star. A brand without its own emblem gets the compass.
 */

export type LeagueBadgeEmblem = 'chameleon' | 'compass';

export interface ILeagueBadgeGradient {
    id: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    stops: ReadonlyArray<{ offset: number; color: string; opacity?: number }>;
}

export interface ILeagueBadgeShape {
    d: string;
    /** A colour, or `url(#<gradient id>)`. */
    fill?: string;
    fillOpacity?: number;
    stroke?: string;
    strokeOpacity?: number;
    strokeWidth?: number;
    /** Drawn shifted down by this much (canvas units) — used for the emblem's drop shadow. */
    offsetY?: number;
}

export interface ILeagueBadgeArt {
    gradients: ILeagueBadgeGradient[];
    shapes: ILeagueBadgeShape[];
}

export interface ILeagueBadgeArtOptions {
    /** 0-based position on the brand's ladder (0 = lowest). Drives the ornaments. */
    tier: number;
    /** The top league of the ladder is drawn iridescent. */
    isTop: boolean;
    /** League accent colour (`#RRGGBB`), from therr-js-utilities/config LEADERBOARD_LEAGUES_BY_BRAND. */
    color: string;
    emblem: LeagueBadgeEmblem;
    /** A league the user has not reached yet: drawn in greys, ornaments and all. */
    isLocked?: boolean;
    /**
     * Prefix for gradient ids. SVG ids are document-global on some renderers, so two badges on one
     * screen must not share one.
     */
    idPrefix: string;
}

export const LEAGUE_BADGE_VIEWBOX = 64;

const CENTER_X = 32;
const CENTER_Y = 34;
const OUTER_RADIUS = 22;
const INNER_RADIUS = 18.5;
const RING_RADIUS = 15.5;

const WHITE = '#FFFFFF';
const GOLD = '#F6C445';
const GOLD_DARK = '#B8860B';
// Saturated mid-tones, not pastels, so the white emblem still stands out on the top league.
const IRIDESCENT_STOPS = ['#EC4D6F', '#F29A2E', '#1FAE7B', '#2B86E4', '#7A4ED6'];
const IRIDESCENT_RIM = '#4E318F';
const LOCKED = { base: '#B9BDC6', light: '#D7DAE0', dark: '#9399A5' };

const round = (n: number) => Math.round(n * 100) / 100;

const parseHex = (hex: string): [number, number, number] => {
    const value = hex.replace('#', '');
    const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
    const channels = [0, 2, 4].map((start) => parseInt(full.slice(start, start + 2), 16));
    if (channels.some((channel) => Number.isNaN(channel))) {
        return [128, 128, 128];
    }
    return [channels[0], channels[1], channels[2]];
};

/** Mixes a colour toward white (amount > 0) or black (amount < 0). */
export const shadeColor = (hex: string, amount: number): string => {
    const target = amount > 0 ? 255 : 0;
    const weight = Math.min(1, Math.abs(amount));
    const channels = parseHex(hex).map((channel) => Math.round(channel + (target - channel) * weight));
    return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
};

const point = (x: number, y: number) => `${round(x)} ${round(y)}`;

/** A pointy-top hexagon with softened corners — a chameleon scale, and the crest's body. */
const hexagonPath = (radius: number, cornerRadius: number): string => {
    const corners = [-90, -30, 30, 90, 150, 210].map((deg) => {
        const rad = (deg * Math.PI) / 180;
        return [CENTER_X + radius * Math.cos(rad), CENTER_Y + radius * Math.sin(rad)];
    });
    const towards = (from: number[], to: number[], distance: number) => {
        const dx = to[0] - from[0];
        const dy = to[1] - from[1];
        const length = Math.hypot(dx, dy);
        return [from[0] + (dx / length) * distance, from[1] + (dy / length) * distance];
    };
    let d = '';
    corners.forEach((corner, index) => {
        const previous = corners[(index + corners.length - 1) % corners.length];
        const next = corners[(index + 1) % corners.length];
        const start = towards(corner, previous, cornerRadius);
        const end = towards(corner, next, cornerRadius);
        d += `${index === 0 ? 'M' : 'L'}${point(start[0], start[1])} Q${point(corner[0], corner[1])} ${point(end[0], end[1])} `;
    });
    return `${d}Z`;
};

/** A circle as a path, so every shape is one primitive. */
const circlePath = (cx: number, cy: number, r: number) => (
    `M${point(cx - r, cy)} A${r} ${r} 0 1 0 ${point(cx + r, cy)} A${r} ${r} 0 1 0 ${point(cx - r, cy)} Z`
);

/** An almond leaf from a base point, pointing at `angleDeg` (screen coordinates, y down). */
const leafPath = (baseX: number, baseY: number, length: number, width: number, angleDeg: number) => {
    const rad = (angleDeg * Math.PI) / 180;
    const dirX = Math.cos(rad);
    const dirY = Math.sin(rad);
    const tipX = baseX + dirX * length;
    const tipY = baseY + dirY * length;
    const midX = baseX + dirX * length * 0.5;
    const midY = baseY + dirY * length * 0.5;
    return `M${point(baseX, baseY)} Q${point(midX - dirY * width, midY + dirX * width)} ${point(tipX, tipY)} `
        + `Q${point(midX + dirY * width, midY - dirX * width)} ${point(baseX, baseY)} Z`;
};

/**
 * A wreath of leaves hugging the lower half of the crest, `count` a side, each leaning up along
 * the curve the way laurel grows.
 */
const laurelPaths = (count: number): string[] => {
    const first = 104;
    const step = 27;
    const paths: string[] = [];
    for (let i = 0; i < count; i += 1) {
        const angle = first + i * step;
        const rad = (angle * Math.PI) / 180;
        const baseRadius = OUTER_RADIUS - 1;
        const baseX = CENTER_X + baseRadius * Math.cos(rad);
        const baseY = CENTER_Y + baseRadius * Math.sin(rad);
        // Up along the tangent (angle + 90°), tipped a little outward.
        const leafAngle = angle + 72;
        paths.push(leafPath(baseX, baseY, 11, 3, leafAngle));
        paths.push(leafPath(2 * CENTER_X - baseX, baseY, 11, 3, 180 - leafAngle));
    }
    return paths;
};

const CROWN_PATH = 'M22.5 16 L21 5.5 L27 10.5 L32 2.5 L37 10.5 L43 5.5 L41.5 16 Z';
const CROWN_JEWELS = [circlePath(21, 5.5, 1.7), circlePath(32, 2.5, 1.9), circlePath(43, 5.5, 1.7)].join(' ');

const sunburstPath = (): string => {
    const rays = 16;
    let d = '';
    for (let i = 0; i < rays; i += 1) {
        const angle = (i / rays) * Math.PI * 2 - Math.PI / 2;
        const length = i % 2 === 0 ? 31 : 27;
        const halfWidth = 0.09;
        const tipX = CENTER_X + Math.cos(angle) * length;
        const tipY = CENTER_Y + Math.sin(angle) * length;
        const leftX = CENTER_X + Math.cos(angle - halfWidth) * 12;
        const leftY = CENTER_Y + Math.sin(angle - halfWidth) * 12;
        const rightX = CENTER_X + Math.cos(angle + halfWidth) * 12;
        const rightY = CENTER_Y + Math.sin(angle + halfWidth) * 12;
        d += `M${point(leftX, leftY)} L${point(tipX, tipY)} L${point(rightX, rightY)} Z `;
    }
    return d.trim();
};

// The chameleon, side on, gripping a branch, tail curled — drawn for the 64×64 canvas.
const CHAMELEON_BODY = 'M20.5 37.2 C20.6 30.2 25.6 25.6 32.2 25.4 C35.1 25.3 37.2 25.9 38.9 26.8 '
    + 'L41.4 22.9 L45.9 28.4 C47.6 30.3 47.3 32.7 45.4 33.6 C43 34.7 40.7 35.7 38.6 36.7 '
    + 'C33.6 39.1 25.8 39.9 20.5 37.2 Z';
const CHAMELEON_CREST = 'M25.5 27.6 L27 25.6 L28.2 27 L29.8 25.2 L31 26.7 L32.6 25 L33.6 26.6';
const CHAMELEON_TAIL = 'M21.6 35.6 C16.4 35.5 14.6 40.4 16.4 43.5 C18.1 46.3 22.3 45.6 22 42.6 C21.8 40.7 19.4 40.4 19.1 42.1';
// Bent at the elbow, gripping the branch — straight sticks read as a table, not a lizard.
const CHAMELEON_LEGS = 'M26.6 37.8 L24 40.8 L25.6 44.2 M37.4 36.6 L40.4 39.8 L38.9 43.5';
const CHAMELEON_BRANCH = 'M23 44.9 L45 43.3';
const CHAMELEON_EYE_X = 42.4;
const CHAMELEON_EYE_Y = 29.4;

const COMPASS_STAR = 'M32 18.5 L34.6 31.4 L47.5 34 L34.6 36.6 L32 49.5 L29.4 36.6 L16.5 34 L29.4 31.4 Z';
// The shaded half of each point, so the star reads as faceted rather than flat.
const COMPASS_SHADE = 'M32 18.5 L34.6 31.4 L32 34 Z M47.5 34 L34.6 36.6 L32 34 Z M32 49.5 L29.4 36.6 L32 34 Z '
    + 'M16.5 34 L29.4 31.4 L32 34 Z';

const emblemShapes = (emblem: LeagueBadgeEmblem, accentDark: string): ILeagueBadgeShape[] => {
    if (emblem === 'chameleon') {
        return [
            { d: CHAMELEON_BRANCH, stroke: WHITE, strokeOpacity: 0.7, strokeWidth: 1.8 },
            { d: CHAMELEON_TAIL, stroke: WHITE, strokeWidth: 3 },
            { d: CHAMELEON_LEGS, stroke: WHITE, strokeWidth: 2.4 },
            { d: CHAMELEON_BODY, fill: WHITE },
            { d: CHAMELEON_CREST, stroke: WHITE, strokeWidth: 1.2 },
            { d: circlePath(CHAMELEON_EYE_X, CHAMELEON_EYE_Y, 2.5), fill: accentDark },
            { d: circlePath(CHAMELEON_EYE_X + 0.5, CHAMELEON_EYE_Y - 0.2, 1), fill: WHITE },
        ];
    }
    return [
        { d: COMPASS_STAR, fill: WHITE },
        { d: COMPASS_SHADE, fill: accentDark, fillOpacity: 0.28 },
        { d: circlePath(32, 34, 2.2), fill: accentDark },
    ];
};

export const getLeagueBadgeArt = ({
    tier,
    isTop,
    color,
    emblem: emblemKind,
    isLocked = false,
    idPrefix,
}: ILeagueBadgeArtOptions): ILeagueBadgeArt => {
    const isIridescent = isTop && !isLocked;
    const base = isLocked ? LOCKED.base : color;
    const light = isLocked ? LOCKED.light : shadeColor(color, 0.25);
    const dark = isLocked ? LOCKED.dark : shadeColor(color, -0.3);
    const ornament = isLocked ? LOCKED.dark : shadeColor(color, -0.12);
    const gold = isLocked ? LOCKED.light : GOLD;
    const goldDark = isLocked ? LOCKED.dark : GOLD_DARK;
    const rim = isIridescent ? IRIDESCENT_RIM : dark;

    const faceId = `${idPrefix}-face`;
    const crownId = `${idPrefix}-crown`;
    const gradients: ILeagueBadgeGradient[] = [
        isIridescent
            ? {
                id: faceId,
                x1: 0.1,
                y1: 0,
                x2: 0.9,
                y2: 1,
                stops: IRIDESCENT_STOPS.map((stopColor, index) => ({
                    offset: index / (IRIDESCENT_STOPS.length - 1),
                    color: stopColor,
                })),
            }
            : {
                id: faceId,
                x1: 0,
                y1: 0,
                x2: 0,
                y2: 1,
                stops: [{ offset: 0, color: light }, { offset: 1, color: base }],
            },
        {
            id: crownId,
            x1: 0,
            y1: 0,
            x2: 0,
            y2: 1,
            stops: [{ offset: 0, color: shadeColor(gold, 0.3) }, { offset: 1, color: gold }],
        },
    ];

    const shapes: ILeagueBadgeShape[] = [];

    if (tier >= 5) {
        shapes.push({ d: sunburstPath(), fill: isIridescent ? GOLD : light, fillOpacity: 0.75 });
    }
    if (tier >= 4) {
        shapes.push({ d: CROWN_PATH, fill: `url(#${crownId})`, stroke: goldDark, strokeWidth: 1 });
        shapes.push({ d: CROWN_JEWELS, fill: gold, stroke: goldDark, strokeWidth: 0.8 });
    }
    if (tier >= 2) {
        shapes.push({ d: laurelPaths(tier >= 3 ? 3 : 2).join(' '), fill: ornament, stroke: dark, strokeWidth: 0.8 });
    }

    // The crest: a dark rim, the face, a soft highlight across its upper half.
    shapes.push({ d: hexagonPath(OUTER_RADIUS, 4), fill: rim });
    shapes.push({ d: hexagonPath(INNER_RADIUS, 3.4), fill: `url(#${faceId})` });
    shapes.push({
        d: `M${point(CENTER_X - INNER_RADIUS * 0.866, CENTER_Y - INNER_RADIUS * 0.5)} L${point(CENTER_X, CENTER_Y - INNER_RADIUS)} `
            + `L${point(CENTER_X + INNER_RADIUS * 0.866, CENTER_Y - INNER_RADIUS * 0.5)} `
            + `Q${point(CENTER_X, CENTER_Y - 4)} ${point(CENTER_X - INNER_RADIUS * 0.866, CENTER_Y - INNER_RADIUS * 0.5)} Z`,
        fill: WHITE,
        fillOpacity: 0.16,
    });
    if (tier >= 1) {
        shapes.push({ d: hexagonPath(RING_RADIUS, 2.6), stroke: WHITE, strokeOpacity: 0.45, strokeWidth: 1 });
    }

    // A soft shadow under the emblem keeps it legible on the light top of the face.
    const emblem = emblemShapes(emblemKind, rim);
    emblem.filter((shape) => shape.fill === WHITE || shape.stroke === WHITE).forEach((shape) => {
        shapes.push({
            ...shape,
            fill: shape.fill ? rim : undefined,
            stroke: shape.stroke ? rim : undefined,
            fillOpacity: 0.35,
            strokeOpacity: 0.35,
            offsetY: 1.2,
        });
    });
    shapes.push(...emblem);

    return { gradients, shapes };
};
