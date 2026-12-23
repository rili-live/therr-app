import KnexBuilder, { Knex } from 'knex';
// eslint-disable-next-line import/extensions, import/no-unresolved
import { getDbCountQueryString } from 'therr-js-utilities/db';
// eslint-disable-next-line import/extensions, import/no-unresolved
import formatSQLJoinAsJSON from 'therr-js-utilities/format-sql-join-as-json';
import BrandScopedStore, { BrandValue } from './BrandScopedStore';
import { CATEGORIES_TABLE_NAME } from './CategoriesStore';
import { IConnection } from './connection';
import { FORUM_CATEGORIES_TABLE_NAME } from './ForumCategoriesStore';
import { FORUM_MESSAGES_TABLE_NAME } from './ForumMessagesStore';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

// eslint-disable-next-line therr/no-direct-brand-scoped-table -- this is the sanctioned canonical reference
export const FORUMS_TABLE_NAME = 'main.forums';

export interface ICreateForumParams {
    authorId: string;
    authorLocale: string;
    administratorIds: string;
    categoryTags: string[];
    title: string[];
    subtitle: string[];
    description: string;
    hashTags?: string;
    integrationIds?: string;
    invitees?: string;
    iconGroup: string;
    iconId: string;
    iconColor: string;
    maxCommentsPerMin?: number;
    doesExpire?: boolean;
    isPublic?: boolean;
    media?: any;
    city?: string;
    region?: string;
    country?: string;
    localLatitude?: number;
    localLongitude?: number;
}

export interface IUpdateForumConditions {
    id: string;
    authorId?: string;
}

export interface IUpdateForumParams {
    authorId?: string;
    authorLocale?: string;
    administratorIds?: string;
    title?: string[];
    subtitle?: string[];
    description?: string;
    categoryTags?: string[];
    hashTags?: string;
    integrationIds?: string;
    invitees?: string;
    iconGroup?: string;
    iconId?: string;
    iconColor?: string;
    maxCommentsPerMin?: number;
    doesExpire?: boolean;
    isPublic?: boolean;
    media?: any;
    city?: string;
    region?: string;
    country?: string;
    localLatitude?: number;
    localLongitude?: number;
}

export interface ISearchForumOptions {
    usersInvitedForumIds?: string[];
    categoryTags?: string[];
    forumIds?: string[];
    nearbyCity?: string;
    nearbyLatitude?: number;
    nearbyLongitude?: number;
    nearbyMaxDistanceKm?: number;
    /** Forums to leave out entirely, e.g. ones hidden from Discover by member reports. */
    excludeForumIds?: string[];
    /**
     * Order by recent activity instead of by last edit (Discover). See DISCOVER_ACTIVITY_WINDOW_DAYS.
     */
    rankByActivity?: boolean;
}

/**
 * How far back Discover looks when ranking groups by activity. Long enough that a weekly group
 * still ranks as alive, short enough that a group that went quiet months ago sinks.
 */
export const DISCOVER_ACTIVITY_WINDOW_DAYS = 30;
const FORUM_ACTIVITY_ALIAS = 'forumActivity';

export default class ForumsStore extends BrandScopedStore {
    constructor(dbConnection: IConnection) {
        // Brand-scoped per docs/NICHE_APP_DATABASE_GUIDELINES.md.
        super(dbConnection, FORUMS_TABLE_NAME, 'shadow');
    }

    // TODO: Update to actually match searchForums (infinite scroll)
    countRecords(brand: BrandValue, params) {
        this.assertBrand(brand);
        const queryString = getDbCountQueryString({
            queryBuilder: knexBuilder,
            tableName: FORUMS_TABLE_NAME,
            params,
            defaultConditions: { [`${FORUMS_TABLE_NAME}.brandVariation`]: brand },
        });

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    getForum(brand: BrandValue, id: string) {
        this.assertBrand(brand);
        const forumQueryString = knexBuilder.select('*')
            .from(FORUMS_TABLE_NAME)
            .where({
                id,
                brandVariation: brand,
            })
            .toString();

        return this.db.write.query(forumQueryString).then((response) => response.rows);
    }

    getForums(brand: BrandValue, conditions: any, orConditions: any, isNotArchived = true) {
        this.assertBrand(brand);
        let forumQueryString = knexBuilder.select('*')
            .from(FORUMS_TABLE_NAME)
            .where(`${FORUMS_TABLE_NAME}.brandVariation`, '=', brand);

        if (isNotArchived) {
            forumQueryString = forumQueryString.whereNull('archivedAt');
        }

        forumQueryString = forumQueryString.where(conditions);

        if (orConditions) {
            // Ensure the OR branch retains the brand filter so a Habits query can't surface a
            // Therr-stamped forum via the orWhere clause.
            forumQueryString = forumQueryString.orWhere((qb) => {
                qb.where(`${FORUMS_TABLE_NAME}.brandVariation`, '=', brand).where(orConditions);
            });
        }

        return this.db.write.query(forumQueryString.toString()).then((response) => response.rows);
    }

    findForums(brand: BrandValue, ids: string[]) {
        this.assertBrand(brand);
        const queryString = knexBuilder.select(['id', 'title'])
            .from(FORUMS_TABLE_NAME)
            .whereIn('id', ids)
            .andWhere(`${FORUMS_TABLE_NAME}.brandVariation`, '=', brand)
            .toString();
        return this.db.read.query(queryString).then((response) => response.rows);
    }

    // eslint-disable-next-line default-param-last
    async searchForums(brand: BrandValue, conditions: any = {}, returning, options: ISearchForumOptions) {
        this.assertBrand(brand);
        const offset = conditions.pagination.itemsPerPage * (conditions.pagination.pageNumber - 1);
        const limit = conditions.pagination.itemsPerPage;
        let queryString: any = knexBuilder
            .select((returning && returning.length) ? returning : [
                `${FORUMS_TABLE_NAME}.id`,
                `${FORUMS_TABLE_NAME}.authorId`,
                `${FORUMS_TABLE_NAME}.authorLocale`,
                `${FORUMS_TABLE_NAME}.administratorIds`,
                `${FORUMS_TABLE_NAME}.title`,
                `${FORUMS_TABLE_NAME}.subtitle`,
                `${FORUMS_TABLE_NAME}.description`,
                `${FORUMS_TABLE_NAME}.hashTags`,
                `${FORUMS_TABLE_NAME}.integrationIds`,
                `${FORUMS_TABLE_NAME}.invitees`,
                `${FORUMS_TABLE_NAME}.iconGroup`,
                `${FORUMS_TABLE_NAME}.iconId`,
                `${FORUMS_TABLE_NAME}.iconColor`,
                `${FORUMS_TABLE_NAME}.maxCommentsPerMin`,
                `${FORUMS_TABLE_NAME}.doesExpire`,
                `${FORUMS_TABLE_NAME}.isPublic`,
                `${FORUMS_TABLE_NAME}.media`,
                `${FORUMS_TABLE_NAME}.city`,
                `${FORUMS_TABLE_NAME}.region`,
                `${FORUMS_TABLE_NAME}.country`,
                `${FORUMS_TABLE_NAME}.localLatitude`,
                `${FORUMS_TABLE_NAME}.localLongitude`,
                `${FORUMS_TABLE_NAME}.createdAt`,
                `${FORUMS_TABLE_NAME}.updatedAt`,
            ])
            .from(FORUMS_TABLE_NAME)
            .leftJoin(FORUM_CATEGORIES_TABLE_NAME, `${FORUMS_TABLE_NAME}.id`, `${FORUM_CATEGORIES_TABLE_NAME}.forumId`)
            .leftJoin(CATEGORIES_TABLE_NAME, `${FORUM_CATEGORIES_TABLE_NAME}.categoryTag`, `${CATEGORIES_TABLE_NAME}.tag`)
            .columns([
                `${CATEGORIES_TABLE_NAME}.tag as categories[].tag`,
                `${CATEGORIES_TABLE_NAME}.name as categories[].name`,
                `${CATEGORIES_TABLE_NAME}.iconGroup as categories[].iconGroup`,
                `${CATEGORIES_TABLE_NAME}.iconId as categories[].iconId`,
                `${CATEGORIES_TABLE_NAME}.iconColor as categories[].iconColor`,
            ])
            .whereNull('archivedAt')
            .where('isPublic', !options.usersInvitedForumIds)
            .andWhere(`${FORUMS_TABLE_NAME}.brandVariation`, '=', brand);

        if (options.rankByActivity) {
            // Rank by how many different people posted recently, then by how much was posted.
            // Distinct posters lead because they are the harder signal to fake: one account
            // posting a hundred times (the usual shape of a promotional group) still counts as one.
            // Ties, including every group with no recent messages, fall back to the last edit.
            const activity = knexBuilder
                .select(`${FORUM_MESSAGES_TABLE_NAME}.forumId`)
                .countDistinct(`${FORUM_MESSAGES_TABLE_NAME}.fromUserId as activePosters`)
                .count(`${FORUM_MESSAGES_TABLE_NAME}.id as recentMessages`)
                .from(FORUM_MESSAGES_TABLE_NAME)
                .where(`${FORUM_MESSAGES_TABLE_NAME}.brandVariation`, '=', brand)
                .andWhere(`${FORUM_MESSAGES_TABLE_NAME}.isAnnouncement`, false)
                .andWhere(
                    `${FORUM_MESSAGES_TABLE_NAME}.createdAt`,
                    '>',
                    knexBuilder.raw(`NOW() - INTERVAL '${DISCOVER_ACTIVITY_WINDOW_DAYS} days'`),
                )
                .groupBy(`${FORUM_MESSAGES_TABLE_NAME}.forumId`)
                .as(FORUM_ACTIVITY_ALIAS);

            queryString = queryString
                .leftJoin(activity, `${FORUM_ACTIVITY_ALIAS}.forumId`, `${FORUMS_TABLE_NAME}.id`)
                .orderByRaw('COALESCE(??, 0) DESC', [`${FORUM_ACTIVITY_ALIAS}.activePosters`])
                .orderByRaw('COALESCE(??, 0) DESC', [`${FORUM_ACTIVITY_ALIAS}.recentMessages`])
                .orderBy(`${FORUMS_TABLE_NAME}.updatedAt`, 'desc');
        } else {
            queryString = queryString.orderBy(`${FORUMS_TABLE_NAME}.updatedAt`, conditions.order);
        }
        // Keeps a forum's category rows adjacent and the page order stable between requests.
        queryString = queryString.orderBy(`${FORUMS_TABLE_NAME}.id`);

        if (options.excludeForumIds?.length) {
            queryString = queryString.whereNotIn(`${FORUMS_TABLE_NAME}.id`, options.excludeForumIds);
        }

        if (options.usersInvitedForumIds) {
            queryString = queryString.whereIn('id', options.usersInvitedForumIds);
        }

        if (options.forumIds) {
            queryString = queryString.whereIn('id', options.forumIds);
        } else if (options.categoryTags && options.categoryTags.length) {
            // Use forumCategries table to filter
            // May be able to improve speed by combining queries
            // Keep in mind sharding will add further complexity
            const categoriesQueryString: any = knexBuilder
                .select('*')
                .from(FORUM_CATEGORIES_TABLE_NAME)
                .whereIn('categoryTag', options.categoryTags)
                .toString();
            const forumCategories = await this.db.read.query(categoriesQueryString).then((response) => response.rows);
            const forumIds = forumCategories.map((cat) => cat.forumId);
            queryString = queryString.whereIn('id', forumIds);
        }

        if (conditions.filterBy && conditions.query) {
            const operator = conditions.filterOperator || '=';
            const query = operator === 'ilike' ? `%${conditions.query}%` : conditions.query;
            queryString = queryString.andWhere(conditions.filterBy, operator, query);
        }

        // Filter by city name (case-insensitive partial match)
        if (options.nearbyCity) {
            queryString = queryString.andWhereRaw(
                'LOWER("city") LIKE ?',
                [`%${options.nearbyCity.toLowerCase()}%`],
            );
        }

        // Filter by proximity to coordinates using PostGIS
        if (options.nearbyLatitude != null && options.nearbyLongitude != null) {
            const maxDistMeters = (options.nearbyMaxDistanceKm || 200) * 1000;
            queryString = queryString.andWhereRaw(
                '("localLocation" IS NULL OR ST_DWithin("localLocation"::geography, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography, ?))',
                [options.nearbyLongitude, options.nearbyLatitude, maxDistMeters],
            );
        }

        queryString = queryString
            .limit(limit)
            .offset(offset)
            .toString();

        return this.db.read.query(queryString).then((response) => {
            const configuredResponse = formatSQLJoinAsJSON(response.rows, [{ propKey: 'categories', propId: 'tag' }]);
            return configuredResponse;
        });
    }

    createForum(brand: BrandValue, params: ICreateForumParams) {
        const forumParams: IUpdateForumParams = {
            ...params,
            administratorIds: params.administratorIds,
            hashTags: params.hashTags,
            integrationIds: params.integrationIds,
            invitees: params.invitees,
        };

        delete forumParams.categoryTags;

        const queryString = this.scopedInsert(brand, forumParams as Record<string, unknown>)
            .returning('*')
            .toString();

        // TODO: Make this a transaction
        return this.db.write.query(queryString).then((response) => {
            const forumCategories = params.categoryTags.map((tag) => ({
                forumId: response.rows[0].id,
                categoryTag: tag,
            }));

            return this.db.write.query(
                knexBuilder.insert(forumCategories)
                    .into(FORUM_CATEGORIES_TABLE_NAME)
                    .toString(),
            ).then(() => response.rows);
        });
    }

    updateForum(brand: BrandValue, conditions: IUpdateForumConditions, params: IUpdateForumParams) {
        const forumParams = {
            ...params,
        };

        delete forumParams.categoryTags;

        // TODO: Updated categories (sql transaction)

        const forumQueryString = this.scopedUpdate(brand, conditions as unknown as Record<string, unknown>)
            .update({
                ...forumParams,
                updatedAt: new Date(),
            })
            .returning(['id'])
            .toString();

        return this.db.write.query(forumQueryString).then((response) => response.rows);
    }

    archiveForum(brand: BrandValue, conditions: {
        id: string,
        authorId: string; // to prevent non-owner from archiving
    }) {
        const forumQueryString = this.scopedUpdate(brand, conditions as unknown as Record<string, unknown>)
            .update({
                archivedAt: new Date(),
            })
            .returning(['id'])
            .toString();

        return this.db.write.query(forumQueryString).then((response) => response.rows);
    }

    deleteForum(brand: BrandValue, id: string) {
        this.assertBrand(brand);
        const forumQueryString = knexBuilder
            .from(FORUMS_TABLE_NAME)
            .where({ id, brandVariation: brand })
            .delete()
            .returning(['id'])
            .toString();

        return this.db.write.query(forumQueryString).then((response) => response.rows);
    }

    /**
     * Test account cleanup (DELETE /test-account-content). Hides every forum the account
     * authored (covering ones created before it was flagged) and deletes those older than
     * `createdBefore`; their messages go with them (forumMessages.forumId cascades). Unlike
     * reassignByAuthorId, nothing is handed to the super admin — a test forum is not a
     * conversation worth keeping.
     */
    purgeTestAccountForums(userId: string, createdBefore: Date): Promise<{ hidden: number; deleted: number }> {
        const hideQuery = knexBuilder
            .from(FORUMS_TABLE_NAME)
            .where({ authorId: userId, isPublic: true })
            .update({ isPublic: false, updatedAt: new Date() })
            .toString();
        const deleteQuery = knexBuilder
            .from(FORUMS_TABLE_NAME)
            .where({ authorId: userId })
            .andWhere('createdAt', '<', createdBefore)
            .delete()
            .toString();

        return this.db.write.query(hideQuery)
            .then((hidden) => this.db.write.query(deleteQuery)
                .then((deleted) => ({ hidden: hidden.rowCount || 0, deleted: deleted.rowCount || 0 })));
    }

    /**
     * Hands every forum authored by the user to the super admin, across all brands.
     *
     * Reassign rather than delete: a forum is shared space, and deleting one because its
     * creator left would destroy the messages every other member wrote in it. This mirrors
     * how maps-service already treats spaces on account deletion (SpacesStore.reassign).
     *
     * Unscoped by brand — see DirectMessagesStore.deleteByUserId for why.
     */
    reassignByAuthorId(userId: string, newAuthorId: string) {
        const forumQueryString = knexBuilder
            .from(FORUMS_TABLE_NAME)
            .where({ authorId: userId })
            .update({
                authorId: newAuthorId,
                updatedAt: new Date(),
            })
            .returning(['id'])
            .toString();

        return this.db.write.query(forumQueryString).then((response) => response.rows);
    }

    /**
     * Which of these storage paths is a group's picture? Account deletion keeps those files,
     * because the group itself outlives its creator (see reassignByAuthorId).
     *
     * `featuredImage` is written as a path string; the `.path` form is accepted too because the
     * web client still reads it, and a missed match here deletes the file. Unscoped by brand and
     * read from the write pool for the same reason: the answer decides what gets deleted.
     */
    getReferencedMediaPaths(paths: string[]): Promise<string[]> {
        if (!paths.length) {
            return Promise.resolve([]);
        }

        return this.db.write.query(
            `SELECT DISTINCT picture.path
               FROM ${FORUMS_TABLE_NAME} f
              CROSS JOIN LATERAL (VALUES (f.media->>'featuredImage'), (f.media#>>'{featuredImage,path}')) AS picture(path)
              WHERE picture.path = ANY($1::text[])`,
            [paths],
        ).then((response) => response.rows.map((row) => row.path));
    }
}
