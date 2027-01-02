import KnexBuilder, { Knex } from 'knex';
// eslint-disable-next-line import/extensions, import/no-unresolved
import { IAchievement } from 'therr-js-utilities/config';
// eslint-disable-next-line import/extensions, import/no-unresolved
import { IPooledClient, withBrandOnInsert, withTransaction } from 'therr-js-utilities/db';
import BrandScopedStore, { BrandValue } from './BrandScopedStore';
import { IConnection } from './connection';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

// eslint-disable-next-line therr/no-direct-brand-scoped-table -- this is the sanctioned canonical reference
export const USER_ACHIEVEMENTS_TABLE_NAME = 'main.userAchievements';

export interface ICreateUserAchievementParams {
    userId: string;
    achievementId: string;
    achievementClass: string; // ex. explorer, influencer, etc.
    achievementTier: string; // ex. 1_1, 1_2, 2_1, etc.
    completedAt?: Date;
    progressCount: number;
    unclaimedRewardPts?: number;
}

type IResultAction = 'incomplete'
    | 'achievement-tier-completed'
    | 'achievement-tier-already-complete'
    | 'created-first-of-tier'
    | 'created-next-of-tier'
    | 'updated-in-progress-tier';

export interface IDBAchievement extends ICreateUserAchievementParams {
    id: string;
    createdAt: Date;
    updatedAt: Date;
}

export interface ICreateOrUpdateResponse {
    created: IDBAchievement[];
    updated: IDBAchievement[];
    action: IResultAction;
}

export interface IApplyProgressResponse extends ICreateOrUpdateResponse {
    /** Progress already banked on the rung in progress, before this call added to it. */
    priorInProgressCount: number;
}

export type ClaimOutcome = 'claimed' | 'not-found' | 'incomplete' | 'already-claimed';

/** Runs a query: a pool, or the one client that holds a transaction. */
type IQueryRunner = Pick<IPooledClient, 'query'>;

const getAchIdNumber = (id: string) => {
    const arr = id.split('_');
    arr.shift();
    return parseInt(arr.join(''), 10);
};

/**
 * The row that new progress continues from: the highest rung reached. Awards that overlapped before
 * they were locked (#3922) left some users two rows for one rung. The one furthest along wins, so a
 * rung that was already paid is not completed a second time through its twin.
 */
const getLatestAchievement = (rows: IDBAchievement[]): IDBAchievement | undefined => [...rows].sort((a, b) => (
    getAchIdNumber(b.achievementId) - getAchIdNumber(a.achievementId)
    || Number(!!b.completedAt) - Number(!!a.completedAt)
    || b.progressCount - a.progressCount
))[0];

/**
 * Progress still missing before every rung up to `reachedLevel` is complete, given the user's latest
 * row in the tier. 0 once those rungs are complete, so the same level can be reported any number of times.
 */
const getProgressToReachLevel = (
    tierAchievements: (IAchievement & { id: string })[],
    latestAch: IDBAchievement | undefined,
    reachedLevel: number,
): number => {
    const latestIndex = latestAch ? tierAchievements.findIndex((ach) => ach.id === latestAch.achievementId) : -1;
    const banked = tierAchievements.slice(0, latestIndex + 1).reduce((sum, ach, index) => {
        const isInProgress = index === latestIndex && !latestAch?.completedAt;
        return sum + (isInProgress ? (latestAch?.progressCount || 0) : ach.countToComplete);
    }, 0);
    const needed = tierAchievements
        .filter((ach) => ach.countToComplete <= reachedLevel)
        .reduce((sum, ach) => sum + ach.countToComplete, 0);

    return Math.max(0, needed - banked);
};

export default class UserAchievementsStore extends BrandScopedStore<IConnection> {
    constructor(dbConnection: IConnection) {
        // Brand-scoped per docs/NICHE_APP_DATABASE_GUIDELINES.md.
        // Stays in 'shadow' for one release cycle; flip to 'enforce' once shadow logs are clean.
        super(dbConnection, USER_ACHIEVEMENTS_TABLE_NAME, 'shadow');
    }

    get(brand: BrandValue, conditions: { id?: string, achievementId?: string, achievementClass?: string, achievementTier?: string, userId: string }) {
        const queryString = this.scopedQuery(brand)
            .select()
            .where(conditions)
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    // Public-read variant for cross-user profile views: only completed achievements (badges).
    // Privacy boundary — incomplete rows and unclaimed-point details must never reach a non-self viewer.
    getCompleted(brand: BrandValue, conditions: { userId: string }) {
        const queryString = this.scopedQuery(brand)
            .select()
            .where(conditions)
            .whereNotNull('completedAt')
            .orderBy('completedAt', 'desc')
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    getById(brand: BrandValue, id: string) {
        const getAchievementQueryString = this.scopedQuery(brand)
            .select()
            .where({ id })
            .toString();

        return this.db.read.query(getAchievementQueryString).then((response) => response.rows[0]);
    }

    create(brand: BrandValue, paramsList: ICreateUserAchievementParams[], runner: IQueryRunner = this.db.write) {
        this.assertBrand(brand);
        if (!paramsList.length) {
            return Promise.resolve([] as IDBAchievement[]);
        }
        const stamped = paramsList.map((row) => withBrandOnInsert(row as unknown as Record<string, unknown>, brand));
        const queryString = knexBuilder.insert(stamped)
            .into(USER_ACHIEVEMENTS_TABLE_NAME)
            .returning('*')
            .toString();

        return runner.query(queryString).then((response) => response.rows);
    }

    /**
     * Adds progress to a user's tier: fills the rung in progress, then starts the next ones with what
     * is left over.
     *
     * The read and the writes are one step per user, brand, class and tier. An award that overlaps
     * another waits for it, then adds to what that one wrote. Without the lock both read the same row
     * and wrote the same total, or both found no row and created one each (#3922). It is an advisory
     * lock because a first award has no row to lock. COMMIT or ROLLBACK releases it. Everything runs
     * on one connection, so awards waiting for each other can't deadlock the pool.
     *
     * `progress` is a number to add, or `{ reachedLevel }` for rungs that ask for a level held at one
     * moment. What a level still lacks depends on the latest row, so it is worked out under the lock (#3920).
     */
    updateAndCreateConsecutive(
        brand: BrandValue,
        commonProps: {
            userId: string;
            achievementClass: string;
            achievementTier: string;
        },
        progress: number | { reachedLevel: number },
        tierAchievements: (IAchievement & { id: string })[],
    ): Promise<IApplyProgressResponse> {
        const { userId, achievementClass, achievementTier } = commonProps;

        return withTransaction(this.db.write, async (client) => {
            await client.query(
                'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
                [['userAchievements', brand, userId, achievementClass, achievementTier].join(':')],
            );
            const latestQuery = this.scopedQuery(brand)
                .select()
                .where({ userId, achievementClass, achievementTier })
                .toString();
            const { rows } = await client.query(latestQuery);
            const latestAch = getLatestAchievement(rows);
            const progressCount = typeof progress === 'object'
                ? getProgressToReachLevel(tierAchievements, latestAch, progress.reachedLevel)
                : progress;
            const isLevelAlreadyReached = typeof progress === 'object' && progressCount === 0;
            const result: ICreateOrUpdateResponse = isLevelAlreadyReached
                ? { created: [], updated: [], action: 'incomplete' }
                : await this.applyProgress(client, brand, commonProps, progressCount, tierAchievements, latestAch);

            return {
                ...result,
                priorInProgressCount: latestAch && !latestAch.completedAt ? latestAch.progressCount : 0,
            };
        });
    }

    /**
     * Takes a finished achievement's points, and has `pay` credit them, in one transaction.
     *
     * The row stays locked until the payment is saved, so a second claim waits and then finds nothing
     * left to take (#3929). If `pay` rejects, the points stay claimable. `pay` must run its queries on
     * the client it is given, or they are not part of the transaction.
     */
    claimPoints(
        brand: BrandValue,
        { id, userId }: { id: string; userId: string },
        pay: (client: IPooledClient, points: number) => Promise<unknown>,
    ): Promise<{ outcome: ClaimOutcome, achievement?: IDBAchievement }> {
        return withTransaction(this.db.write, async (client) => {
            const lockQuery = this.scopedQuery(brand)
                .select()
                .where({ id, userId })
                .forUpdate()
                .toString();
            const { rows: [achievement] } = await client.query(lockQuery);

            if (!achievement) {
                return { outcome: 'not-found' };
            }
            if (!achievement.completedAt) {
                return { outcome: 'incomplete' };
            }
            // `pg` returns a decimal as a string
            const points = Number(achievement.unclaimedRewardPts);
            if (!(points > 0)) {
                return { outcome: 'already-claimed' };
            }

            const [claimed] = await this.update(brand, id, { unclaimedRewardPts: 0 }, client);
            await pay(client, points);

            return { outcome: 'claimed', achievement: claimed };
        });
    }

    private async applyProgress(
        client: IQueryRunner,
        brand: BrandValue,
        commonProps: {
            userId: string;
            achievementClass: string;
            achievementTier: string;
        },
        totalProgressCount: number,
        tierAchievements: (IAchievement & { id: string })[],
        latestAch: IDBAchievement | undefined,
    ): Promise<ICreateOrUpdateResponse> {
        let updated: IDBAchievement[] = [];
        const achievementsToCreate: ICreateUserAchievementParams[] = [];
        const currentAchievementIndex = !latestAch ? 0 : tierAchievements.findIndex((ach) => ach.id === latestAch.achievementId);
        let achievementsIndex = currentAchievementIndex;
        let remainingCount = totalProgressCount;

        let outcomeTag: IResultAction = 'incomplete';

        if (latestAch) {
            if (latestAch.completedAt) {
                achievementsIndex += 1;
                outcomeTag = 'created-next-of-tier';
            } else {
                outcomeTag = 'updated-in-progress-tier';
                const completedAt = (latestAch.progressCount + remainingCount) >= tierAchievements[achievementsIndex].countToComplete ? new Date() : undefined;
                const unclaimedRewardPts = completedAt ? tierAchievements[achievementsIndex].pointReward : 0;
                updated = await this.update(brand, latestAch.id, {
                    progressCount: Math.min(latestAch.progressCount + remainingCount, tierAchievements[achievementsIndex].countToComplete),
                    completedAt,
                    unclaimedRewardPts,
                }, client);
                remainingCount = Math.max(0, (latestAch.progressCount + remainingCount) - tierAchievements[achievementsIndex].countToComplete);
                if (completedAt) {
                    achievementsIndex += 1;
                }
            }
        } else {
            outcomeTag = 'created-first-of-tier';
        }

        while (remainingCount > 0 && tierAchievements[achievementsIndex]) {
            const completedAt = remainingCount >= tierAchievements[achievementsIndex].countToComplete ? new Date() : undefined;
            const unclaimedRewardPts = completedAt ? tierAchievements[achievementsIndex].pointReward : 0;

            const achievement = {
                userId: commonProps.userId,
                achievementId: tierAchievements[achievementsIndex].id,
                achievementClass: commonProps.achievementClass,
                achievementTier: commonProps.achievementTier,
                progressCount: Math.min(remainingCount, tierAchievements[achievementsIndex].countToComplete),
                completedAt,
                unclaimedRewardPts,
            };
            if (achievementsIndex >= tierAchievements.length - 1) {
                outcomeTag = 'achievement-tier-completed';
            }
            achievementsToCreate.push(achievement);
            remainingCount = Math.max(0, remainingCount - tierAchievements[achievementsIndex].countToComplete);
            achievementsIndex += 1;
        }

        const created = await this.create(brand, achievementsToCreate, client);
        if (!created.length && !updated.length) {
            outcomeTag = 'achievement-tier-already-complete';
        }

        return {
            created,
            updated,
            action: outcomeTag,
        };
    }

    update(brand: BrandValue, id: string, params: any, runner: IQueryRunner = this.db.write) {
        const queryString = this.scopedUpdate(brand, { id })
            .update(params)
            .returning('*')
            .toString();

        return runner.query(queryString).then((updateResponse) => updateResponse.rows);
    }
}
