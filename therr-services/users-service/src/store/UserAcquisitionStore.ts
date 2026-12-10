import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export const USER_ACQUISITION_TABLE_NAME = 'main.userAcquisition';

/**
 * Column widths mirror the migration, and the client-side caps in
 * therr-react/utilities/attribution. Enforced again here because the client
 * cap is a convenience, not a constraint — this payload arrives from a public
 * registration endpoint and is entirely attacker-controlled.
 */
const MAX_UTM_LENGTH = 255;
const MAX_REFERRER_LENGTH = 1024;
const MAX_PATH_LENGTH = 512;
const MAX_SURFACE_LENGTH = 50;

export interface IUserAcquisitionParams {
    userId: string;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    utmContent?: string;
    utmTerm?: string;
    referrer?: string;
    landingPath?: string;
    surface?: string;
    brandVariation?: string;
}

const truncate = (value: any, max: number): string | undefined => {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, max) : undefined;
};

/**
 * GA4 and the Play install referrer fill a missing UTM with a "(not set)" placeholder, which reaches
 * us raw, URL-encoded or unparenthesized depending on the parser. It means "no value", and storing it
 * literally made those rows look attributed (#3384).
 */
const NOT_SET_RE = /^\(?not( |%20|\+)set\)?$/i;

const truncateUtm = (value: any): string | undefined => {
    const result = truncate(value, MAX_UTM_LENGTH);
    return result && NOT_SET_RE.test(result) ? undefined : result;
};

/**
 * Reduce an untrusted `userAcquisition` payload to the columns this table has,
 * each truncated to its column width. Unknown keys are dropped rather than
 * passed through — Knex would happily build an INSERT naming a column that
 * does not exist, and that error would surface as a failed registration.
 *
 * `landingPath` is stripped of its query string and fragment: the query string
 * is where password-reset and email-verification tokens live, and an analytics
 * table is the last place those should be durably stored.
 */
export type IAttributionFields = Omit<IUserAcquisitionParams, 'userId' | 'brandVariation'>;

/**
 * The client-supplied half of an attribution record, sanitized. Shared by registration (below)
 * and the email-list signup, which stores the same record on main."emailMarketingSubscribers"
 * so a waitlist signup can be joined to the campaign that brought it.
 */
export const sanitizeAttribution = (raw: any): IAttributionFields => {
    const source = (raw && typeof raw === 'object') ? raw : {};

    const landingPath = truncate(source.landingPath, MAX_PATH_LENGTH);

    return {
        utmSource: truncateUtm(source.utmSource),
        utmMedium: truncateUtm(source.utmMedium),
        utmCampaign: truncateUtm(source.utmCampaign),
        utmContent: truncateUtm(source.utmContent),
        utmTerm: truncateUtm(source.utmTerm),
        referrer: truncate(source.referrer, MAX_REFERRER_LENGTH),
        landingPath: landingPath ? landingPath.split(/[?#]/)[0] : undefined,
        surface: truncate(source.surface, MAX_SURFACE_LENGTH),
    };
};

export const sanitizeUserAcquisition = (
    raw: any,
    context: { userId: string; brandVariation?: string },
): IUserAcquisitionParams => ({
    userId: context.userId,
    ...sanitizeAttribution(raw),
    brandVariation: truncate(context.brandVariation, MAX_SURFACE_LENGTH),
});

export default class UserAcquisitionStore {
    db: IConnection;

    constructor(dbConnection) {
        this.db = dbConnection;
    }

    createAcquisition(params: IUserAcquisitionParams) {
        const queryString = knexBuilder.insert(params)
            .into(USER_ACQUISITION_TABLE_NAME)
            .returning('id')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }

    /**
     * Signups per campaign in a window — the read the weekly marketing loop
     * makes. `utmCampaign IS NOT NULL` matches the partial index.
     */
    countByCampaign(fromDate: string, toDate: string) {
        const queryString = knexBuilder
            .select('utmSource', 'utmMedium', 'utmCampaign', 'utmContent')
            .count('id as count')
            .from(USER_ACQUISITION_TABLE_NAME)
            .whereNotNull('utmCampaign')
            .andWhere('createdAt', '>=', fromDate)
            .andWhere('createdAt', '<', toDate)
            .groupBy('utmSource', 'utmMedium', 'utmCampaign', 'utmContent')
            .orderBy('count', 'desc')
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }
}
