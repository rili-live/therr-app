import { expect } from 'chai';
import sinon from 'sinon';
import EventsStore from '../../src/store/EventsStore';
import MomentsStore from '../../src/store/MomentsStore';

const headers: any = { 'x-localecode': 'en-us' };
const baseConditions = {
    pagination: { itemsPerPage: 20, pageNumber: 1 },
    longitude: -87.63,
    latitude: 41.88,
};

// Never resolves, so only the SQL is under test
const buildConnection = (): any => ({ read: { query: sinon.stub().returns(new Promise(() => {})) } });

const searches: [string, (conditions: any, fromUserIds?: string[], includePublicResults?: boolean) => string][] = [
    ['searchMoments', (conditions, fromUserIds, includePublicResults) => {
        const connection = buildConnection();
        new MomentsStore(connection, {} as any)
            .searchMoments(headers, { ...baseConditions, ...conditions }, [] as any, fromUserIds as any, {}, includePublicResults);
        return connection.read.query.args[0][0];
    }],
    ['searchEvents', (conditions, fromUserIds, includePublicResults) => {
        const connection = buildConnection();
        new EventsStore(connection, {} as any)
            .searchEvents(headers, { ...baseConditions, ...conditions }, [] as any, fromUserIds as any, {}, includePublicResults);
        return connection.read.query.args[0][0];
    }],
];

const PUBLIC_ONLY = '"isDraft" = false and "isPublic" = true';

describe('who can see the items a search returns', () => {
    searches.forEach(([name, getSql]) => {
        describe(name, () => {
            // therr.com's events sitemap and city pages search like this, signed out
            it('returns public items only when searching by distance or with no filter', () => {
                expect(getSql({})).to.include(`${PUBLIC_ONLY} order by`);
                expect(getSql({ filterBy: '', query: '' })).to.include(`${PUBLIC_ONLY} order by`);
                expect(getSql({ filterBy: 'distance', query: 5000 })).to.include(`${PUBLIC_ONLY} order by`);
            });

            it('does not return private items to someone who filters by their author', () => {
                expect(getSql({ filterBy: 'fromUserId', query: 'user-2' }))
                    .to.include(`${PUBLIC_ONLY} and "fromUserId" = 'user-2' order by`);
            });

            it('does not let a filter on isPublic ask for private items', () => {
                expect(getSql({ filterBy: 'isPublic', query: 'false' }))
                    .to.include(`${PUBLIC_ONLY} and "isPublic" = 'false' order by`);
            });

            it('falls back to an exact match for an operator the database does not know', () => {
                expect(getSql({ filterBy: 'category', filterOperator: 'bogus', query: 'food' }))
                    .to.include(`${PUBLIC_ONLY} and "category" = 'food' order by`);
            });

            it('returns what connections posted, private or not, but not their drafts', () => {
                expect(getSql({ filterBy: 'fromUserIds', query: 'connections' }, ['user-2']))
                    .to.include('"isDraft" = false and ("fromUserId" in (\'user-2\') or ("isPublic" = true)) order by');
            });

            it('returns only my own items when I search my own, whatever the filter', () => {
                [{ filterBy: 'fromUserIds', query: 'me' }, { filterBy: 'distance' }, {}].forEach((conditions) => {
                    const sql = getSql(conditions, ['user-1'], false);

                    expect(sql).to.include('and "fromUserId" in (\'user-1\') order by');
                    expect(sql).to.not.include('isDraft');
                });
            });
        });
    });

    it('leaves drafts out of the moments and events shown on a space', () => {
        const momentsConnection = buildConnection();
        const eventsConnection = buildConnection();
        new MomentsStore(momentsConnection, {} as any).findSpaceMoments(headers, ['space-1']);
        new EventsStore(eventsConnection, {} as any).findSpaceEvents(['space-1']);

        expect(momentsConnection.read.query.args[0][0]).to.include('"isPublic" = true and "isDraft" = false');
        expect(eventsConnection.read.query.args[0][0]).to.include('"isPublic" = true and "isDraft" = false');
    });

    describe('events on a group page', () => {
        const getSql = (overrides?: any) => {
            const connection = buildConnection();
            new EventsStore(connection, {} as any).findGroupEvents(headers, ['group-1'], overrides);
            return connection.read.query.args[0][0];
        };

        it('shows public events only to someone outside the group', () => {
            expect(getSql()).to.include('"groupId" in (\'group-1\') and "isDraft" = false and ("isPublic" = true or 1 = 0) and');
        });

        it('adds private events for the groups the caller is in, and the caller\'s own', () => {
            expect(getSql({ readableGroupIds: ['group-1'], userId: 'user-1' }))
                .to.include('"isDraft" = false and ("isPublic" = true or "groupId" in (\'group-1\') or ("fromUserId" = \'user-1\')) and');
        });
    });
});
