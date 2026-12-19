import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export const IOS_INTEREST_CLICKS_TABLE_NAME = 'main.iosInterestClicks';

export interface ICreateIosInterestClickParams {
    brandVariation: string;
    location: string;
    /**
     * JSON-encoded attribution, already sanitized by the handler. A string so knex renders a
     * plain literal that Postgres casts to jsonb (same as SubscribersStore.acquisition).
     */
    acquisition?: string;
}

/**
 * Server-side record of iOS waitlist dialog opens (#3542). Write-only from the app: the table
 * exists to be counted by an ops query, so nothing here reads it back.
 */
export default class IosInterestClicksStore {
    db: IConnection;

    constructor(dbConnection) {
        this.db = dbConnection;
    }

    create(params: ICreateIosInterestClickParams) {
        const queryString = knexBuilder.insert(params)
            .into(IOS_INTEREST_CLICKS_TABLE_NAME)
            .toString();

        return this.db.write.query(queryString);
    }
}
