import { BrandVariations } from '../constants/enums/Branding';

/**
 * Leaderboard leagues — the ladder a brand's weekly board is split into once leagues are active for
 * that brand. Each brand climbs its own themed ladder, lowest league first:
 *
 *   - Friends with Habits changes colour, like its chameleon: Moss, Jade, Amber, Coral, Sapphire,
 *     and finally Prism, every colour at once. (The ids still say seedling…evergreen — the ladder
 *     was first themed on plants, and ids are never renamed; see below.)
 *   - Therr explores: a wanderer becomes a legend of the map.
 *
 * Shared by the backend (which persists the ids and computes promotion/relegation at each
 * weekly close) and the clients (which draw each league's badge in its colour and name it from
 * the locale dictionaries).
 *
 * ## Ids are persisted — never rename or reorder one
 *
 * `id` is written to `main.userLeaderboardLeagues.league` and to
 * `main.leaderboardPeriodResults.leagueFrom` / `leagueTo`. Renaming an id strands every user in
 * it (an unknown id is read as the lowest league); reordering silently promotes or demotes people.
 * To rebrand a league, change its display name in the client locale dictionaries
 * (`pages.leaderboard.leagues.names.<brand>.<id>`) and keep the id. Appending a new top league is
 * safe.
 *
 * Ids must be unique within a brand and at most 50 characters (the column width).
 */

export interface ILeaderboardLeague {
    /** Persisted identifier. Stable forever — see the note above. */
    id: string;
    /**
     * Plain-text stand-in for the league's badge, for surfaces that cannot draw one (a push or an
     * email subject). The app draws the badge (TherrMobile components/LeagueBadge) instead.
     */
    emoji: string;
    /**
     * The league's colour: the badge's face, rim and ornaments are shaded from it. Must hold white
     * artwork on top of it, and read on both light and dark surfaces.
     */
    color: string;
}

// Displayed as Moss, Jade, Amber, Coral, Sapphire, Prism (pages.leaderboard.leagues.names.habits).
const HABITS_LEAGUES: ReadonlyArray<ILeaderboardLeague> = [
    { id: 'seedling', emoji: '🍃', color: '#6E8B2D' },
    { id: 'sprout', emoji: '💚', color: '#13A36E' },
    { id: 'sapling', emoji: '🧡', color: '#E08E0B' },
    { id: 'bloom', emoji: '🪸', color: '#EE5E54' },
    { id: 'oak', emoji: '💎', color: '#2F62D6' },
    { id: 'evergreen', emoji: '🌈', color: '#7A4FC9' },
];

const THERR_LEAGUES: ReadonlyArray<ILeaderboardLeague> = [
    { id: 'wanderer', emoji: '🥾', color: '#8D6E63' },
    { id: 'scout', emoji: '🔭', color: '#5C6BC0' },
    { id: 'pathfinder', emoji: '🧭', color: '#1E88E5' },
    { id: 'trailblazer', emoji: '⛰️', color: '#00897B' },
    { id: 'cartographer', emoji: '🗺️', color: '#F4511E' },
    { id: 'legend', emoji: '🌟', color: '#FFB300' },
];

/**
 * Leagues per brand, lowest first. A brand without an entry has no leagues;
 * `getLeaderboardLeagues` returns an empty list for it and every caller treats that as
 * "leagues off".
 */
export const LEADERBOARD_LEAGUES_BY_BRAND: { [brand: string]: ReadonlyArray<ILeaderboardLeague> } = {
    [BrandVariations.HABITS]: HABITS_LEAGUES,
    [BrandVariations.THERR]: THERR_LEAGUES,
};

export const getLeaderboardLeagues = (
    brandVariation?: BrandVariations | string | null,
): ReadonlyArray<ILeaderboardLeague> => (brandVariation && LEADERBOARD_LEAGUES_BY_BRAND[brandVariation]) || [];

/** The league every user starts in (and the one an unknown/legacy id is read as). */
export const getLowestLeaderboardLeague = (
    brandVariation?: BrandVariations | string | null,
): ILeaderboardLeague | undefined => getLeaderboardLeagues(brandVariation)[0];

/**
 * 0-based position of a league on its brand's ladder (0 = lowest). An unknown, null or legacy id
 * resolves to 0, the lowest league — never -1 — so a stored id that no longer exists can only ever
 * cost a user ground, never crash a read. Returns -1 only when the brand has no leagues at all.
 */
export const getLeaderboardLeagueIndex = (
    brandVariation: BrandVariations | string | null | undefined,
    leagueId?: string | null,
): number => {
    const leagues = getLeaderboardLeagues(brandVariation);
    if (!leagues.length) return -1;
    const index = leagueId ? leagues.findIndex((league) => league.id === leagueId) : -1;
    return index < 0 ? 0 : index;
};

/**
 * The league a stored id resolves to for a brand — the lowest league for null/unknown ids.
 * Undefined only when the brand has no leagues.
 */
export const resolveLeaderboardLeague = (
    brandVariation: BrandVariations | string | null | undefined,
    leagueId?: string | null,
): ILeaderboardLeague | undefined => {
    const index = getLeaderboardLeagueIndex(brandVariation, leagueId);
    return index < 0 ? undefined : getLeaderboardLeagues(brandVariation)[index];
};
