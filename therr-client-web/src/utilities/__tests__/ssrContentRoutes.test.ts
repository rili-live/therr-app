/**
 * @jest-environment jsdom
 */
import isSsrContentPath from '../ssrContentRoutes';

describe('isSsrContentPath', () => {
    it.each([
        '/spaces/33368ba4-62f7-4eff-a83e-571f4ae35e70',
        '/spaces/33368ba4-62f7-4eff-a83e-571f4ae35e70/lululemon-naperville-il',
        '/locations',
        '/locations/cities',
        '/locations/categories',
        '/locations/restaurants',
        '/locations/restaurants/2',
        '/locations/city/chicago-il',
        '/locations/city/chicago-il/restaurants',
        '/locations/city/chicago-il/restaurants/3',
    ])('server-renders the public page %s', (path) => {
        expect(isSsrContentPath(path)).toBe(true);
    });

    it.each([
        '/',
        '/login',
        '/spaces/manage',
        '/spaces/new',
        '/spaces/33368ba4-62f7-4eff-a83e-571f4ae35e70/edit',
        '/spacesx',
        '/explore',
        '/user/profile',
        '',
    ])('leaves %s to the client', (path) => {
        expect(isSsrContentPath(path)).toBe(false);
    });
});
