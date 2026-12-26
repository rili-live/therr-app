import KnexBuilder, { Knex } from 'knex';
import formatSQLJoinAsJSON from 'therr-js-utilities/format-sql-join-as-json';
import { Location, UserConnectionTypes } from 'therr-js-utilities/constants';
import { IConnection } from './connection';
import { USERS_TABLE_NAME, USER_CONNECTIONS_TABLE_NAME, USER_INTERESTS_TABLE_NAME } from './tableNames';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export interface ICreateUserConnectionParams {
    requestingUserId: string;
    acceptingUserId: string;
    interactionCount?: number;
    isConnectionBroken?: boolean;
    requestStatus: UserConnectionTypes; // auto-complete should only be available internally
}

export interface ICreatedUserConnection {
    id: string;
    requestingUserId: string;
    acceptingUserId: string;
}

export interface IUpdateUserConnectionConditions {
    requestingUserId: string;
    acceptingUserId: string;
    requestStatus?: UserConnectionTypes;
}

export interface IUpdateUserConnectionParams {
    interactionCount?: number;
    isConnectionBroken?: boolean;
    requestStatus?: UserConnectionTypes;
    type?: number;
}

export default class UserConnectionsStore {
    db: IConnection;

    constructor(dbConnection) {
        this.db = dbConnection;
    }

    // TODO: This value is incorrect
    // Need to make the search query a transaction and include the count there
    countRecords(params, shouldCheckReverse?: string) {
        let queryString: any = knexBuilder.count('*')
            .from(USER_CONNECTIONS_TABLE_NAME)
            .innerJoin(USERS_TABLE_NAME, function () {
                this.on(function () {
                    this.on(`${USERS_TABLE_NAME}.id`, '=', `${USER_CONNECTIONS_TABLE_NAME}.requestingUserId`);
                    this.orOn(`${USERS_TABLE_NAME}.id`, '=', `${USER_CONNECTIONS_TABLE_NAME}.acceptingUserId`);
                });
            })
            .where({
                isConnectionBroken: false,
                requestStatus: UserConnectionTypes.COMPLETE,
            });

        if (params.filterBy && params.query) {
            const operator = params.filterOperator || '=';
            const query = operator === 'ilike' ? `%${params.query}%` : params.query;
            queryString = queryString.andWhere((builder) => {
                builder.where('requestingUserId', operator, query);
                if (shouldCheckReverse === 'true') {
                    builder.orWhere('acceptingUserId', operator, query);
                }
            });
        }

        queryString = queryString.toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    countUserConnections(userId, conditions = {}) {
        const queryString = knexBuilder.count('*')
            .from(USER_CONNECTIONS_TABLE_NAME)
            .where({
                requestingUserId: userId,
                ...conditions,
            })
            .orWhere({
                acceptingUserId: userId,
            })
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    // eslint-disable-next-line default-param-last
    getUserConnections(conditions: any = {}, shouldCheckReverse?: boolean) {
        let queryString;
        if (shouldCheckReverse) {
            queryString = knexBuilder.select('*')
                .from(USER_CONNECTIONS_TABLE_NAME)
                .where({
                    requestingUserId: conditions.requestingUserId,
                    acceptingUserId: conditions.acceptingUserId,
                })
                .orWhere({
                    requestingUserId: conditions.acceptingUserId,
                    acceptingUserId: conditions.requestingUserId,
                })
                .toString();
        } else {
            queryString = knexBuilder.select('*')
                .from(USER_CONNECTIONS_TABLE_NAME)
                .where({
                    ...conditions,
                })
                .toString();
        }

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    /**
     * IDs of every user with an accepted (COMPLETE) connection to `userId`, regardless of
     * which side initiated. Used to scope the friends leaderboard pool.
     */
    getAcceptedConnectionUserIds(userId: string): Promise<string[]> {
        const queryString = knexBuilder.select(['requestingUserId', 'acceptingUserId'])
            .from(USER_CONNECTIONS_TABLE_NAME)
            .where({ requestStatus: UserConnectionTypes.COMPLETE })
            .andWhere((builder) => builder.where({
                requestingUserId: userId,
            }).orWhere({
                acceptingUserId: userId,
            }))
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows
            .map((row) => (row.requestingUserId === userId ? row.acceptingUserId : row.requestingUserId))
            .filter((id) => !!id && id !== userId));
    }

    /**
     * Which of `otherUserIds` have a live connection to `userId` — accepted and not broken, the
     * same predicate the connections list filters on. Used to gate actions that reach another
     * user directly (Drops), where a pending or removed connection must not qualify.
     */
    getLiveConnectionUserIdsAmong(userId: string, otherUserIds: string[]): Promise<string[]> {
        if (!otherUserIds.length) {
            return Promise.resolve([]);
        }
        const queryString = knexBuilder.select(['requestingUserId', 'acceptingUserId'])
            .from(USER_CONNECTIONS_TABLE_NAME)
            .where({
                requestStatus: UserConnectionTypes.COMPLETE,
                isConnectionBroken: false,
            })
            .andWhere((builder) => builder
                .where((inner) => inner.where({ requestingUserId: userId }).whereIn('acceptingUserId', otherUserIds))
                .orWhere((inner) => inner.where({ acceptingUserId: userId }).whereIn('requestingUserId', otherUserIds)))
            .toString();

        return this.db.read.query(queryString).then((response) => Array.from(new Set<string>(response.rows
            .map((row) => (row.requestingUserId === userId ? row.acceptingUserId : row.requestingUserId))
            .filter((id) => !!id && id !== userId))));
    }

    /** Everyone with a live connection to `userId`: accepted and not broken. */
    getLiveConnectionUserIds(userId: string): Promise<string[]> {
        const queryString = knexBuilder.select(['requestingUserId', 'acceptingUserId'])
            .from(USER_CONNECTIONS_TABLE_NAME)
            .where({ requestStatus: UserConnectionTypes.COMPLETE, isConnectionBroken: false })
            .andWhere((builder) => builder.where({ requestingUserId: userId }).orWhere({ acceptingUserId: userId }))
            .toString();

        return this.db.read.query(queryString).then((response) => [...new Set<string>(response.rows
            .map((row) => (row.requestingUserId === userId ? row.acceptingUserId : row.requestingUserId))
            .filter((id) => !!id && id !== userId))]);
    }

    getMightKnowUserConnections(userId: string, conditions = {}, limit = 100) {
        const queryString = knexBuilder.select('*')
            .from(USER_CONNECTIONS_TABLE_NAME)
            .where({
                requestStatus: UserConnectionTypes.MIGHT_KNOW,
                ...conditions,
            })
            .andWhere((builder) => builder.where({
                requestingUserId: userId,
            }).orWhere({
                acceptingUserId: userId,
            }))
            .limit(limit)
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    getExpandedUserConnections(conditions: any = {}) {
        const queryString = knexBuilder.select([
            `${USER_CONNECTIONS_TABLE_NAME}.id`,
            `${USER_CONNECTIONS_TABLE_NAME}.requestingUserId`,
            `${USER_CONNECTIONS_TABLE_NAME}.acceptingUserId`,
            `${USER_CONNECTIONS_TABLE_NAME}.interactionCount`,
            `${USER_CONNECTIONS_TABLE_NAME}.requestStatus`,
            `${USER_CONNECTIONS_TABLE_NAME}.isConnectionBroken`,
            `${USER_CONNECTIONS_TABLE_NAME}.createdAt`,
            `${USER_CONNECTIONS_TABLE_NAME}.updatedAt`,
        ])
            .from(USER_CONNECTIONS_TABLE_NAME)
            .innerJoin(USERS_TABLE_NAME, function () {
                this.on(function () {
                    this.on(`${USERS_TABLE_NAME}.id`, '=', `${USER_CONNECTIONS_TABLE_NAME}.requestingUserId`);
                    this.orOn(`${USERS_TABLE_NAME}.id`, '=', `${USER_CONNECTIONS_TABLE_NAME}.acceptingUserId`);
                });
            })
            .columns([
                `${USERS_TABLE_NAME}.id as users[].id`,
                `${USERS_TABLE_NAME}.userName as users[].userName`,
                `${USERS_TABLE_NAME}.firstName as users[].firstName`,
                `${USERS_TABLE_NAME}.lastName as users[].lastName`,
            ])
            .where({
                ...conditions,
            })
            .toString();

        return this.db.read.query(queryString).then((response) => formatSQLJoinAsJSON(response.rows, [{ propKey: 'users', propId: 'id' }]));
    }

    // TODO: RSERV:25 - Make this dynamic to accept multiple queries
    // eslint-disable-next-line default-param-last
    searchUserConnections(conditions: any = {}, returning?: any, shouldCheckReverse?: string) {
        let proximityMax = Location.AREA_PROXIMITY_EXPANDED_METERS;
        if ((conditions?.filterBy === 'lastKnownLocation') && conditions.query) {
            proximityMax = conditions.query;
        }
        const offset = conditions.pagination.itemsPerPage * (conditions.pagination.pageNumber - 1);
        const limit = conditions.pagination.itemsPerPage;
        const columns: any[] = [
            `${USERS_TABLE_NAME}.id as users[].id`,
            `${USERS_TABLE_NAME}.userName as users[].userName`,
            `${USERS_TABLE_NAME}.firstName as users[].firstName`,
            `${USERS_TABLE_NAME}.lastName as users[].lastName`,
            `${USERS_TABLE_NAME}.media as users[].media`,
            `${USERS_TABLE_NAME}.settingsIsProfilePublic as users[].settingsIsProfilePublic`,
        ];
        if (!conditions.userId) {
            // Hide location when requestor is not connected with user
            const lastKnownLatitude = knexBuilder.raw('(case when "settingsIsProfilePublic" then "lastKnownLatitude" end) as "users[].lastKnownLatitude"');
            const lastKnownLongitude = knexBuilder.raw('(case when "settingsIsProfilePublic" then "lastKnownLongitude" end) as "users[].lastKnownLongitude"');
            columns.push(lastKnownLatitude, lastKnownLongitude);
        } else {
            const lastKnownLatitude = `${USERS_TABLE_NAME}.lastKnownLatitude as users[].lastKnownLatitude`;
            const lastKnownLongitude = `${USERS_TABLE_NAME}.lastKnownLongitude as users[].lastKnownLongitude`;
            columns.push(lastKnownLatitude, lastKnownLongitude);
        }
        let queryString = knexBuilder
            .select((returning && returning.length) ? returning : [
                `${USER_CONNECTIONS_TABLE_NAME}.id`,
                `${USER_CONNECTIONS_TABLE_NAME}.requestingUserId`,
                `${USER_CONNECTIONS_TABLE_NAME}.acceptingUserId`,
                `${USER_CONNECTIONS_TABLE_NAME}.interactionCount`,
                `${USER_CONNECTIONS_TABLE_NAME}.requestStatus`,
                `${USER_CONNECTIONS_TABLE_NAME}.isConnectionBroken`,
                `${USER_CONNECTIONS_TABLE_NAME}.createdAt`,
                `${USER_CONNECTIONS_TABLE_NAME}.updatedAt`,
            ])
            .from(USER_CONNECTIONS_TABLE_NAME)
            .innerJoin(USERS_TABLE_NAME, function () {
                if (conditions?.userId) {
                    this.on(function () {
                        this.on(knexBuilder.raw('("userConnections"."acceptingUserId" = "users".id AND "acceptingUserId" != ?)', [conditions.userId]));
                        this.orOn(knexBuilder.raw('("userConnections"."requestingUserId" = "users".id AND "requestingUserId" != ?)', [conditions.userId]));
                    });
                } else if (conditions.filterBy === 'acceptingUserId' && conditions.query && (!conditions.filterOperator || conditions.filterOperator === '=')) {
                    // NOTE: This is a backwards compatibility implementation due to gross usage of this method
                    this.on(function () {
                        this.on(knexBuilder.raw('("userConnections"."acceptingUserId" = "users".id AND "acceptingUserId" != ?)', [conditions.query]));
                        if (shouldCheckReverse) {
                            this.orOn(knexBuilder.raw('("userConnections"."requestingUserId" = "users".id AND "requestingUserId" != ?)', [conditions.query]));
                        }
                    });
                // eslint-disable-next-line max-len
                } else if (conditions.filterBy === 'requestingUserId' && conditions.query && (!conditions.filterOperator || conditions.filterOperator === '=')) {
                    // NOTE: This is a backwards compatibility implementation due to gross usage of this method
                    this.on(function () {
                        this.on(knexBuilder.raw('("userConnections"."requestingUserId" = "users".id AND "requestingUserId" != ?)', [conditions.query]));
                        if (shouldCheckReverse) {
                            this.orOn(knexBuilder.raw('("userConnections"."acceptingUserId" = "users".id AND "acceptingUserId" != ?)', [conditions.query]));
                        }
                    });
                } else {
                    this.on(function () {
                        this.on(`${USERS_TABLE_NAME}.id`, '=', `${USER_CONNECTIONS_TABLE_NAME}.requestingUserId`);
                        this.orOn(`${USERS_TABLE_NAME}.id`, '=', `${USER_CONNECTIONS_TABLE_NAME}.acceptingUserId`);
                    });
                }
            })
            .columns(columns)
            .where({
                isConnectionBroken: false,
                requestStatus: UserConnectionTypes.COMPLETE,
            });

        if (conditions.userId) {
            queryString = queryString.andWhere(knexBuilder.raw(
                '("userConnections"."requestingUserId" = ? OR "userConnections"."acceptingUserId" = ?)',
                [conditions.userId, conditions.userId],
            ));
        }

        // TODO: Compare query performance and consider using `findUserConnections` method instead
        if (conditions.filterBy === 'lastKnownLocation' && conditions.latitude && conditions.longitude) {
            queryString = queryString.where(
                knexBuilder.raw('ST_DWithin("lastKnownLocation", ST_MakePoint(?, ?)::geography, ?)', [conditions.longitude, conditions.latitude, proximityMax]), // eslint-disable-line quotes, max-len
            );
        } else if (conditions.filterBy && conditions.query) {
            const allowedOperators = ['=', '!=', '<', '>', '<=', '>=', 'ilike', 'like'];
            const operator = allowedOperators.includes((conditions.filterOperator || '=').toLowerCase())
                ? (conditions.filterOperator || '=')
                : '=';
            const query = operator === 'ilike' ? `%${conditions.query}%` : conditions.query;
            if (shouldCheckReverse === 'true') {
                queryString = queryString.andWhere(knexBuilder.raw(
                    `("userConnections"."requestingUserId" ${operator} ? OR "userConnections"."acceptingUserId" ${operator} ?)`,
                    [query, query],
                ));
            } else {
                queryString = queryString.andWhere(knexBuilder.raw(
                    `"userConnections"."requestingUserId" ${operator} ?`,
                    [query],
                ));
            }
        }

        // if (groupBy) {
        //     queryString = queryString.groupBy(groupBy);
        // }

        if (conditions.orderBy) {
            queryString = queryString.orderBy(conditions.orderBy, conditions.order);
        }

        queryString = queryString
            .limit(limit)
            .offset(offset);

        return this.db.read.query(queryString.toString())
            .then((response) => formatSQLJoinAsJSON(response.rows, [{ propKey: 'users', propId: 'id' }]));
    }

    findUserConnections(userId: string, otherUserIds: string[]) {
        const queryString = knexBuilder
            .select(['acceptingUserId', 'requestingUserId', 'requestStatus', 'isConnectionBroken'])
            .from(USER_CONNECTIONS_TABLE_NAME)
            .where((builder) => {
                builder.where({ requestingUserId: userId }).and.whereIn('acceptingUserId', otherUserIds);
            })
            .orWhere((builder) => {
                builder.where({ acceptingUserId: userId }).and.whereIn('requestingUserId', otherUserIds);
            });

        return this.db.read.query(queryString.toString()).then((response) => response.rows);
    }

    createUserConnection(params: ICreateUserConnectionParams) {
        const queryString = knexBuilder.insert(params)
            .into(USER_CONNECTIONS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }

    /**
     * Sends a request from `userId` to each of `otherUserIds`. Someone who already has a row with
     * `userId`, in either direction, is skipped rather than failing the whole insert, so the rows
     * returned are the requests that were really created.
     */
    createUserConnections(userId: string, otherUserIds: string[]): Promise<ICreatedUserConnection[]> {
        // Knex emits an empty string for `.insert([])`
        if (!otherUserIds.length) {
            return Promise.resolve([]);
        }
        const newConnections = otherUserIds.map((otherUserId) => ({
            requestingUserId: userId,
            acceptingUserId: otherUserId,
            requestStatus: UserConnectionTypes.PENDING,
        }));
        const queryString = knexBuilder.insert(newConnections)
            .into(USER_CONNECTIONS_TABLE_NAME)
            .onConflict()
            .ignore()
            .returning(['id', 'acceptingUserId', 'requestingUserId'])
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }

    createIfNotExist(connections: ICreateUserConnectionParams[]) {
        const queryString = knexBuilder.insert(connections)
            .into(USER_CONNECTIONS_TABLE_NAME)
            .onConflict()
            .ignore()
            .returning('id')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }

    /**
     * Turns an existing row (a "might know" suggestion or a removed connection) into a pending
     * request from `requestingUserId`, whichever of the two the row was stored under.
     *
     * The direction has to be rewritten along with the status. Contact sync stores a suggestion
     * under the person who synced, and who may accept a request is read from the direction, so
     * keeping it would offer "Accept" to the sender and nothing to the recipient.
     *
     * Resolves with no rows when the pair no longer has `fromRow`'s state (a concurrent request).
     */
    convertToPendingRequest(
        requestingUserId: string,
        acceptingUserId: string,
        fromRow: { requestStatus: UserConnectionTypes; isConnectionBroken: boolean },
    ) {
        const queryString = knexBuilder.update({
            requestingUserId,
            acceptingUserId,
            requestStatus: UserConnectionTypes.PENDING,
            isConnectionBroken: false,
            updatedAt: new Date(),
        })
            .into(USER_CONNECTIONS_TABLE_NAME)
            .where({
                requestStatus: fromRow.requestStatus,
                isConnectionBroken: fromRow.isConnectionBroken,
            })
            .andWhere((builder) => builder
                .where({ requestingUserId, acceptingUserId })
                .orWhere({ requestingUserId: acceptingUserId, acceptingUserId: requestingUserId }))
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }

    updateUserConnection(conditions: IUpdateUserConnectionConditions, params: IUpdateUserConnectionParams) {
        const queryString = knexBuilder.update({
            ...params,
            updatedAt: new Date(),
        })
            .into(USER_CONNECTIONS_TABLE_NAME)
            .where(conditions)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }

    incrementUserConnection(userId1, userId2, incrBy = 1) {
        const queryString = knexBuilder
            .increment('interactionCount', incrBy)
            .update({
                updatedAt: new Date(),
            })
            .into(USER_CONNECTIONS_TABLE_NAME)
            .where({
                acceptingUserId: userId1,
                requestingUserId: userId2,
            })
            .orWhere({
                acceptingUserId: userId2,
                requestingUserId: userId1,
            })
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }
}
