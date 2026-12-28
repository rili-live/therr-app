import { Knex } from 'knex';

interface ISearchConditions {
    filterBy?: string;
    filterOperator?: string;
    query?: any;
}

// The operator comes from the query string, and knex throws on one it does not know
const ALLOWED_OPERATORS = ['=', '!=', '<', '>', '<=', '>=', 'ilike', 'like'];

/**
 * Limits a moments or events search to what the caller may see. Every search goes through here,
 * whatever it filters by: these routes also answer signed-out callers and therr.com's public pages.
 *
 * - Searching your own items (`includePublicResults` false): everything by `fromUserIds`, drafts too.
 * - Searching by author (`filterBy: 'fromUserIds'`): what those people posted, which the handler has
 *   already limited to the caller's connections, and anything public.
 * - Anything else, including no filter at all: public items only. A column filter narrows them.
 *
 * Nobody gets another person's draft.
 */
export default (
    queryBuilder: Knex.QueryBuilder,
    conditions: ISearchConditions,
    fromUserIds: string[],
    includePublicResults: boolean,
): Knex.QueryBuilder => {
    if (!includePublicResults) {
        return queryBuilder.whereIn('fromUserId', fromUserIds);
    }

    const visibleItems = queryBuilder.where({ isDraft: false });

    if (conditions.filterBy === 'fromUserIds') {
        return visibleItems.andWhere((builder) => {
            builder.whereIn('fromUserId', fromUserIds).orWhere({ isPublic: true });
        });
    }

    const publicItems = visibleItems.andWhere({ isPublic: true });

    if (!conditions.filterBy || conditions.filterBy === 'distance' || conditions.query == undefined) { // eslint-disable-line eqeqeq
        return publicItems;
    }

    const operator = ALLOWED_OPERATORS.includes(conditions.filterOperator || '') ? conditions.filterOperator as string : '=';

    return publicItems.andWhere(
        conditions.filterBy,
        operator,
        operator === 'ilike' ? `%${conditions.query}%` : conditions.query,
    );
};
