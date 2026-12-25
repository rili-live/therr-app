import KnexBuilder, { Knex } from 'knex';
// eslint-disable-next-line import/extensions, import/no-unresolved
import { Notifications } from 'therr-js-utilities/constants';
// eslint-disable-next-line import/extensions, import/no-unresolved
import { getDbCountQueryString } from 'therr-js-utilities/db';
// eslint-disable-next-line import/extensions, import/no-unresolved
import formatSQLJoinAsJSON from 'therr-js-utilities/format-sql-join-as-json';
import BrandScopedStore, { BrandValue } from './BrandScopedStore';
import { IConnection } from './connection';
import { USER_CONNECTIONS_TABLE_NAME } from './tableNames';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

// eslint-disable-next-line therr/no-direct-brand-scoped-table -- this is the sanctioned canonical reference
export const NOTIFICATIONS_TABLE_NAME = 'main.notifications';

export interface ICreateNotificationParams {
    userId: string;
    type: any;
    // type: Notifications.Types;
    associationId?: string;
    isUnread: boolean;
    messageLocaleKey?: any;
    // messageLocaleKey?: Notifications.MessageKeys;
    messageParams?: any;
}

export interface IUpdateNotificationConditions {
    id: string;
    /** The person it is addressed to. Pass it for anything a client asked for. */
    userId?: string;
}

export interface IUpdateNotificationParams {
    type?: string;
    associationId?: string;
    isUnread?: boolean;
    messageLocaleKey?: string;
    messageParams?: any;
}

export default class NotificationsStore extends BrandScopedStore {
    constructor(dbConnection: IConnection) {
        // Brand-scoped table per docs/NICHE_APP_DATABASE_GUIDELINES.md.
        // Stays in 'shadow' for one release cycle; flip to 'enforce' once shadow logs are clean.
        super(dbConnection, NOTIFICATIONS_TABLE_NAME, 'shadow');
    }

    // TODO: This value is incorrect
    // Need to make the search query a transaction and include the count there
    countRecords(brand: BrandValue, params) {
        this.assertBrand(brand);
        const queryString = getDbCountQueryString({
            queryBuilder: knexBuilder,
            tableName: NOTIFICATIONS_TABLE_NAME,
            params,
            defaultConditions: { [`${NOTIFICATIONS_TABLE_NAME}.brandVariation`]: brand },
        });

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    getNotifications(brand: BrandValue, conditions: Record<string, unknown> = {}) {
        const queryString = this.scopedQuery(brand)
            .select('*')
            .where(conditions)
            .toString();
        return this.db.read.query(queryString).then((response) => response.rows);
    }

    // TODO: RSERV:25 - Make this dynamic to support various associationIds
    // WARNING: This could become a potential bottleneck
    searchNotifications(brand: BrandValue, userId, conditions: any = {}) {
        this.assertBrand(brand);
        const offset = conditions.pagination.itemsPerPage * (conditions.pagination.pageNumber - 1);
        const limit = conditions.pagination.itemsPerPage;
        let queryString: any = knexBuilder
            .select([
                `${NOTIFICATIONS_TABLE_NAME}.id`,
                `${NOTIFICATIONS_TABLE_NAME}.userId`,
                `${NOTIFICATIONS_TABLE_NAME}.type`,
                `${NOTIFICATIONS_TABLE_NAME}.associationId`,
                `${NOTIFICATIONS_TABLE_NAME}.isUnread`,
                `${NOTIFICATIONS_TABLE_NAME}.messageLocaleKey`,
                `${NOTIFICATIONS_TABLE_NAME}.messageParams`,
                `${NOTIFICATIONS_TABLE_NAME}.createdAt`,
                `${NOTIFICATIONS_TABLE_NAME}.updatedAt`,
            ])
            .from(NOTIFICATIONS_TABLE_NAME)
            .leftJoin(USER_CONNECTIONS_TABLE_NAME, function () {
                this.on(knexBuilder.raw(`"main"."notifications"."associationId" = "main"."userConnections".id AND (${NOTIFICATIONS_TABLE_NAME}.type = '${Notifications.Types.CONNECTION_REQUEST_ACCEPTED}' OR ${NOTIFICATIONS_TABLE_NAME}.type = '${Notifications.Types.CONNECTION_REQUEST_RECEIVED}')`)); // eslint-disable-line max-len
            })
            .columns([
                `${USER_CONNECTIONS_TABLE_NAME}.requestingUserId as userConnection.requestingUserId`,
                `${USER_CONNECTIONS_TABLE_NAME}.acceptingUserId as userConnection.acceptingUserId`,
                `${USER_CONNECTIONS_TABLE_NAME}.requestStatus as userConnection.requestStatus`,
                `${USER_CONNECTIONS_TABLE_NAME}.updatedAt as userConnection.updatedAt`,
            ])
            .where(`${NOTIFICATIONS_TABLE_NAME}.userId`, '=', userId);

        queryString = this.withBrand(queryString, brand);

        // if (conditions.filterBy && conditions.query) {
        //     const operator = conditions.filterOperator || '=';
        //     const query = operator === 'ilike' ? `%${conditions.query}%` : conditions.query;
        //     queryString = queryString.andWhere(conditions.filterBy, operator, query);
        // }

        queryString = queryString.orderBy(`${NOTIFICATIONS_TABLE_NAME}.updatedAt`, conditions.order || 'asc');

        queryString = queryString
            .limit(limit)
            .offset(offset)
            .toString();

        return this.db.read.query(queryString).then((response) => {
            const configuredResponse = formatSQLJoinAsJSON(response.rows, []);
            // delete configuredResponse.requestingUserId;
            // delete configuredResponse.acceptingUserId;
            // delete configuredResponse.requestStatus;
            return configuredResponse;
        });
    }

    createNotification(brand: BrandValue, params: ICreateNotificationParams) {
        const modifiedParams = {
            ...params,
            messageParams: JSON.stringify(params.messageParams),
        };
        const queryString = this.scopedInsert(brand, modifiedParams)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }

    /**
     * Deletes every notification addressed to the user, across all brands.
     *
     * Deliberately unscoped by brand: this only runs from account deletion, after the
     * identity row in main.users is gone. Scoping to the requesting brand would leave
     * notifications behind under every other brand the user belonged to — which is the
     * orphan this closes, not a case to preserve.
     */
    deleteByUserId(userId: string) {
        const queryString = knexBuilder
            .from(NOTIFICATIONS_TABLE_NAME)
            .where({ userId })
            .delete()
            .returning('id')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }

    /**
     * Marks one user's unread notifications of a type about one association (e.g. a pact) as
     * read, for when the user acted on it somewhere other than the notification list. Rows are
     * kept as history. All three conditions are required so this can never mark a whole list.
     */
    markReadByAssociation(brand: BrandValue, { userId, type, associationId }: { userId: string; type: string; associationId: string; }) {
        if (!userId || !type || !associationId) {
            return Promise.resolve([]);
        }
        const queryString = this.scopedUpdate(brand, {
            userId,
            type,
            associationId,
            isUnread: true,
        })
            .update({
                isUnread: false,
                updatedAt: new Date(),
            })
            .returning('id')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }

    updateNotification(brand: BrandValue, conditions: IUpdateNotificationConditions, params: IUpdateNotificationParams) {
        const queryString = this.scopedUpdate(brand, { ...conditions })
            .update({
                ...params,
                updatedAt: new Date(),
            })
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }
}
