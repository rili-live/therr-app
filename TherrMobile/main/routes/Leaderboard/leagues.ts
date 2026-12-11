import { ILeaderboardLeague, getLeaderboardLeagues, resolveLeaderboardLeague } from 'therr-js-utilities/config';

/**
 * Leaderboard leagues on the client: the requester's league as `GET /users/leaderboards` describes
 * it (null while leagues are not running for the brand), plus the display helpers the board uses.
 *
 * Each brand climbs its own branded ladder of leagues (therr-js-utilities/config
 * `LEADERBOARD_LEAGUES_BY_BRAND`): the ids, emoji and colours come from there; the names come from
 * the locale dictionaries under `pages.leaderboard.leagues.names.<brand>.<id>`, so a league is
 * renamed per locale without touching the id the server stores.
 */
export interface ILeaderboardLeagueStatus {
    /** The requester's league id. */
    id: string;
    /** 0-based position on the brand's ladder (0 = lowest). */
    leagueIndex: number;
    leagueCount: number;
    /** People in this league with XP this week. */
    size: number;
    /** How many the weekly close would move up / down if the week ended now. */
    promoteCount: number;
    demoteCount: number;
}

export type LeagueZone = 'promote' | 'demote' | null;

export const getLeagueNameKey = (brand: string, leagueId: string) => `pages.leaderboard.leagues.names.${brand}.${leagueId}`;

/** The league a stored id resolves to on this brand's ladder (the lowest one for null/unknown ids). */
export const resolveLeague = (brand: string, leagueId?: string | null): ILeaderboardLeague | undefined => (
    resolveLeaderboardLeague(brand, leagueId)
);

/** The league `offset` steps from `leagueIndex` on the ladder, or undefined past either end. */
export const getNeighbourLeague = (brand: string, leagueIndex: number, offset: 1 | -1): ILeaderboardLeague | undefined => (
    getLeaderboardLeagues(brand)[leagueIndex + offset]
);

/**
 * Whether a row on the league board currently sits in the promotion or relegation zone. Mirrors the
 * server's rule (utilities/leaderboardLeagues.ts `computeLeagueResults`), promotion checked first:
 *
 *   - promotion goes by `position`, the row's 1-based place in the board's order. Exactly
 *     `promoteCount` move up, and the server orders a tie by who reached the score first — the
 *     order the close promotes in — so two rows sharing a rank can land on either side of the line.
 *   - relegation goes by the shared competition `rank`, so a tie straddling the line is spared.
 */
export const getLeagueZone = (
    rank: number,
    position: number,
    status: ILeaderboardLeagueStatus | null | undefined,
): LeagueZone => {
    if (!status || rank < 1 || position < 1) {
        return null;
    }
    if (status.promoteCount > 0 && position <= status.promoteCount) {
        return 'promote';
    }
    if (status.demoteCount > 0 && rank > status.size - status.demoteCount) {
        return 'demote';
    }
    return null;
};

export type LeagueLine = 'promotion' | 'demotion';

/**
 * The lines drawn directly above the row at `index` of the league board: the promotion line under
 * the last row that moves up, the demotion line over the first row that drops. Both come from
 * `getLeagueZone`, so a line always sits exactly where the row arrows change.
 *
 * A line falls only *between* two rows. When the board's page ends before a line (a league larger
 * than the page), no line is drawn; the rank bar says which side of it the user is on instead.
 */
export const getLeagueLinesAbove = (
    rows: ReadonlyArray<{ rank: number }>,
    index: number,
    status: ILeaderboardLeagueStatus | null | undefined,
): LeagueLine[] => {
    if (!status || index <= 0 || index >= rows.length) {
        return [];
    }
    const zone = getLeagueZone(rows[index].rank, index + 1, status);
    const previousZone = getLeagueZone(rows[index - 1].rank, index, status);
    const lines: LeagueLine[] = [];
    if (previousZone === 'promote' && zone !== 'promote') {
        lines.push('promotion');
    }
    if (zone === 'demote' && previousZone !== 'demote') {
        lines.push('demotion');
    }
    return lines;
};

/**
 * A climb the user just made on the weekly board, carried from the dashboard's rank-up toast into
 * the Leaderboard's route params (#3424). Only that tap carries it, so every other way onto the
 * board opens it settled.
 */
export interface ILeaderboardClimb {
    /** The user's rank before the check-in that moved them. */
    fromRank: number;
    /** Their weekly points before it. */
    fromPoints: number;
    /** The board the climb was measured on: the league id, or null for the global weekly board. */
    leagueId: string | null;
    /** Unique per tap, so a second tap on an open board plays again and a re-render does not. */
    key: number;
}

export interface ILeaderboardClimbPlan {
    key: number;
    fromRank: number;
    toRank: number;
    fromPoints: number;
    toPoints: number;
    /**
     * Rows the user's row slides up through to reach its place. 0 when the row is not on the page:
     * the rank bar under the list counts up in place instead.
     */
    slots: number;
    /** The climb took the user over the promotion line, which pulses once. */
    crossesPromotionLine: boolean;
}

interface IClimbBoard {
    /** The board actually served: a league, the global board, or anything else (no climb there). */
    servedScope: string;
    period: string;
    league: ILeaderboardLeagueStatus | null;
    entries: ReadonlyArray<{ rank: number; points: number; isRequestingUser?: boolean }>;
    currentUser: { rank: number; points: number } | null;
}

/**
 * How to play a climb on the board that just loaded, or null when there is nothing to play: the
 * board is not the one the climb was measured on (a different tab, or the week closed and the user
 * is in a new league), or the user is no longer above where they started.
 */
export const planLeaderboardClimb = (
    climb: ILeaderboardClimb | null | undefined,
    board: IClimbBoard,
): ILeaderboardClimbPlan | null => {
    if (!climb || !board.currentUser || board.period !== 'week') {
        return null;
    }
    const boardLeagueId = board.servedScope === 'league' ? board.league?.id ?? null : null;
    const isSameBoard = board.servedScope === 'league'
        ? boardLeagueId !== null && boardLeagueId === climb.leagueId
        : board.servedScope === 'global' && climb.leagueId === null;
    const toRank = board.currentUser.rank;
    if (!isSameBoard || !(toRank < climb.fromRank)) {
        return null;
    }
    const index = board.entries.findIndex((entry) => entry.isRequestingUser);
    const toPoints = index >= 0 ? board.entries[index].points : board.currentUser.points;
    // A start past the end of the page slides in from just below the last row.
    const slots = index >= 0 ? Math.min(climb.fromRank - toRank, board.entries.length - index) : 0;
    const crossesPromotionLine = board.servedScope === 'league'
        && index >= 0
        && getLeagueZone(toRank, index + 1, board.league) === 'promote'
        && getLeagueZone(climb.fromRank, climb.fromRank, board.league) !== 'promote';

    return {
        key: climb.key,
        fromRank: climb.fromRank,
        toRank,
        fromPoints: Math.min(climb.fromPoints, toPoints),
        toPoints,
        slots,
        crossesPromotionLine,
    };
};
