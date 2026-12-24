import { describe, expect, it, jest } from '@jest/globals';
import { loadMoreAreas } from '../../main/utilities/postViewHelpers';

describe('loadMoreAreas (#3608)', () => {
    it('asks for the next page by offset, without a createdAt cursor', () => {
        const pagination = { offset: 21, itemsPerPage: 21, isLastPage: false };
        const areas = [{ id: 'a', createdAt: '2026-07-01T00:00:00.000Z' }];
        const searches = {
            searchActiveEvents: jest.fn(),
            searchActiveMoments: jest.fn(),
            searchActiveSpaces: jest.fn(),
        };

        loadMoreAreas({
            content: {
                activeEvents: areas,
                activeMoments: areas,
                activeSpaces: areas,
                activeEventsPagination: pagination,
                activeMomentsPagination: pagination,
                activeSpacesPagination: pagination,
                activeAreasFilters: { order: 'DESC' },
            },
            user: { details: { blockedUsers: [] } },
            ...searches,
        });

        Object.values(searches).forEach((search) => {
            expect(search).toHaveBeenCalledTimes(1);
            expect(search).toHaveBeenCalledWith(expect.objectContaining({ offset: 42 }));
            expect(search).toHaveBeenCalledWith(expect.not.objectContaining({ lastContentCreatedAt: expect.anything() }));
        });
    });
});
