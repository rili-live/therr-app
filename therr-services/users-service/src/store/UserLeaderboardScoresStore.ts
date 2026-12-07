import KnexBuilder, { Knex } from 'knex';
import { AccessLevels } from 'therr-js-utilities/constants';
import { getLeaderboardLeagueIndex, getLeaderboardLeagues } from 'therr-js-utilities/config';
import BrandScopedStore, { BrandValue } from './BrandScopedStore';
import { IConnection } from './connection';
import { USER_LEADERBOARD_LEAGUES_TABLE_NAME } from './UserLeaderboardLeaguesStore';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

// eslint-disable-next-line therr/no-direct-brand-scoped-table -- this is the sanctioned canonical reference
export const USER_LEADERBOARD_SCORES_TABLE_NAME = 'main.userLeaderboardScores';
const USERS_TABLE_NAME = 'main.users';

export interface IDBLeaderboardScore {
    id: string;
    userId: string;
    brandVariation: string;
    periodStart: string;
    points: number;
    createdAt: Date;
    updatedAt: Date;
}

export interface ILeaderboardEntry {
    userId: string;
    points: number;
    userName: string;
    firstName?: string;
    lastName?: string;
    media?: any;
    /** Stored league id; null means never moved (the brand's lowest league). */
    league?: string | null;
}

interface IGetTopScoresArgs {
    periodStart?: string; // omitted → all-time (SUM across periods)
    limit?: number;
    userIds?: string[]; // restrict ranking pool (connections scope)
    league?: string; // restrict ranking pool to one leaderboard league (league scope)
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/**
 * Restrict a (league-joined) query to one league. The lowest league also holds everyone with no
 * stored row and anyone whose stored id is no longer on the ladder — the same rule
 * `getLeaderboardLeagueIndex` applies in code — so SQL and the close never disagree on who is
 * in it.
 */
const applyLeagueFilter = (qb: Knex.QueryBuilder, brand: BrandValue, league?: string) => {
    if (!league) {
        return qb;
    }
    const ladder = getLeaderboardLeagues(brand);
    const leagueIndex = getLeaderboardLeagueIndex(brand, league);
    const leagueColumn = `${USER_LEADERBOARD_LEAGUES_TABLE_NAME}.league`;
    if (leagueIndex <= 0) {
        const higherLeagueIds = ladder.slice(1).map((higherLeague) => higherLeague.id);
        return qb.andWhere((builder) => {
            builder.whereNull(leagueColumn);
            if (higherLeagueIds.length) {
                builder.orWhereNotIn(leagueColumn, higherLeagueIds);
            }
        });
    }
    return qb.andWhere(leagueColumn, ladder[leagueIndex].id);
};

/**
 * Weekly XP aggregates powering the leaderboard. XP is append-only and separate from
 * the spendable coin balance — see the table's migration for the full design rationale.
 * Eligibility (opt-out setting, soft-deleted accounts) is enforced here at read time so
 * the write path stays a blind upsert-increment.
 */
/**
 * Shapes a top-scores row for the response. A private profile (`settingsIsProfilePublic` false)
 * keeps its userName and avatar on the board but not its first/last name, the same rule
 * `sanitizeUserResult` applies everywhere else a user is returned (#3033). The flag itself is
 * selected only to make that call and is not sent on.
 */
export const toPublicLeaderboardEntry = ({ settingsIsProfilePublic, ...row }: any): ILeaderboardEntry => ({
    ...row,
    firstName: settingsIsProfilePublic ? row.firstName : '',
    lastName: settingsIsProfilePublic ? row.lastName : '',
    points: Number(row.points) || 0,
    league: row.league || null,
});

export default class UserLeaderboardScoresStore extends BrandScopedStore {
    constructor(dbConnection: IConnection) {
        // Brand-scoped from creation per docs/NICHE_APP_DATABASE_GUIDELINES.md.
        // Stays in 'shadow' for one release cycle; flip to 'enforce' once shadow logs are clean.
        super(dbConnection, USER_LEADERBOARD_SCORES_TABLE_NAME, 'shadow');
    }

    /**
     * Atomically adds points to a user's score for the given weekly period,
     * creating the row on first activity of the week.
     */
    incrementPoints(brand: BrandValue, userId: string, periodStart: string, points: number) {
        if (!points || points <= 0) {
            return Promise.resolve([] as IDBLeaderboardScore[]);
        }
        const queryString = this.scopedInsert(brand, {
            userId,
            periodStart,
            points: Math.round(points),
        })
            .onConflict(['userId', 'brandVariation', 'periodStart'])
            .merge({
                points: knexBuilder.raw(`"${this.tableName.split('.')[1]}"."points" + excluded."points"`),
                updatedAt: new Date(),
            })
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }

    private applyEligibilityFilters(qb: Knex.QueryBuilder) {
        return qb
            .innerJoin(USERS_TABLE_NAME, `${USERS_TABLE_NAME}.id`, `${this.tableName}.userId`)
            .andWhere(`${USERS_TABLE_NAME}.settingsIsLeaderboardEnabled`, true)
            .andWhere((builder) => {
                builder.where(`${USERS_TABLE_NAME}.settingsIsAccountSoftDeleted`, false)
                    .orWhereNull(`${USERS_TABLE_NAME}.settingsIsAccountSoftDeleted`);
            })
            // Store-review / QA accounts never rank on a public board: a fresh reviewer who checks
            // in a few times can top a small brand's weekly board and push a real user off it.
            .andWhereRaw(`NOT (COALESCE(${USERS_TABLE_NAME}."accessLevels", '[]'::jsonb) @> '["${AccessLevels.TEST_ACCOUNT}"]'::jsonb)`);
    }

    /** LEFT JOIN each score row to its user's stored league for the same brand. */
    private joinLeagues(qb: Knex.QueryBuilder) {
        return qb.leftJoin(USER_LEADERBOARD_LEAGUES_TABLE_NAME, (join) => {
            join.on(`${USER_LEADERBOARD_LEAGUES_TABLE_NAME}.userId`, '=', `${this.tableName}.userId`)
                .andOn(`${USER_LEADERBOARD_LEAGUES_TABLE_NAME}.brandVariation`, '=', `${this.tableName}.brandVariation`);
        });
    }

    /**
     * Every eligible participant of one weekly period with their stored league — the input the
     * weekly close ranks into leagues. Same eligibility as the live board and `closePeriod`.
     */
    getEligibleParticipantsForPeriod(brand: BrandValue, periodStart: string): Promise<{
        userId: string,
        points: number,
        league: string | null,
        reachedAt: Date | null,
    }[]> {
        let queryBuilder = this.scopedQuery(brand)
            .select([
                `${this.tableName}.userId`,
                `${this.tableName}.points`,
                `${this.tableName}.updatedAt as reachedAt`,
                `${USER_LEADERBOARD_LEAGUES_TABLE_NAME}.league`,
            ])
            .andWhere(`${this.tableName}.periodStart`, periodStart);
        queryBuilder = this.joinLeagues(this.applyEligibilityFilters(queryBuilder));

        return this.db.read.query(queryBuilder.toString())
            .then((response) => response.rows.map((row) => ({
                userId: row.userId,
                points: Number(row.points) || 0,
                league: row.league || null,
                reachedAt: row.reachedAt || null,
            })));
    }

    /** How many eligible users have a score row in a weekly period, optionally within one league. */
    countParticipants(brand: BrandValue, { periodStart, league }: { periodStart: string, league?: string }): Promise<number> {
        let queryBuilder = this.scopedQuery(brand)
            .count(`${this.tableName}.userId as count`)
            .andWhere(`${this.tableName}.periodStart`, periodStart);
        queryBuilder = this.applyEligibilityFilters(queryBuilder);
        if (league) {
            queryBuilder = applyLeagueFilter(this.joinLeagues(queryBuilder), brand, league);
        }

        return this.db.read.query(queryBuilder.toString())
            .then((response) => Number(response.rows[0]?.count) || 0);
    }

    /**
     * Ranked top scores for a brand. With periodStart → that week's board; without →
     * all-time board (SUM of all periods). Pass userIds to restrict the pool
     * (connections scope — caller includes the requesting user's own id), or league to rank
     * within one leaderboard league. Every entry carries its stored league id (`league`).
     */
    getTopScores(brand: BrandValue, {
        periodStart,
        limit,
        userIds,
        league,
    }: IGetTopScoresArgs): Promise<ILeaderboardEntry[]> {
        const safeLimit = Math.min(Math.max(limit || DEFAULT_LIMIT, 1), MAX_LIMIT);
        let queryBuilder = this.scopedQuery(brand)
            .select([
                `${this.tableName}.userId`,
                `${USERS_TABLE_NAME}.userName`,
                `${USERS_TABLE_NAME}.firstName`,
                `${USERS_TABLE_NAME}.lastName`,
                `${USERS_TABLE_NAME}.settingsIsProfilePublic`,
                `${USERS_TABLE_NAME}.media`,
                `${USER_LEADERBOARD_LEAGUES_TABLE_NAME}.league`,
            ]);

        queryBuilder = this.applyEligibilityFilters(queryBuilder);
        queryBuilder = applyLeagueFilter(this.joinLeagues(queryBuilder), brand, league);

        if (userIds) {
            if (!userIds.length) {
                return Promise.resolve([]);
            }
            queryBuilder = queryBuilder.whereIn(`${this.tableName}.userId`, userIds);
        }

        if (periodStart) {
            queryBuilder = queryBuilder
                .select(`${this.tableName}.points`)
                .andWhere(`${this.tableName}.periodStart`, periodStart)
                .orderBy(`${this.tableName}.points`, 'desc')
                // Within a tie, whoever reached the score first — the order the weekly league close
                // promotes in (utilities/leaderboardLeagues.ts `compareLeagueParticipants`).
                .orderBy(`${this.tableName}.updatedAt`, 'asc');
        } else {
            queryBuilder = queryBuilder
                .sum(`${this.tableName}.points as points`)
                .groupBy([
                    `${this.tableName}.userId`,
                    `${USERS_TABLE_NAME}.userName`,
                    `${USERS_TABLE_NAME}.firstName`,
                    `${USERS_TABLE_NAME}.lastName`,
                    `${USERS_TABLE_NAME}.settingsIsProfilePublic`,
                    `${USERS_TABLE_NAME}.media`,
                    `${USER_LEADERBOARD_LEAGUES_TABLE_NAME}.league`,
                ])
                .orderBy('points', 'desc');
        }

        const queryString = queryBuilder
            // Deterministic tie-break so pagination/ranks are stable within a tie
            .orderBy(`${this.tableName}.userId`, 'asc')
            .limit(safeLimit)
            .toString();

        return this.db.read.query(queryString)
            .then((response) => response.rows.map(toPublicLeaderboardEntry));
    }

    /**
     * The requesting user's own points for a period (or all-time when periodStart is
     * omitted). Returns 0 when the user has no activity yet. Not eligibility-filtered —
     * a user always sees their own score, even while opted out of public boards.
     */
    getUserScore(brand: BrandValue, userId: string, periodStart?: string): Promise<number> {
        let queryBuilder = this.scopedQuery(brand)
            .sum(`${this.tableName}.points as points`)
            .andWhere(`${this.tableName}.userId`, userId);

        if (periodStart) {
            queryBuilder = queryBuilder.andWhere(`${this.tableName}.periodStart`, periodStart);
        }

        return this.db.read.query(queryBuilder.toString())
            .then((response) => Number(response.rows[0]?.points) || 0);
    }

    /**
     * 1-based rank of a score within a brand's eligible pool: 1 + count of eligible
     * users strictly ahead. Pass userIds to rank within a connections pool.
     *
     * Pass excludeUserId to omit a user's own row from the count. Rank-milestone
     * detection needs this: it asks for the rank of a *historical* score after the
     * user's row has already been incremented, so without the exclusion the user's
     * own new points count as "ahead of" their old score and inflate the rank by one.
     *
     * Pass league to rank within one leaderboard league.
     */
    getRankForScore(brand: BrandValue, score: number, {
        periodStart,
        userIds,
        excludeUserId,
        league,
    }: { periodStart?: string, userIds?: string[], excludeUserId?: string, league?: string }): Promise<number> {
        if (userIds && !userIds.length) {
            return Promise.resolve(1);
        }

        let queryBuilder;
        if (periodStart) {
            queryBuilder = this.scopedQuery(brand)
                .count(`${this.tableName}.userId as count`)
                .andWhere(`${this.tableName}.periodStart`, periodStart)
                .andWhere(`${this.tableName}.points`, '>', score);
            queryBuilder = this.applyEligibilityFilters(queryBuilder);
            if (league) {
                queryBuilder = applyLeagueFilter(this.joinLeagues(queryBuilder), brand, league);
            }
            if (userIds) {
                queryBuilder = queryBuilder.whereIn(`${this.tableName}.userId`, userIds);
            }
            if (excludeUserId) {
                queryBuilder = queryBuilder.whereNot(`${this.tableName}.userId`, excludeUserId);
            }
        } else {
            // All-time: count users whose summed points exceed the score
            let innerBuilder = this.scopedQuery(brand)
                .select(`${this.tableName}.userId`)
                .sum(`${this.tableName}.points as totalPoints`)
                .groupBy(`${this.tableName}.userId`);
            innerBuilder = this.applyEligibilityFilters(innerBuilder);
            if (league) {
                innerBuilder = applyLeagueFilter(this.joinLeagues(innerBuilder), brand, league);
            }
            if (userIds) {
                innerBuilder = innerBuilder.whereIn(`${this.tableName}.userId`, userIds);
            }
            if (excludeUserId) {
                innerBuilder = innerBuilder.whereNot(`${this.tableName}.userId`, excludeUserId);
            }
            queryBuilder = knexBuilder
                .count('sub.userId as count')
                .from(innerBuilder.having(knexBuilder.raw(`SUM("${this.tableName.split('.')[1]}"."points") > ?`, [score])).as('sub'));
        }

        return this.db.read.query(queryBuilder.toString())
            .then((response) => 1 + (Number(response.rows[0]?.count) || 0));
    }

    /**
     * Eligible users on a weekly board scoring below `targetPoints` by at most `maxGap`, who
     * have not muted leaderboard alerts. With targetPoints = the third-highest score, these
     * are exactly the users who would reach the podium by tying it (competition ranking:
     * tying #3 makes you #3). Includes what the podium-within-reach push needs to schedule
     * and localize itself.
     */
    getUsersWithinReachOfScore(brand: BrandValue, {
        periodStart,
        targetPoints,
        maxGap,
        league,
    }: {
        periodStart: string,
        targetPoints: number,
        maxGap: number,
        league?: string,
    }): Promise<{
        userId: string,
        points: number,
        settingsLocale?: string | null,
        settingsTimezone?: string | null,
        settingsQuietHoursStart?: string | null,
        settingsQuietHoursEnd?: string | null,
    }[]> {
        if (targetPoints <= 0 || maxGap <= 0) {
            return Promise.resolve([]);
        }
        let queryBuilder = this.scopedQuery(brand)
            .select([
                `${this.tableName}.userId`,
                `${this.tableName}.points`,
                `${USERS_TABLE_NAME}.settingsLocale`,
                `${USERS_TABLE_NAME}.settingsTimezone`,
                `${USERS_TABLE_NAME}.settingsQuietHoursStart`,
                `${USERS_TABLE_NAME}.settingsQuietHoursEnd`,
            ])
            .andWhere(`${this.tableName}.periodStart`, periodStart)
            .andWhere(`${this.tableName}.points`, '<', targetPoints)
            .andWhere(`${this.tableName}.points`, '>=', Math.max(targetPoints - maxGap, 1))
            // Mutes on an explicit false only; null is a row that predates the column.
            .andWhereRaw(`"${USERS_TABLE_NAME.split('.')[1]}"."settingsPushLeaderboardAlerts" IS DISTINCT FROM false`);
        queryBuilder = this.applyEligibilityFilters(queryBuilder);
        if (league) {
            queryBuilder = applyLeagueFilter(this.joinLeagues(queryBuilder), brand, league);
        }

        return this.db.read.query(queryBuilder.orderBy(`${this.tableName}.points`, 'desc').toString())
            .then((response) => response.rows.map((row) => ({
                ...row,
                points: Number(row.points) || 0,
            })));
    }

    /**
     * Eligible users the climber just pushed from exactly `rank` to `rank + 1` on a weekly
     * board, by moving from prevPoints to newPoints.
     *
     * A climb shifts another user's rank only if it jumps them: their score s satisfies
     * prevPoints <= s < newPoints. Such a user's rank goes from 1 + A to 2 + A, where A is
     * the number of OTHER users (climber excluded) strictly ahead of them — which is what
     * RANK() over the climber-less pool computes. So "was exactly `rank`, now one worse" is
     * that window rank equalling `rank` within the jumped score band. Ties at `rank` all
     * fall together, matching how getRankForScore ranks them.
     *
     * Users who muted leaderboard alerts are dropped only AFTER ranking: they are still on
     * the board, and ranking without them would mis-rank everyone below.
     */
    getUsersDisplacedFromRank(brand: BrandValue, {
        periodStart,
        rank,
        climberUserId,
        prevPoints,
        newPoints,
        league,
    }: {
        periodStart: string,
        rank: number,
        climberUserId: string,
        prevPoints: number,
        newPoints: number,
        league?: string,
    }): Promise<{
        userId: string,
        points: number,
        settingsLocale?: string | null,
        settingsTimezone?: string | null,
        settingsQuietHoursStart?: string | null,
        settingsQuietHoursEnd?: string | null,
    }[]> {
        if (newPoints <= prevPoints) {
            return Promise.resolve([]);
        }
        const pointsColumn = `"${this.tableName.split('.')[1]}"."points"`;
        let rankedPool = this.scopedQuery(brand)
            .select([
                `${this.tableName}.userId`,
                `${this.tableName}.points`,
                `${USERS_TABLE_NAME}.settingsLocale`,
                `${USERS_TABLE_NAME}.settingsTimezone`,
                `${USERS_TABLE_NAME}.settingsQuietHoursStart`,
                `${USERS_TABLE_NAME}.settingsQuietHoursEnd`,
                `${USERS_TABLE_NAME}.settingsPushLeaderboardAlerts`,
                knexBuilder.raw(`RANK() OVER (ORDER BY ${pointsColumn} DESC) AS "boardRank"`),
            ])
            .andWhere(`${this.tableName}.periodStart`, periodStart)
            .whereNot(`${this.tableName}.userId`, climberUserId);
        rankedPool = this.applyEligibilityFilters(rankedPool);
        if (league) {
            // Ranked within the league: "dropped from #3" means the league's podium.
            rankedPool = applyLeagueFilter(this.joinLeagues(rankedPool), brand, league);
        }

        const queryString = knexBuilder
            .select([
                'ranked.userId',
                'ranked.points',
                'ranked.settingsLocale',
                'ranked.settingsTimezone',
                'ranked.settingsQuietHoursStart',
                'ranked.settingsQuietHoursEnd',
            ])
            .from(rankedPool.as('ranked'))
            .where('ranked.boardRank', rank)
            .andWhere('ranked.points', '>=', prevPoints)
            .andWhere('ranked.points', '<', newPoints)
            // Mutes on an explicit false only; null is a row that predates the column.
            .andWhereRaw('"ranked"."settingsPushLeaderboardAlerts" IS DISTINCT FROM false')
            .toString();

        return this.db.read.query(queryString)
            .then((response) => response.rows.map((row) => ({
                ...row,
                points: Number(row.points) || 0,
            })));
    }
}
