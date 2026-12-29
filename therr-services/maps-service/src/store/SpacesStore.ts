import KnexBuilder, { Knex } from 'knex';
import * as countryGeo from 'country-reverse-geocoding';
import {
    Categories, Content, Location, SpaceBusinessStatuses,
} from 'therr-js-utilities/constants';
import formatSQLJoinAsJSON from 'therr-js-utilities/format-sql-join-as-json';
import { InternalConfigHeaders } from 'therr-js-utilities/internal-rest-request';
import { IConnection } from './connection';
import { storage } from '../api/aws';
import MediaStore, { ICreateMediaParams } from './MediaStore';
import getBucket from '../utilities/getBucket';
import findUsers from '../utilities/findUsers';
import { isTextUnsafe } from '../utilities/contentSafety';
import { SPACE_INCENTIVES_TABLE_NAME } from './SpaceIncentivesStore';
import { ICreateAreaParams, IDeleteAreasParams } from './common/models';
import { sanitizeNotificationMsg } from './common/utils';
import { getRatings } from '../utilities/getReactions';

const { ComplementaryCategoriesMap } = Categories;

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export const SPACES_TABLE_NAME = 'main.spaces';

const countryReverseGeo = countryGeo.country_reverse_geocoding();
const maxNotificationMsgLength = 100;
export const DEFAULT_RADIUS_MEDIUM = 10; // Small radius default to prevent overlap db constraint

export interface ICreateSpaceParams extends ICreateAreaParams {
    addressReadable?: string;
    requestedByUserId?: string;
    organizationId?: string;
    isClaimPending?: boolean;
    incentiveCurrencyId?: string;
    thirdPartyRatings?: any;
    happyHours?: any;
    openingHours?: any;
    featuredIncentiveKey?: string;
    featuredIncentiveValue?: number;
    featuredIncentiveRewardKey?: string;
    featuredIncentiveRewardValue?: number;
    featuredIncentiveCurrencyId?: string;
    phoneNumber?: string;
    businessEmail?: string;
    websiteUrl?: string;
    menuUrl?: string;
    orderUrl?: string;
    reservationUrl?: string;
    businessTransactionId?: string;
    businessTransactionName?: string;
    isPointOfInterest?: boolean;
    addressStreetAddress?: string;
    addressRegion?: string;
    addressLocality?: string;
    postalCode?: number;
    priceRange?: number;
}

// TODO: This needs more security logic to ensure the requesting user has permissions to view
// non-public images
const getSpacesToMediaAndUsersAndRatings = (spaces: any[], media?: any[] | null, users?: any[] | null, ratings?: any[] | null) => {
    const imageExpireTime = Date.now() + 60 * 60 * 1000; // 60 minutes
    const matchingUsers: any = {};
    const signingPromises: any = [];

    // Build a Map for O(1) user lookups instead of O(n) array.find per space
    const usersMap: Map<string, any> = new Map();
    if (users) {
        users.forEach((user) => usersMap.set(user.id, user));
    }

    const mappedSpaces = spaces.map((space, index) => {
        const modifiedSpace = space;
        modifiedSpace.media = [];
        modifiedSpace.user = {};
        modifiedSpace.rating = ratings?.[index] || {};

        // MEDIA
        if (space.medias?.length) {
            modifiedSpace.media = space.medias.filter((m) => {
                if (m.type === Content.mediaTypes.USER_IMAGE_PRIVATE) {
                    const bucket = getBucket(m.type);
                    if (bucket) {
                        let promise;
                        if (bucket === getBucket(Content.mediaTypes.USER_IMAGE_PRIVATE)) {
                            promise = Promise.resolve({
                                [m.path]: `${process.env.IMAGE_KIT_URL_PRIVATE}${m.path}`,
                            });
                        } else {
                            promise = storage
                                .bucket(bucket)
                                .file(m.path)
                                .getSignedUrl({
                                    version: 'v4',
                                    action: 'read',
                                    expires: imageExpireTime,
                                    extensionHeaders: {
                                        'Cache-Control': 'public, max-age=43200', // 1 day
                                    },
                                })
                                .then((urls) => ({
                                    [m.path]: urls[0],
                                }))
                                .catch((err) => {
                                    console.log(err);
                                    return {};
                                });
                        }
                        signingPromises.push(promise);
                    } else {
                        console.log('SpacesStore.ts: bucket is undefined');
                    }

                    return true;
                }

                return false;
            });
        }

        // USER - O(1) Map lookup
        const matchingUser = usersMap.get(modifiedSpace.fromUserId);
        if (matchingUser) {
            matchingUsers[matchingUser.id] = matchingUser;
            modifiedSpace.fromUserName = matchingUser.userName;
            modifiedSpace.fromUserFirstName = matchingUser.firstName;
            modifiedSpace.fromUserLastName = matchingUser.lastName;
            modifiedSpace.fromUserMedia = matchingUser.media;
            modifiedSpace.fromUserIsSuperUser = matchingUser.isSuperUser;
        }

        return modifiedSpace;
    });

    return {
        matchingUsers,
        mappedSpaces,
        signingPromises,
    };
};

export default class SpacesStore {
    db: IConnection;

    mediaStore: MediaStore;

    constructor(dbConnection, mediaStore) {
        this.db = dbConnection;
        this.mediaStore = mediaStore;
    }

    /**
     * This is used to check for duplicates before creating a new spaces
     */
    get(filters) {
        const notificationMsg = filters.notificationMsg
            ? `${sanitizeNotificationMsg(filters.notificationMsg).substring(0, maxNotificationMsgLength)}`
            : `${sanitizeNotificationMsg(filters.message).substring(0, maxNotificationMsgLength)}`;
        // hard limit to prevent overloading client
        const query = knexBuilder
            .from(SPACES_TABLE_NAME)
            .where({
                fromUserId: filters.fromUserId,
                message: filters.message,
                notificationMsg,
            });

        return this.db.read.query(query.toString()).then((response) => response.rows);
    }

    /**
     * This is used to check for duplicates/overlaps before creating a new spaces for events
     */
    getByLocation(coords, radius = DEFAULT_RADIUS_MEDIUM) {
        const newGeom = `ST_SetSRID(ST_Buffer(ST_MakePoint(${coords.longitude}, ${coords.latitude})::geography, ${radius})::geometry, 4326)`;
        const query = knexBuilder
            .from(SPACES_TABLE_NAME)
            .where(knexBuilder.raw(`
                ST_Relate(geom, ${newGeom}, '2********')
            `));

        return this.db.read.query(query.toString()).then((response) => response.rows);
    }

    // eslint-disable-next-line default-param-last
    searchMySpaces(conditions: any = {}, returning, userId: string, overrides?: any, includePublicResults = true) {
        const offset = conditions.pagination.itemsPerPage * (conditions.pagination.pageNumber - 1);
        const limit = conditions.pagination.itemsPerPage;
        let queryString: any = knexBuilder
            .select((returning && returning.length) ? returning : '*')
            .from(SPACES_TABLE_NAME)
            .where({
                fromUserId: userId,
                isMatureContent: false, // content that has been blocked
            });

        if (conditions.query != undefined && conditions.filterBy) { // eslint-disable-line eqeqeq
            const operator = conditions.filterOperator || '=';
            const query = operator === 'ilike' ? `%${conditions.query}%` : conditions.query;

            queryString = queryString.andWhere((builder) => {
                builder.where(conditions.filterBy, operator, query);
                if (includePublicResults) {
                    builder.orWhere({ isPublic: true });
                }
            });
        }

        if (overrides?.userOrganizations?.length) {
            queryString = queryString.orWhereIn('organizationId', overrides?.userOrganizations);
        }

        queryString = queryString
            .orderBy('createdAt', 'desc')
            .limit(limit)
            .offset(offset)
            .toString();

        return this.db.read.query(queryString).then((response) => {
            // Strip internal-only fields from API responses
            response.rows.forEach((s) => { delete s.businessEmail; }); // eslint-disable-line no-param-reassign
            const configuredResponse = formatSQLJoinAsJSON(response.rows, []);
            return configuredResponse;
        });
    }

    getById(id) {
        const query = knexBuilder
            .select([
                `${SPACES_TABLE_NAME}.id`,
                `${SPACES_TABLE_NAME}.fromUserId`,
                `${SPACES_TABLE_NAME}.notificationMsg`,
            ])
            .from(SPACES_TABLE_NAME)
            .leftJoin(SPACE_INCENTIVES_TABLE_NAME, `${SPACES_TABLE_NAME}.id`, `${SPACE_INCENTIVES_TABLE_NAME}.spaceId`)
            .columns([
                `${SPACE_INCENTIVES_TABLE_NAME}.id as incentives[].id`,
                `${SPACE_INCENTIVES_TABLE_NAME}.incentiveKey as incentives[].incentiveKey`,
                `${SPACE_INCENTIVES_TABLE_NAME}.incentiveValue as incentives[].incentiveValue`,
                `${SPACE_INCENTIVES_TABLE_NAME}.incentiveRewardKey as incentives[].incentiveRewardKey`,
                `${SPACE_INCENTIVES_TABLE_NAME}.incentiveRewardValue as incentives[].incentiveRewardValue`,
                `${SPACE_INCENTIVES_TABLE_NAME}.incentiveCurrencyId as incentives[].incentiveCurrencyId`,
                `${SPACE_INCENTIVES_TABLE_NAME}.isActive as incentives[].isActive`,
                `${SPACE_INCENTIVES_TABLE_NAME}.isFeatured as incentives[].isFeatured`,
                `${SPACE_INCENTIVES_TABLE_NAME}.maxUseCount as incentives[].maxUseCount`,
                `${SPACE_INCENTIVES_TABLE_NAME}.minUserDataProps as incentives[].minUserDataProps`,
                `${SPACE_INCENTIVES_TABLE_NAME}.region as incentives[].region`,
                `${SPACE_INCENTIVES_TABLE_NAME}.requiredUserDataProps as incentives[].requiredUserDataProps`,
                `${SPACE_INCENTIVES_TABLE_NAME}.startsAt as incentives[].startsAt`,
                `${SPACE_INCENTIVES_TABLE_NAME}.endsAt as incentives[].endsAt`,
            ])
            .where({
                [`${SPACES_TABLE_NAME}.id`]: id,
            });

        return this.db.read.query(query.toString())
            .then((response) => formatSQLJoinAsJSON(response.rows, [{ propKey: 'incentives', propId: 'id' }]));
    }

    getByIdSimple(id) {
        const query = knexBuilder
            .select([
                'id',
                'category',
                'fromUserId',
                'requestedByUserId',
                'organizationId',
                'isPublic',
                'isMatureContent',
                'latitude',
                'longitude',
                'message',
                'notificationMsg',
                'radius',
                'region',
                'addressReadable',
                'latitude',
                'longitude',
            ])
            .from(SPACES_TABLE_NAME)
            .where({
                id,
            });

        return this.db.read.query(query.toString())
            .then((response) => response.rows);
    }

    getByIdForDisplayRequest(id) {
        const query = knexBuilder
            .select([
                'id',
                'fromUserId',
                'requestedByUserId',
                'isClaimPending',
                'notificationMsg',
                'addressStreetAddress',
                'addressLocality',
                'addressRegion',
                'postalCode',
                'businessEmail',
            ])
            .from(SPACES_TABLE_NAME)
            .where({ id });

        return this.db.read.query(query.toString())
            .then((response) => response.rows);
    }

    // Returns true if the given coordinates are within maxDistanceMeters of the space's center.
    // Used by the check-in endpoint to validate physical proximity server-side.
    isWithinCheckinDistance(spaceId: string, userLatitude: number, userLongitude: number, maxDistanceMeters: number) {
        const queryString = knexBuilder.raw(`
            SELECT id FROM main.spaces
            WHERE id = ?
              AND ST_DWithin(
                  "geomCenter"::geography,
                  ST_MakePoint(?, ?)::geography,
                  ?
              )
            LIMIT 1
        `, [spaceId, userLongitude, userLatitude, maxDistanceMeters]).toString();

        return this.db.read.query(queryString).then((response) => response.rows.length > 0);
    }

    // Combine with search to avoid getting count out of sync
    countRecords(params, fromUserIds) {
        let proximityMax = Location.AREA_PROXIMITY_METERS;
        if ((params.filterBy && params.filterBy === 'distance') && params.query) {
            proximityMax = params.query;
        }
        let queryString = knexBuilder
            .from(SPACES_TABLE_NAME)
            .count('*')
            // Use geomCenter (POINT) instead of geom (POLYGON) for faster proximity checks
            .where(knexBuilder.raw('ST_DWithin("geomCenter"::geography, ST_MakePoint(?, ?)::geography, ?)', [params.longitude, params.latitude, proximityMax]));

        if ((params.filterBy && params.filterBy !== 'distance')) {
            if (params.filterBy === 'fromUserIds') {
                queryString = queryString.andWhere((builder) => {
                    builder.whereIn('fromUserId', fromUserIds);
                });
            } else if (params.query != undefined) { // eslint-disable-line eqeqeq
                queryString = queryString.andWhere({
                    [params.filterBy]: params.query || '',
                });
            }
        }

        return this.db.read.query(queryString.toString()).then((response) => response.rows);
    }

    // eslint-disable-next-line default-param-last
    searchSpaces(conditions: any = {}, returning, fromUserIds: string[] = [], overrides?: any, includePublicResults = true) {
        const offset = conditions.pagination.itemsPerPage * (conditions.pagination.pageNumber - 1);
        const limit = conditions.pagination.itemsPerPage;
        let proximityMax = overrides?.distanceOverride || Location.AREA_PROXIMITY_METERS;
        if ((conditions.filterBy && conditions.filterBy === 'distance') && conditions.query) {
            proximityMax = conditions.query;
        }
        let returningMod = ((returning && returning.length) ? returning : '*');
        returningMod = overrides?.shouldLimitDetail
            ? ['id', 'addressReadable', 'category', 'websiteUrl', 'notificationMsg', 'latitude', 'longitude',
                'medias', 'mediaIds', 'createdAt', 'updatedAt']
            : returningMod;
        if (!overrides?.isRequestAuthorized) {
            // Public listing/summary view
            returningMod = [
                'id',
                'areaType',
                'locale',
                'addressReadable',
                'addressLocality',
                'addressRegion',
                'category',
                'websiteUrl',
                'notificationMsg',
                'medias',
                'mediaIds',
                'hashTags',
                'latitude',
                'longitude',
                'radius',
                'isMatureContent',
                'isModeratorApproved',
                'createdAt',
                'updatedAt',
                'featuredIncentiveKey',
                'featuredIncentiveValue',
                'featuredIncentiveRewardKey',
                'featuredIncentiveRewardValue',
                'featuredIncentiveCurrencyId',
                'phoneNumber',
                'isPointOfInterest',
                'priceRange',
                'openingHours',
                'interestsKeys',
            ];
        }
        const firstWhere: any = {
            isMatureContent: false, // content that has been blocked
        };
        // The `isClaimPending` filter is the admin moderation queue, not an ordinary search.
        // It is a global, newest-first list of claims awaiting review, so it opts out of the
        // proximity filter, the distance ordering and the "or isPublic" widening below — each
        // of which silently turns the queue into "the nearest N public spaces" instead.
        const isClaimQueue = conditions.filterBy === 'isClaimPending';
        if (!isClaimQueue) {
            firstWhere.isClaimPending = false; // hide pending claim requests
        }
        const hasGeoCoordinates = conditions.longitude != null && conditions.latitude != null;
        const isUserIdFilter = conditions.filterBy === 'fromUserIds' && fromUserIds.length > 0;

        let queryString: any = knexBuilder
            .select(returningMod)
            .from(SPACES_TABLE_NAME);

        // Skip geospatial filter when searching for a specific user's spaces (no coordinates needed)
        if (hasGeoCoordinates && !isUserIdFilter && !isClaimQueue) {
            // NOTE: Cast to a geography type to search distance within n meters
            // Use geomCenter (POINT) instead of geom (POLYGON) for faster proximity checks
            queryString = queryString.where(knexBuilder.raw('ST_DWithin("geomCenter"::geography, ST_MakePoint(?, ?)::geography, ?)', [conditions.longitude, conditions.latitude, proximityMax])) // eslint-disable-line quotes, max-len
                .andWhere(firstWhere);
        } else {
            queryString = queryString.where(firstWhere);
        }

        // Category filter for directory landing pages (e.g. /locations/restaurants)
        if (overrides?.category) {
            queryString = queryString.andWhere('category', overrides.category);
        }

        if ((conditions.filterBy && conditions.filterBy !== 'distance') && conditions.query != undefined) { // eslint-disable-line eqeqeq
            const operator = conditions.filterOperator || '=';
            let query = operator === 'ilike' ? `%${conditions.query}%` : conditions.query;
            if (query === 'true') {
                query = true;
            }
            if (query === 'false') {
                query = false;
            }

            if (conditions.filterBy === 'fromUserIds') {
                queryString = queryString.andWhere((builder) => {
                    builder.whereIn('fromUserId', fromUserIds);
                    if (includePublicResults) {
                        builder.orWhere({ isPublic: true });
                    }
                });
            } else if (isClaimQueue && query === true) {
                // A claim awaiting review takes one of two shapes, and the queue has to hold both:
                //   1. A brand new space requested through `POST /spaces/request-claim`, which is
                //      created with `isClaimPending` true and stays hidden until approved.
                //   2. A claim on a space that already exists on the map, through
                //      `POST /spaces/request-claim/:spaceId`. That one only stamps
                //      `requestedByUserId` — deliberately, since flipping `isClaimPending` would
                //      pull a live business off the map for the length of the review.
                // Approval hands ownership to the claimant (see `approveClaim`), which is what
                // drops shape 2 back out of this list.
                queryString = queryString.andWhere((builder) => {
                    builder.where('isClaimPending', true)
                        .orWhere((unapprovedBuilder) => {
                            unapprovedBuilder
                                .whereNotNull('requestedByUserId')
                                .andWhereRaw('"fromUserId" <> "requestedByUserId"');
                        });
                });
            } else {
                queryString = queryString.andWhere((builder) => {
                    builder.where(conditions.filterBy, operator, query);
                    if (includePublicResults && !isClaimQueue) {
                        builder.orWhere({ isPublic: true });
                    }
                });
            }
        }

        // Sort by distance when geo coordinates are available, otherwise by creation date
        if (hasGeoCoordinates && !isClaimQueue) {
            queryString = queryString
                .orderByRaw('ST_Distance("geomCenter"::geography, ST_MakePoint(?, ?)::geography) ASC', [conditions.longitude, conditions.latitude]);
        } else {
            queryString = queryString
                .orderBy('createdAt', 'desc');
        }

        queryString = queryString
            .limit(limit)
            .offset(offset)
            .toString();

        return this.db.read.query(queryString).then((response) => {
            // Strip internal-only fields from API responses
            response.rows.forEach((s) => { delete s.businessEmail; }); // eslint-disable-line no-param-reassign
            const configuredResponse = formatSQLJoinAsJSON(response.rows, []);
            return configuredResponse;
        });
    }

    searchRelatedSpaces(relatedCoordinates: [string, string][], relatedInterestsKeys: string[] = [], overrides: any = {}, returning: string[] = ['*']) {
        const proximityMax = overrides?.distanceOverride || Location.AREA_PROXIMITY_METERS;
        // Validate that each coordinate pair contains only finite numbers before building WKT
        const coordsAsString = relatedCoordinates.map((coord) => {
            const lng = Number(coord[1]);
            const lat = Number(coord[0]);
            if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
                throw new Error('Invalid coordinate value in relatedCoordinates');
            }
            return `${lng} ${lat}`;
        });
        const centroidGeom = knexBuilder.raw(`(SELECT ST_SetSRID(ST_Centroid('MULTIPOINT (${coordsAsString.join(', ')})'), 4326))`);
        const interestsPlaceholders = relatedInterestsKeys.map(() => '?').join(', ');

        const returningMod = returning?.length ? returning : ['*'];
        const firstWhere: any = {
            isClaimPending: false, // hide pending claim requests
            isMatureContent: false, // content that has been blocked
        };

        let query = knexBuilder
            .select(
                ...returningMod,
                knexBuilder.raw(`"geomCenter" <-> ${centroidGeom} AS dist`),
                knexBuilder.raw(`"geomCenter"::geography <-> ${centroidGeom}::geography AS "distInMeters"`),
                knexBuilder.raw(`ST_Y(${centroidGeom}) AS "centroidLatitude"`),
                knexBuilder.raw(`ST_X(${centroidGeom}) AS "centroidLongitude"`),
            )
            .from(SPACES_TABLE_NAME)
            .where(firstWhere);

        if (overrides.requestorLatitude && overrides.requestorLongitude) {
            query = query
                .andWhere(
                    // eslint-disable-next-line max-len
                    knexBuilder.raw('ST_DWithin("geomCenter"::geography, ST_MakePoint(?, ?)::geography, ?)', [overrides.requestorLongitude, overrides.requestorLatitude, proximityMax]),
                );
        }

        if (relatedInterestsKeys?.length) {
            // TODO: Test this with various interests lists
            query = query.whereRaw(`"interestsKeys" \\?| ARRAY[${interestsPlaceholders}]::text[]`, relatedInterestsKeys);
        }

        query = query.orderBy('dist')
            .limit(5);

        return this.db.read.query(query.toString()).then((response) => {
            // Strip internal-only fields from API responses
            response.rows.forEach((s) => { delete s.businessEmail; }); // eslint-disable-line no-param-reassign
            return response.rows;
        });
    }

    async findSpaces(internalReqHeaders: InternalConfigHeaders, spaceIds, filters, options: any = {}) {
        // hard limit to prevent overloading client
        let restrictedLimit = filters?.limit || 1000;
        restrictedLimit = restrictedLimit > 1000 ? 1000 : restrictedLimit;
        const orderBy = filters.orderBy || `${SPACES_TABLE_NAME}.updatedAt`;
        const order = filters.order || 'DESC';

        let query = knexBuilder
            .from(SPACES_TABLE_NAME)
            .orderBy(orderBy, order)
            .where('isClaimPending', false)
            .whereIn('id', spaceIds || [])
            .limit(restrictedLimit);

        if (filters.before) {
            query = query.andWhere('createdAt', '<', filters.before);
        }

        if (options?.shouldHideMatureContent) {
            query = query.where({ isMatureContent: false });
        }

        const { rows: spaces } = await this.db.read.query(query.toString());
        // Strip internal-only fields from API responses
        spaces.forEach((s) => { delete s.businessEmail; }); // eslint-disable-line no-param-reassign

        if (!options.withMedia && !options.withUser && !options.withRatings) {
            return { spaces, media: {}, users: {} };
        }

        const userIds: string[] = [];
        const spaceResultIds: string[] = [];

        spaces.forEach((space) => {
            if (options.withUser) {
                userIds.push(space.fromUserId);
            }
            if (options.withRatings) {
                spaceResultIds.push(space.id);
            }
        });

        // NOTE: The media db was replaced by moment.medias JSONB, so the first slot is always null
        const [media, users, ratings] = await Promise.all([
            Promise.resolve(null),
            options.withUser ? findUsers({ ids: userIds }, internalReqHeaders) : Promise.resolve(null),
            options.withRatings ? getRatings('space', spaceResultIds, internalReqHeaders) : Promise.resolve(null),
        ]);

        const spacesMedia = getSpacesToMediaAndUsersAndRatings(spaces, media, users, ratings);
        const signedUrlResponses = await Promise.all(spacesMedia.signingPromises);

        return {
            spaces: spacesMedia.mappedSpaces,
            media: signedUrlResponses.reduce((prev: any, curr: any) => ({ ...curr, ...prev }), {}),
            users: spacesMedia.matchingUsers,
        };
    }

    async createSpace(params: ICreateSpaceParams) {
        const region = countryReverseGeo.get_country(params.latitude, params.longitude);
        const notificationMsg = params.notificationMsg
            ? `${sanitizeNotificationMsg(params.notificationMsg).substring(0, maxNotificationMsgLength)}`
            : `${sanitizeNotificationMsg(params.message).substring(0, maxNotificationMsgLength)}`;

        // TODO: Support creating multiple
        // eslint-disable-next-line no-param-reassign
        params.media = params.media
            ? params.media.map((media, index): ICreateMediaParams => ({
                ...media,
                fromUserId: params.fromUserId,
                altText: `${notificationMsg} ${index}`,
            }))
            : undefined;

        let mediaIds: string | undefined;
        if (params.media) {
            try {
                const createdIds = await this.mediaStore.create(params.media[0]);
                mediaIds = createdIds.toString();
            } catch (err) {
                console.log(err);
                mediaIds = '[]';
            }
        }

        const isTextMature = isTextUnsafe([notificationMsg, params.message, params.hashTags || '']);

        const radius = params.radius || DEFAULT_RADIUS_MEDIUM;
        const sanitizedParams: Partial<ICreateSpaceParams> = {
            addressReadable: params.addressReadable || '',
            areaType: params.areaType || 'spaces',
            category: params.category || 'uncategorized',
            expiresAt: params.expiresAt,
            fromUserId: params.fromUserId,
            requestedByUserId: params.requestedByUserId,
            locale: params.locale,
            isPublic: isTextMature ? false : !!params.isPublic, // NOTE: For now make this content private to reduce public, mature content
            isClaimPending: params.isClaimPending || false,
            isMatureContent: isTextMature || !!params.isMatureContent,
            message: params.message,
            notificationMsg,
            mediaIds: mediaIds || params.mediaIds || '',
            mentionsIds: params.mentionsIds || '',
            hashTags: params.hashTags || '',
            maxViews: params.maxViews || 0,
            maxProximity: params.maxProximity,
            latitude: params.latitude,
            longitude: params.longitude,
            radius,
            region: region?.code,
            polygonCoords: params.polygonCoords ? JSON.stringify(params.polygonCoords) : JSON.stringify([]),
            featuredIncentiveKey: params.featuredIncentiveKey,
            featuredIncentiveValue: params.featuredIncentiveValue,
            featuredIncentiveRewardKey: params.featuredIncentiveRewardKey,
            featuredIncentiveRewardValue: params.featuredIncentiveRewardValue,
            featuredIncentiveCurrencyId: params.featuredIncentiveCurrencyId,
            phoneNumber: params.phoneNumber,
            businessEmail: params.businessEmail,
            websiteUrl: params.websiteUrl,
            menuUrl: params.menuUrl,
            orderUrl: params.orderUrl,
            reservationUrl: params.reservationUrl,
            businessTransactionId: params.businessTransactionId,
            businessTransactionName: params.businessTransactionName,
            isPointOfInterest: params.isPointOfInterest,
            addressStreetAddress: params.addressStreetAddress,
            addressRegion: params.addressRegion,
            addressLocality: params.addressLocality,
            postalCode: params.postalCode,
            priceRange: params.priceRange,
            geom: knexBuilder.raw(`ST_SetSRID(ST_Buffer(ST_MakePoint(${params.longitude}, ${params.latitude})::geography, ${radius})::geometry, 4326)`),
            // Every proximity search (ST_DWithin / ST_Distance in searchSpaces, countRecords,
            // getSpacePairings, isWithinCheckinDistance) reads `geomCenter`, not `geom`. The
            // 2024-05-23 migration that added the column backfilled it once; nothing wrote it
            // for new rows afterwards, so every space created through the app since then had a
            // NULL centre and was invisible to search. Keep it populated alongside `geom`.
            geomCenter: knexBuilder.raw(`ST_SetSRID(ST_MakePoint(${params.longitude}, ${params.latitude}), 4326)`),
        };

        if (params.medias) {
            (sanitizedParams as any).medias = JSON.stringify(params.medias);
        }

        if (params.happyHours) {
            sanitizedParams.happyHours = JSON.stringify(params.happyHours);
        }

        if (params.openingHours) {
            sanitizedParams.openingHours = JSON.stringify(params.openingHours);
        }

        if (params.thirdPartyRatings) {
            sanitizedParams.thirdPartyRatings = params.thirdPartyRatings ? JSON.stringify(params.thirdPartyRatings) : JSON.stringify({});
        }

        // TODO: Implement use of Categories.ts
        if (params.interestsKeys) {
            sanitizedParams.interestsKeys = JSON.stringify(params.interestsKeys) as any;
        } else if (Categories.SpaceCategories.includes(params.category) && Categories.CategoryToInterestsMap[params.category]) {
            const interests = Categories.CategoryToInterestsMap[params.category];
            sanitizedParams.interestsKeys = JSON.stringify(interests) as any;
        } else if (Content.interestsMap[`forms.editMoment.categories.${params.category}`]) {
            // Set a default interests where ever valid
            const interests = [Content.interestsMap[`forms.editMoment.categories.${params.category}`]];
            sanitizedParams.interestsKeys = JSON.stringify(interests) as any;
        }

        const queryString = knexBuilder.insert(sanitizedParams)
            .into(SPACES_TABLE_NAME)
            .returning('*')
            .toString();

        const response = await this.db.write.query(queryString);
        return response.rows;
    }

    updateSpace(id: string, params: any = {}) {
        // TODO: Support creating multiple
        // eslint-disable-next-line no-param-reassign
        params.media = params.media
            ? params.media.map((media, index): ICreateMediaParams => ({
                ...media,
                fromUserId: params.fromUserId,
                altText: `${params.notificationMsg} ${index}`,
            }))
            : undefined;

        const mediaPromise: Promise<string | undefined> = params.media
            ? this.mediaStore.create(params.media[0]).then((mediaIds) => mediaIds.toString()).catch((err) => {
                console.log(err);
                return '[]';
            })
            : Promise.resolve(undefined);

        return mediaPromise.then((mediaIds: string | undefined) => {
            const isTextMature = isTextUnsafe([params.notificationMsg, params.message, params.hashTags || '']);

            const sanitizedParams: Partial<ICreateSpaceParams> = {
                requestedByUserId: params.requestedByUserId,
                addressReadable: params.addressReadable,
                notificationMsg: params.notificationMsg,
                message: params.message,
                category: params.category,
                isMatureContent: params.isMatureContent || isTextMature ? true : undefined,
                isClaimPending: params.isClaimPending,
                isPublic: params.isMatureContent === true ? true : undefined, // NOTE: For now make this content private to reduce public, mature content
                featuredIncentiveKey: params.featuredIncentiveKey,
                featuredIncentiveValue: params.featuredIncentiveValue,
                featuredIncentiveRewardKey: params.featuredIncentiveRewardKey,
                featuredIncentiveRewardValue: params.featuredIncentiveRewardValue,
                incentiveCurrencyId: params.incentiveCurrencyId,
                mediaIds: mediaIds || params.mediaIds || undefined,
                phoneNumber: params.phoneNumber,
                businessEmail: params.businessEmail,
                websiteUrl: params.websiteUrl,
                menuUrl: params.menuUrl,
                orderUrl: params.orderUrl,
                reservationUrl: params.reservationUrl,
                businessTransactionId: params.businessTransactionId,
                businessTransactionName: params.businessTransactionName,
                isPointOfInterest: params.isPointOfInterest,
                addressStreetAddress: params.addressStreetAddress,
                addressRegion: params.addressRegion,
                addressLocality: params.addressLocality,
                postalCode: params.postalCode,
                priceRange: params.priceRange,
                hashTags: params.hashTags,
            };

            if (params.medias) {
                (sanitizedParams as any).medias = JSON.stringify(params.medias);
            }

            if (params.thirdPartyRatings) {
                sanitizedParams.thirdPartyRatings = JSON.stringify(params.thirdPartyRatings);
            }

            if (params.openingHours) {
                sanitizedParams.openingHours = JSON.stringify(params.openingHours);
            }

            if (params.interestsKeys) {
                sanitizedParams.interestsKeys = JSON.stringify(params.interestsKeys) as any;
            }

            (sanitizedParams as any).updatedAt = new Date();

            // The WHERE clause below is the ownership check, so a missing `fromUserId` is a
            // caller bug, never "update any owner's row". Knex does reject the undefined
            // binding on its own, but with a message that says nothing about ownership —
            // and callers that swallow update errors then report success having written
            // nothing. Fail loudly enough that the log names the cause.
            if (!params.fromUserId) {
                return Promise.reject(new Error('SpacesStore.updateSpace requires params.fromUserId (ownership check)'));
            }

            const queryString = knexBuilder.update(sanitizedParams)
                .into(SPACES_TABLE_NAME)
                .where({ id, fromUserId: params.fromUserId }) // users can only update their own spaces
                .returning('*')
                .toString();

            return this.db.write.query(queryString).then((response) => response.rows);
        });
    }

    /**
     * Approve a pending space request or claim. The two shapes (see the claim-queue
     * predicate in `searchSpaces`) mean different things on approval, and every CASE
     * below reads the row's values from *before* the update:
     *
     *   - A space request (`isClaimPending = true`) is published. When the requester
     *     is not the owner it was a consumer's "Request a Space" suggestion, created
     *     under the super admin: the space becomes unclaimed inventory a business can
     *     later claim, so `requestedByUserId` is cleared — left set, the queue predicate
     *     and `isClaimAwaitingApproval` would report it as pending forever and
     *     `isUnclaimed` would never be true again. When the requester already owns the
     *     row (created from the dashboard) nothing but the flag changes.
     *   - A claim on an existing space (`isClaimPending = false`, `requestedByUserId`
     *     set) transfers ownership to the claimant. `searchMySpaces` keys off
     *     `fromUserId`, so without the transfer the approved business still could not
     *     see or manage the space it had just been told it owned.
     *
     * Either way `businessStatus` is reset. Corrections never auto-apply to an owned space, so
     * a "permanently closed" notice left by visitors could never be cleared once it has an owner.
     *
     * Ownership moves here and only here. `updateSpace` scopes its WHERE to
     * `fromUserId` as an ownership check, and letting it reassign the same column would
     * let any caller hand a space to itself.
     */
    approveClaim(id: string) {
        const queryString = knexBuilder.update({
            isClaimPending: false,
            fromUserId: knexBuilder.raw(
                'CASE WHEN "isClaimPending" = false THEN COALESCE("requestedByUserId", "fromUserId") ELSE "fromUserId" END',
            ),
            requestedByUserId: knexBuilder.raw(
                'CASE WHEN "isClaimPending" = true AND "requestedByUserId" IS DISTINCT FROM "fromUserId" THEN NULL ELSE "requestedByUserId" END',
            ),
            businessStatus: null,
            updatedAt: new Date(),
        })
            .into(SPACES_TABLE_NAME)
            .where({ id })
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }

    reassign(fromUserId: string, toUserId: string) {
        // Ownership is `fromUserId`. This once wrote `id` — the space's primary key — so a deleted
        // account's spaces were never actually handed over, and an account owning two or more
        // failed the whole delete on a primary key conflict.
        const queryString = knexBuilder.update({
            fromUserId: toUserId,
        })
            .from(SPACES_TABLE_NAME)
            .where('fromUserId', fromUserId)
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }

    /**
     * Test account cleanup (DELETE /test-account-content). Spaces are hidden, never deleted: a
     * space can carry other users' moments (no cascade, by design — see deleteUserData) plus
     * incentives, metrics and claims, and a reviewer's test space is already private from the
     * moment it is created. Hiding here covers spaces made before the account was flagged.
     */
    hideTestAccountSpaces(userId: string): Promise<number> {
        const queryString = knexBuilder.update({ isPublic: false, updatedAt: new Date() })
            .into(SPACES_TABLE_NAME)
            .where('fromUserId', userId)
            .andWhere('isPublic', true)
            .toString();

        return this.db.write.query(queryString).then((response) => response.rowCount || 0);
    }

    delete(fromUserId: string) {
        const queryString = knexBuilder.delete()
            .from(SPACES_TABLE_NAME)
            .where('fromUserId', fromUserId)
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }

    searchPairedSpaces(spaceId: string, latitude: number, longitude: number, category: string, options: { radiusMeters?: number } = {}) {
        const radiusMeters = options.radiusMeters || 8000;
        const complementaryCategories = ComplementaryCategoriesMap[category] || [];

        // LEFT JOIN feedback to boost/penalize based on user votes
        // feedbackScore = SUM(+/-1 * weight), where authenticated votes count 2x anonymous
        // catScore (0-2) + feedbackScore gives the final ranking
        const queryString = knexBuilder.raw(`
            SELECT
                s.id, s."notificationMsg", s.category, s.medias, s."addressReadable",
                s.latitude, s.longitude, s."priceRange",
                s."geomCenter"::geography <-> ST_MakePoint(?, ?)::geography AS "distInMeters",
                CASE
                    WHEN s.category = ANY(?) THEN 2
                    WHEN s.category != ? THEN 1
                    ELSE 0
                END
                + COALESCE(fb."feedbackScore", 0) AS "catScore"
            FROM main.spaces s
            LEFT JOIN (
                SELECT
                    "pairedSpaceId",
                    SUM(
                        (CASE WHEN "isHelpful" THEN 1 ELSE -1 END)
                        * (CASE WHEN "userId" IS NOT NULL THEN 2 ELSE 1 END)
                    ) AS "feedbackScore"
                FROM main."spacePairingFeedback"
                WHERE "sourceSpaceId" = ?
                GROUP BY "pairedSpaceId"
            ) fb ON fb."pairedSpaceId" = s.id
            WHERE
                s.id != ?
                AND s."isPublic" = true
                AND s."isMatureContent" = false
                AND s."isClaimPending" = false
                AND s."businessStatus" IS DISTINCT FROM ?
                AND ST_DWithin(s."geomCenter"::geography, ST_MakePoint(?, ?)::geography, ?)
            ORDER BY "catScore" DESC, "distInMeters" ASC
            LIMIT 6
        `, [
            longitude, latitude, complementaryCategories, category,
            spaceId, spaceId, SpaceBusinessStatuses.CLOSED, longitude, latitude, radiusMeters,
        ]).toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    deleteSpaces(params: IDeleteAreasParams) {
        // TODO: RSERV-52 | Consider archiving only, and delete associated reactions from reactions-service
        const queryString = knexBuilder.delete()
            .from(SPACES_TABLE_NAME)
            .where('fromUserId', params.fromUserId)
            .whereIn('id', params.ids)
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows);
    }
}
