import { SocketClientActionTypes } from 'therr-js-utilities/constants';
import reducer from '../content';
import { ContentActionTypes } from '../../../types/redux/content';
import { MapActionTypes } from '../../../types/redux/maps';

describe('content reducer', () => {
    let initialState: any;

    beforeEach(() => {
        initialState = reducer(undefined, { type: '@@INIT' });
    });

    it('returns initial state with correct shape', () => {
        expect(Array.from(initialState.activeEvents)).toEqual([]);
        expect(Array.from(initialState.activeMoments)).toEqual([]);
        expect(Array.from(initialState.activeSpaces)).toEqual([]);
        expect(Array.from(initialState.activeThoughts)).toEqual([]);
        expect(Array.from(initialState.bookmarkedEvents)).toEqual([]);
        expect(Array.from(initialState.myDrafts)).toEqual([]);
        expect(initialState.activeAreasFilters.order).toBe('DESC');
    });

    // Events
    it('handles INSERT_ACTIVE_EVENTS', () => {
        const result = reducer(initialState, {
            type: ContentActionTypes.INSERT_ACTIVE_EVENTS,
            data: [{ id: 'e1' }, { id: 'e2' }],
        });
        expect(result.activeEvents.length).toBe(2);
    });

    it('handles INSERT_ACTIVE_EVENTS prepends to existing', () => {
        const populated = reducer(initialState, {
            type: ContentActionTypes.INSERT_ACTIVE_EVENTS,
            data: [{ id: 'e1' }],
        });
        const result = reducer(populated, {
            type: ContentActionTypes.INSERT_ACTIVE_EVENTS,
            data: [{ id: 'e2' }],
        });
        expect(result.activeEvents.length).toBe(2);
    });

    it('handles REMOVE_ACTIVE_EVENTS', () => {
        const populated = reducer(initialState, {
            type: ContentActionTypes.INSERT_ACTIVE_EVENTS,
            data: [{ id: 'e1' }, { id: 'e2' }],
        });
        const result = reducer(populated, {
            type: ContentActionTypes.REMOVE_ACTIVE_EVENTS,
            data: { eventId: 'e1' },
        });
        expect(result.activeEvents.length).toBe(1);
        expect(result.activeEvents[0].id).toBe('e2');
    });

    it('handles UPDATE_ACTIVE_EVENT_REACTION', () => {
        const populated = reducer(initialState, {
            type: ContentActionTypes.INSERT_ACTIVE_EVENTS,
            data: [{ id: 'e1' }],
        });
        const result = reducer(populated, {
            type: ContentActionTypes.UPDATE_ACTIVE_EVENT_REACTION,
            data: { eventId: 'e1', rating: 5 },
        });
        expect(result.activeEvents[0].reaction.rating).toBe(5);
    });

    it('handles SEARCH_ACTIVE_EVENTS with dedup', () => {
        const populated = reducer(initialState, {
            type: ContentActionTypes.INSERT_ACTIVE_EVENTS,
            data: [{ id: 'e1', title: 'existing' }],
        });
        const result = reducer(populated, {
            type: ContentActionTypes.SEARCH_ACTIVE_EVENTS,
            data: {
                events: [{ id: 'e2', title: 'new' }, { id: 'e1', title: 'updated' }],
                pagination: { page: 1 },
            },
        });
        // Should have both events, with e2 first (new results first)
        expect(result.activeEvents.length).toBe(2);
        expect(result.activeEventsPagination.page).toBe(1);
    });

    it('handles UPDATE_ACTIVE_EVENTS (replaces from scratch)', () => {
        const populated = reducer(initialState, {
            type: ContentActionTypes.INSERT_ACTIVE_EVENTS,
            data: [{ id: 'e1' }],
        });
        const result = reducer(populated, {
            type: ContentActionTypes.UPDATE_ACTIVE_EVENTS,
            data: {
                events: [{ id: 'e2' }],
                pagination: { page: 1 },
            },
        });
        expect(result.activeEvents.length).toBe(1);
        expect(result.activeEvents[0].id).toBe('e2');
    });

    it('handles SEARCH_BOOKMARKED_EVENTS', () => {
        const result = reducer(initialState, {
            type: ContentActionTypes.SEARCH_BOOKMARKED_EVENTS,
            data: {
                events: [{ id: 'e1' }],
                media: { m1: { url: 'test' } },
            },
        });
        expect(result.bookmarkedEvents.length).toBe(1);
        expect(result.media.m1.url).toBe('test');
    });

    // Moments
    it('handles INSERT_ACTIVE_MOMENTS', () => {
        const result = reducer(initialState, {
            type: ContentActionTypes.INSERT_ACTIVE_MOMENTS,
            data: [{ id: 'm1' }],
        });
        expect(result.activeMoments.length).toBe(1);
    });

    it('handles REMOVE_ACTIVE_MOMENTS', () => {
        const populated = reducer(initialState, {
            type: ContentActionTypes.INSERT_ACTIVE_MOMENTS,
            data: [{ id: 'm1' }, { id: 'm2' }],
        });
        const result = reducer(populated, {
            type: ContentActionTypes.REMOVE_ACTIVE_MOMENTS,
            data: { momentId: 'm1' },
        });
        expect(result.activeMoments.length).toBe(1);
    });

    it('handles UPDATE_ACTIVE_MOMENTS (replaces from scratch)', () => {
        const result = reducer(initialState, {
            type: ContentActionTypes.UPDATE_ACTIVE_MOMENTS,
            data: {
                moments: [{ id: 'm1' }],
                media: {},
                pagination: { page: 1 },
            },
        });
        expect(result.activeMoments.length).toBe(1);
    });

    // Spaces
    it('handles INSERT_ACTIVE_SPACES', () => {
        const result = reducer(initialState, {
            type: ContentActionTypes.INSERT_ACTIVE_SPACES,
            data: [{ id: 's1' }],
        });
        expect(result.activeSpaces.length).toBe(1);
    });

    it('handles UPDATE_ACTIVE_SPACES (replaces from scratch)', () => {
        const result = reducer(initialState, {
            type: ContentActionTypes.UPDATE_ACTIVE_SPACES,
            data: {
                spaces: [{ id: 's1' }],
                media: {},
                pagination: { page: 1 },
            },
        });
        expect(result.activeSpaces.length).toBe(1);
    });

    // Thoughts
    it('handles INSERT_ACTIVE_THOUGHTS', () => {
        const result = reducer(initialState, {
            type: ContentActionTypes.INSERT_ACTIVE_THOUGHTS,
            data: [{ id: 't1' }],
        });
        expect(result.activeThoughts.length).toBe(1);
    });

    it('handles UPDATE_ACTIVE_THOUGHTS (replaces from scratch)', () => {
        const result = reducer(initialState, {
            type: ContentActionTypes.UPDATE_ACTIVE_THOUGHTS,
            data: {
                thoughts: [{ id: 't1' }],
                pagination: { page: 1 },
            },
        });
        expect(result.activeThoughts.length).toBe(1);
    });

    // Drafts
    describe('SEARCH_ACTIVE_THOUGHTS', () => {
        const getThoughts = (start: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: `t${start + i}` }));
        const open = (count: number) => reducer(initialState, {
            type: ContentActionTypes.UPDATE_ACTIVE_THOUGHTS,
            data: { thoughts: getThoughts(0, count), pagination: { offset: 0, isLastPage: false } },
        });
        const loadMore = (state: any, thoughts: any[]) => reducer(state, {
            type: ContentActionTypes.SEARCH_ACTIVE_THOUGHTS,
            data: { thoughts, pagination: { offset: 21, isLastPage: false } },
        });
        const getIds = (state: any) => state.activeThoughts.map((thought) => thought.id);

        it('adds the next page below the posts already loaded', () => {
            const result = loadMore(open(2), getThoughts(2, 2));
            expect(getIds(result)).toEqual(['t0', 't1', 't2', 't3']);
            expect(result.activeThoughtsPagination).toEqual({ offset: 21, isLastPage: false });
        });

        it('refreshes a post that comes back again, without moving or repeating it', () => {
            const result = loadMore(open(2), [{ id: 't0', likeCount: 3 }, { id: 't2' }]);
            expect(getIds(result)).toEqual(['t0', 't1', 't2']);
            expect(result.activeThoughts[0].likeCount).toBe(3);
        });

        it('keeps the top of the feed at the 300-post cap and stops paging (#2986)', () => {
            const result = loadMore(open(290), getThoughts(290, 21));
            expect(getIds(result)).toEqual(getThoughts(0, 300).map(({ id }) => id));
            expect(result.activeThoughtsPagination.isLastPage).toBe(true);
        });
    });

    describe.each([
        ['moments', 'MOMENTS', 'activeMoments'],
        ['events', 'EVENTS', 'activeEvents'],
        ['spaces', 'SPACES', 'activeSpaces'],
    ])('SEARCH_ACTIVE for %s (#3608)', (dataKey, actionSuffix, stateKey) => {
        const getAreas = (start: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: `a${start + i}` }));
        const open = (count: number) => reducer(initialState, {
            type: ContentActionTypes[`UPDATE_ACTIVE_${actionSuffix}`],
            data: { [dataKey]: getAreas(0, count), media: {}, pagination: { offset: 0, isLastPage: false } },
        });
        const loadMore = (state: any, areas: any[]) => reducer(state, {
            type: ContentActionTypes[`SEARCH_ACTIVE_${actionSuffix}`],
            data: { [dataKey]: areas, media: {}, pagination: { offset: 21, isLastPage: false } },
        });
        const getIds = (state: any) => state[stateKey].map((area) => area.id);

        it('adds the next page below what is loaded, refreshing repeats in place', () => {
            const result = loadMore(open(2), [{ id: 'a0', likeCount: 3 }, { id: 'a2' }]);
            expect(getIds(result)).toEqual(['a0', 'a1', 'a2']);
            expect(result[stateKey][0].likeCount).toBe(3);
            expect(result[`${stateKey}Pagination`]).toEqual({ offset: 21, isLastPage: false });
        });

        it('keeps the top of the list at the 300-item cap and stops paging', () => {
            const result = loadMore(open(290), getAreas(290, 21));
            expect(getIds(result)).toEqual(getAreas(0, 300).map(({ id }) => id));
            expect(result[`${stateKey}Pagination`].isLastPage).toBe(true);
        });
    });

    it('handles SEARCH_MY_DRAFTS', () => {
        const result = reducer(initialState, {
            type: ContentActionTypes.SEARCH_MY_DRAFTS,
            data: {
                results: [{ id: 'd1' }],
                pagination: { page: 1 },
                media: {},
            },
        });
        expect(result.myDrafts.length).toBe(1);
    });

    it('handles MOMENT_DRAFT_CREATED by prepending', () => {
        const result = reducer(initialState, {
            type: ContentActionTypes.MOMENT_DRAFT_CREATED,
            data: { id: 'd1', isDraft: true },
        });
        expect(result.myDrafts.length).toBe(1);
    });

    it('handles MOMENT_DRAFT_DELETED', () => {
        const populated = reducer(initialState, {
            type: ContentActionTypes.SEARCH_MY_DRAFTS,
            data: {
                results: [{ id: 'd1' }, { id: 'd2' }],
                pagination: {},
                media: {},
            },
        });
        const result = reducer(populated, {
            type: ContentActionTypes.MOMENT_DRAFT_DELETED,
            data: { id: 'd1' },
        });
        expect(result.myDrafts.length).toBe(1);
        expect(result.myDrafts[0].id).toBe('d2');
    });

    // Other
    it('handles FETCH_MEDIA', () => {
        const result = reducer(initialState, {
            type: ContentActionTypes.FETCH_MEDIA,
            data: { m1: { url: 'url1' } },
        });
        expect(result.media.m1.url).toBe('url1');
    });

    it('handles SET_ACTIVE_AREAS_FILTERS', () => {
        const result = reducer(initialState, {
            type: ContentActionTypes.SET_ACTIVE_AREAS_FILTERS,
            data: { order: 'ASC', category: 'food' },
        });
        expect(result.activeAreasFilters.order).toBe('ASC');
        expect(result.activeAreasFilters.category).toBe('food');
    });

    // Logout
    it('handles LOGOUT by clearing content', () => {
        const populated = reducer(initialState, {
            type: ContentActionTypes.INSERT_ACTIVE_EVENTS,
            data: [{ id: 'e1' }],
        });
        const result = reducer(populated, {
            type: SocketClientActionTypes.LOGOUT,
        });
        expect(Array.from(result.activeMoments)).toEqual([]);
        expect(Array.from(result.activeSpaces)).toEqual([]);
        expect(Array.from(result.activeThoughts)).toEqual([]);
        expect(Array.from(result.bookmarkedMoments)).toEqual([]);
    });

    it('returns state unchanged for unknown action', () => {
        const result = reducer(initialState, { type: 'UNKNOWN_ACTION' });
        expect(result).toBe(initialState);
    });
});
