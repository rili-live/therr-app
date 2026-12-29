/* eslint-disable quotes, max-len */
import { expect } from 'chai';
import sinon from 'sinon';
import SpacesStore from '../../src/store/SpacesStore';

const createMockStore = () => ({
    read: {
        query: sinon.stub().callsFake(() => Promise.resolve({ rows: [] })),
    },
});

const createMockWritableStore = () => ({
    read: {
        query: sinon.stub().callsFake(() => Promise.resolve({ rows: [] })),
    },
    write: {
        query: sinon.stub().callsFake(() => Promise.resolve({ rows: [] })),
    },
});

const createMockMediaStore = () => ({
    write: {
        query: sinon.stub().callsFake(() => Promise.resolve({})),
    },
});

const baseConditions = {
    pagination: { itemsPerPage: 20, pageNumber: 1 },
    longitude: -73.9857,
    latitude: 40.7484,
};

describe('SpacesStore', () => {
    describe('countRecords', () => {
        it('queries for total records', () => {
            const expected = `select count(*) from "main"."spaces" where ST_DWithin("geomCenter"::geography, ST_MakePoint(1235.3034, -12.12314)::geography, 1000)`;
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.countRecords({
                longitude: 1235.3034,
                latitude: -12.12314,
                fromUserIds: 'fromUserIds',
            }, [5, 9]);

            expect(mockStore.read.query.args[0][0]).to.be.equal(expected);
        });
    });

    describe('searchSpaces', () => {
        it('queries with postgis functions', () => {
            const expected = `select "id", "areaType", "locale", "addressReadable", "addressLocality", "addressRegion", "category", "websiteUrl", "notificationMsg", "medias", "mediaIds", "hashTags", "latitude", "longitude", "radius", "isMatureContent", "isModeratorApproved", "createdAt", "updatedAt", "featuredIncentiveKey", "featuredIncentiveValue", "featuredIncentiveRewardKey", "featuredIncentiveRewardValue", "featuredIncentiveCurrencyId", "phoneNumber", "isPointOfInterest", "priceRange", "openingHours", "interestsKeys" from "main"."spaces" where ST_DWithin("geomCenter"::geography, ST_MakePoint(15.3034, -1.12314)::geography, 5) and "isMatureContent" = false and "isClaimPending" = false order by ST_Distance("geomCenter"::geography, ST_MakePoint(15.3034, -1.12314)::geography) ASC limit 100 offset 100`;
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                pagination: {
                    itemsPerPage: 100,
                    pageNumber: 2,
                },
                filterBy: 'distance',
                filterOperator: '>',
                query: 5,
                longitude: 15.3034,
                latitude: -1.12314,
                order: 'desc',
            }, []);

            expect(mockStore.read.query.args[0][0]).to.be.equal(expected);
        });

        it('sorts by distance when geo coordinates are available', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                ...baseConditions,
                filterBy: 'distance',
                query: 5000,
            }, []);

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('order by ST_Distance("geomCenter"::geography');
            expect(query).to.include('ASC');
        });

        it('sorts by distance even when filterBy is fromUserIds with coordinates (mobile map use case)', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                ...baseConditions,
                filterBy: 'fromUserIds',
                query: 'connections',
            }, [], ['user-1', 'user-2']);

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('order by ST_Distance("geomCenter"::geography');
            expect(query).to.include('ASC');
            expect(query).to.not.include('"createdAt" desc');
        });

        it('skips geo filter but still sorts by distance for fromUserIds with coordinates', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                ...baseConditions,
                filterBy: 'fromUserIds',
                query: 'connections',
            }, [], ['user-1', 'user-2']);

            const query = mockStore.read.query.args[0][0];
            // Should NOT have ST_DWithin (geo filter skipped for user ID queries)
            expect(query).to.not.include('ST_DWithin');
            // But SHOULD still sort by distance
            expect(query).to.include('ST_Distance');
        });

        it('falls back to createdAt desc when no coordinates are provided', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                pagination: { itemsPerPage: 20, pageNumber: 1 },
                filterBy: 'fromUserIds',
                query: 'connections',
            }, [], ['user-1']);

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('"createdAt" desc');
            expect(query).to.not.include('ST_Distance');
        });

        it('includes fromUserIds filter with public results OR condition', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                ...baseConditions,
                filterBy: 'fromUserIds',
                query: 'connections',
            }, [], ['user-1', 'user-2']);

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('"fromUserId" in (');
            expect(query).to.include('"isPublic" = true');
        });

        it('excludes public results when includePublicResults is false', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                ...baseConditions,
                filterBy: 'fromUserIds',
                query: 'connections',
            }, [], ['user-1'], undefined, false);

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('"fromUserId" in (');
            expect(query).to.not.include('"isPublic" = true');
        });

        it('applies non-fromUserIds filter without duplicate condition', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                ...baseConditions,
                filterBy: 'category',
                filterOperator: '=',
                query: 'restaurant',
            }, []);

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('"isPublic" = true');
            const categoryMatches = query.match(/"category" = 'restaurant'/g);
            expect(categoryMatches).to.have.lengthOf(1);
        });

        it('applies ilike operator for text search filters', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                ...baseConditions,
                filterBy: 'notificationMsg',
                filterOperator: 'ilike',
                query: 'pizza',
            }, []);

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('%pizza%');
            expect(query).to.include('ilike');
        });

        it('uses distanceOverride when provided', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                ...baseConditions,
            }, [], [], { distanceOverride: 32000 });

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('ST_MakePoint(-73.9857, 40.7484)::geography, 32000)');
        });

        it('calculates correct offset from pagination', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                ...baseConditions,
                pagination: { itemsPerPage: 25, pageNumber: 3 },
                filterBy: 'distance',
                query: 5000,
            }, []);

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('limit 25');
            expect(query).to.include('offset 50');
        });

        it('hides claim pending spaces by default', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                ...baseConditions,
                filterBy: 'distance',
                query: 5000,
            }, []);

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('"isClaimPending" = false');
        });

        it('does not filter isClaimPending when filtering by isClaimPending', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                ...baseConditions,
                filterBy: 'isClaimPending',
                filterOperator: '=',
                query: 'true',
            }, []);

            const query = mockStore.read.query.args[0][0];
            // Should NOT have the default isClaimPending = false in the base where
            // (it will appear in the filter condition instead)
            expect(query).to.not.include('"isClaimPending" = false');
        });

        it('does not widen the claim queue with public spaces', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                ...baseConditions,
                filterBy: 'isClaimPending',
                filterOperator: '=',
                query: 'true',
            }, []);

            const query = mockStore.read.query.args[0][0];
            // `or "isPublic" = true` turned the admin moderation queue into "every public
            // space on earth", which both misidentified the rows shown and pushed real
            // pending claims past the page limit.
            expect(query).to.not.include('"isPublic" = true');
        });

        it('returns claims on already-listed spaces that have not been approved yet', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                ...baseConditions,
                filterBy: 'isClaimPending',
                filterOperator: '=',
                query: 'true',
            }, []);

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('"isClaimPending" = true');
            expect(query).to.include('"requestedByUserId" is not null');
            expect(query).to.include('"fromUserId" <> "requestedByUserId"');
        });

        it('orders the claim queue newest first and ignores proximity', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchSpaces({
                ...baseConditions,
                filterBy: 'isClaimPending',
                filterOperator: '=',
                query: 'true',
            }, []);

            const query = mockStore.read.query.args[0][0];
            // Distance-ordering a global review queue silently drops the newest claim
            // whenever 50 nearer spaces exist.
            expect(query).to.not.include('ST_Distance');
            expect(query).to.not.include('ST_DWithin');
            expect(query).to.include('"createdAt" desc');
        });
    });

    describe('approveClaim', () => {
        it('clears the pending flag for the targeted row only', () => {
            const mockStore = createMockWritableStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.approveClaim('space-1');

            const query = mockStore.write.query.args[0][0];
            expect(query).to.include('"isClaimPending" = false');
            expect(query).to.include('where "id" = \'space-1\'');
        });

        it('transfers ownership only for claims on existing spaces, not for space requests', () => {
            const mockStore = createMockWritableStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.approveClaim('space-1');

            const query = mockStore.write.query.args[0][0];
            // A consumer's "Request a Space" row (isClaimPending = true) is created under the
            // super admin; an unconditional COALESCE handed the business page to the consumer.
            expect(query).to.include(
                '"fromUserId" = CASE WHEN "isClaimPending" = false THEN COALESCE("requestedByUserId", "fromUserId") ELSE "fromUserId" END',
            );
        });

        it('clears a visitor-reported status, which could never be cleared once the space is owned', () => {
            const mockStore = createMockWritableStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.approveClaim('space-1');

            expect(mockStore.write.query.args[0][0]).to.include('"businessStatus" = NULL');
        });

        it('releases an approved space request back to unclaimed inventory', () => {
            const mockStore = createMockWritableStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.approveClaim('space-1');

            const query = mockStore.write.query.args[0][0];
            // Leaving requestedByUserId set with owner <> requester kept the row in the admin
            // queue forever and made isUnclaimed permanently false, so no business could claim it.
            expect(query).to.include(
                '"requestedByUserId" = CASE WHEN "isClaimPending" = true AND "requestedByUserId" IS DISTINCT FROM "fromUserId" THEN NULL ELSE "requestedByUserId" END',
            );
        });
    });

    describe('createSpace', () => {
        it('writes geomCenter alongside geom so the row is reachable by proximity search', async () => {
            const mockStore = createMockWritableStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            await store.createSpace({
                fromUserId: 'user-1',
                locale: 'en-us',
                notificationMsg: 'Pappadeaux Seafood Kitchen',
                longitude: -106.5981512,
                latitude: 35.1412542,
            } as any);

            const query = mockStore.write.query.args[0][0];
            expect(query).to.include('"geomCenter"');
            expect(query).to.include('ST_SetSRID(ST_MakePoint(-106.5981512, 35.1412542), 4326)');
            expect(query).to.include('ST_Buffer(ST_MakePoint(-106.5981512, 35.1412542)::geography');
        });
    });

    describe('updateSpace', () => {
        it('rejects when no owner is supplied rather than compiling an undefined binding', async () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            let caught: Error | undefined;
            await store.updateSpace('space-1', { requestedByUserId: 'user-1' }).catch((err) => { caught = err; });

            expect(caught).to.be.an('error');
            expect(caught?.message).to.include('fromUserId');
        });
    });

    describe('searchMySpaces', () => {
        it('sorts by createdAt desc', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchMySpaces({
                pagination: { itemsPerPage: 20, pageNumber: 1 },
            }, '*', 'user-123');

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('"createdAt" desc');
        });

        it('filters by userId and isMatureContent', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchMySpaces({
                pagination: { itemsPerPage: 20, pageNumber: 1 },
            }, '*', 'user-123');

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('"fromUserId" = \'user-123\'');
            expect(query).to.include('"isMatureContent" = false');
        });

        it('applies filter without duplicate condition', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchMySpaces({
                pagination: { itemsPerPage: 20, pageNumber: 1 },
                filterBy: 'category',
                filterOperator: '=',
                query: 'cafe',
            }, '*', 'user-123');

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('"isPublic" = true');
            const categoryMatches = query.match(/"category" = 'cafe'/g);
            expect(categoryMatches).to.have.lengthOf(1);
        });

        it('includes organization spaces when provided', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchMySpaces({
                pagination: { itemsPerPage: 20, pageNumber: 1 },
            }, '*', 'user-123', { userOrganizations: ['org-1', 'org-2'] });

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('"organizationId" in (');
        });

        it('places ORDER BY before LIMIT and OFFSET', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.searchMySpaces({
                pagination: { itemsPerPage: 20, pageNumber: 1 },
            }, '*', 'user-123');

            const query = mockStore.read.query.args[0][0];
            const orderIdx = query.indexOf('"createdAt" desc');
            const limitIdx = query.indexOf('limit');
            expect(orderIdx).to.be.greaterThan(0);
            expect(orderIdx).to.be.lessThan(limitIdx);
        });
    });

    describe('searchSpaces - businessEmail stripping', () => {
        it('strips businessEmail from search results', () => {
            const mockRows = [
                { id: '1', notificationMsg: 'Test', businessEmail: 'secret@example.com' },
                { id: '2', notificationMsg: 'Test2', businessEmail: 'other@example.com' },
            ];
            const mockStore = {
                read: {
                    query: sinon.stub().resolves({ rows: mockRows }),
                },
            };
            const mockMediaStore = {
                write: {
                    query: sinon.stub().resolves({}),
                },
            };
            const store = new SpacesStore(mockStore, mockMediaStore);
            return store.searchSpaces({
                pagination: { itemsPerPage: 10, pageNumber: 1 },
                filterBy: 'distance',
                query: 5,
                longitude: 15,
                latitude: -1,
            }, []).then((results: any) => {
                // Results go through formatSQLJoinAsJSON, so check the raw rows were mutated
                mockRows.forEach((row: any) => {
                    expect(row).to.not.have.property('businessEmail');
                });
            });
        });
    });

    describe('findSpaces - businessEmail stripping', () => {
        it('strips businessEmail from found spaces', () => {
            const mockRows = [
                {
                    id: 'abc', notificationMsg: 'Place', businessEmail: 'biz@example.com', mediaIds: '',
                },
            ];
            const mockStore = {
                read: {
                    query: sinon.stub().resolves({ rows: mockRows }),
                },
            };
            const mockMediaStore = {
                write: {
                    query: sinon.stub().resolves({}),
                },
            };
            const store = new SpacesStore(mockStore, mockMediaStore);
            const mockHeaders = { 'x-platform': 'test', 'x-brand-variation': 'therr', 'x-localecode': 'en-us' } as any;
            return store.findSpaces(mockHeaders, ['abc'], { limit: 1 }).then(({ spaces }: any) => {
                spaces.forEach((space: any) => {
                    expect(space).to.not.have.property('businessEmail');
                });
            });
        });
    });

    describe('updateSpace - businessEmail support', () => {
        it('includes businessEmail in the update query when provided', () => {
            const mockStore = {
                read: {
                    query: sinon.stub().resolves({ rows: [] }),
                },
                write: {
                    query: sinon.stub().resolves({ rows: [{ id: 'space-1' }] }),
                },
            };
            const mockMediaStore = {
                write: {
                    query: sinon.stub().resolves({}),
                },
            };
            const store = new SpacesStore(mockStore, mockMediaStore);
            return store.updateSpace('space-1', {
                fromUserId: 'user-1',
                businessEmail: 'contact@business.com',
                notificationMsg: 'Updated Name',
            }).then(() => {
                const queryStr = mockStore.write.query.args[0][0];
                expect(queryStr).to.include('businessEmail');
                expect(queryStr).to.include('contact@business.com');
            });
        });
    });

    describe('isWithinCheckinDistance', () => {
        it('queries with ST_DWithin using the provided max distance', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.isWithinCheckinDistance('space-abc', 30.2672, -97.7431, 120);

            const query = mockStore.read.query.args[0][0];
            expect(query).to.include('ST_DWithin');
            expect(query).to.include('ST_MakePoint');
            expect(query).to.include('space-abc');
            expect(query).to.include('120');
        });

        it('passes longitude before latitude to ST_MakePoint (PostGIS convention)', () => {
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            // lat=30, lon=-97
            store.isWithinCheckinDistance('space-xyz', 30, -97, 120);

            const query = mockStore.read.query.args[0][0];
            // ST_MakePoint(lon, lat) — longitude must appear before latitude
            const makePointIdx = query.indexOf('ST_MakePoint(');
            const lonIdx = query.indexOf('-97', makePointIdx);
            const latIdx = query.indexOf('30', makePointIdx);
            expect(lonIdx).to.be.lessThan(latIdx);
        });

        it('returns true when the DB row is found (user is nearby)', async () => {
            const mockStore = {
                read: {
                    query: sinon.stub().resolves({ rows: [{ id: 'space-abc' }] }),
                },
            };
            const store = new SpacesStore(mockStore, createMockMediaStore());
            const result = await store.isWithinCheckinDistance('space-abc', 30, -97, 120);
            expect(result).to.be.true;
        });

        it('returns false when the DB returns no rows (user is too far)', async () => {
            const mockStore = {
                read: {
                    query: sinon.stub().resolves({ rows: [] }),
                },
            };
            const store = new SpacesStore(mockStore, createMockMediaStore());
            const result = await store.isWithinCheckinDistance('space-abc', 51.5, -0.12, 120);
            expect(result).to.be.false;
        });
    });

    describe('getById', () => {
        it('queries with a join request', () => {
            const mockId = '12345';
            const expected = `select "main"."spaces"."id", "main"."spaces"."fromUserId", "main"."spaces"."notificationMsg", "main"."spaceIncentives"."id" as "incentives[].id", "main"."spaceIncentives"."incentiveKey" as "incentives[].incentiveKey", "main"."spaceIncentives"."incentiveValue" as "incentives[].incentiveValue", "main"."spaceIncentives"."incentiveRewardKey" as "incentives[].incentiveRewardKey", "main"."spaceIncentives"."incentiveRewardValue" as "incentives[].incentiveRewardValue", "main"."spaceIncentives"."incentiveCurrencyId" as "incentives[].incentiveCurrencyId", "main"."spaceIncentives"."isActive" as "incentives[].isActive", "main"."spaceIncentives"."isFeatured" as "incentives[].isFeatured", "main"."spaceIncentives"."maxUseCount" as "incentives[].maxUseCount", "main"."spaceIncentives"."minUserDataProps" as "incentives[].minUserDataProps", "main"."spaceIncentives"."region" as "incentives[].region", "main"."spaceIncentives"."requiredUserDataProps" as "incentives[].requiredUserDataProps", "main"."spaceIncentives"."startsAt" as "incentives[].startsAt", "main"."spaceIncentives"."endsAt" as "incentives[].endsAt" from "main"."spaces" left join "main"."spaceIncentives" on "main"."spaces"."id" = "main"."spaceIncentives"."spaceId" where "main"."spaces"."id" = '${mockId}'`;
            const mockStore = createMockStore();
            const store = new SpacesStore(mockStore, createMockMediaStore());
            store.getById(mockId);

            expect(mockStore.read.query.args[0][0]).to.be.equal(expected);
        });
    });
});
