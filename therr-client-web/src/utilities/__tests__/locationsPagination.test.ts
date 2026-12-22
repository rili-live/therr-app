/**
 * @jest-environment jsdom
 */
import { Categories, Cities } from 'therr-js-utilities/constants';
import { buildLocationsPagePath, resolveCityShortcutPath, resolveLocationsPagination } from '../locationsPagination';

const categorySlug = Object.values(Categories.CategorySlugMap)[0] as string;
const citySlug = Cities.CitiesList[0].slug;

const next = (params) => {
    const { basePath, pageNumber } = resolveLocationsPagination(params);
    return buildLocationsPagePath(basePath, pageNumber + 1);
};
const prev = (params) => {
    const { basePath, pageNumber } = resolveLocationsPagination(params);
    return buildLocationsPagePath(basePath, pageNumber - 1);
};

describe('resolveLocationsPagination', () => {
    it('treats a numeric single segment as a page of /locations, not a category (#3538)', () => {
        expect(resolveLocationsPagination({ categorySlug: '18' })).toEqual({ basePath: '/locations', pageNumber: 18 });
        expect(next({ categorySlug: '18' })).toBe('/locations/19');
        expect(prev({ categorySlug: '18' })).toBe('/locations/17');
        expect(prev({ categorySlug: '2' })).toBe('/locations');
    });

    it('starts the bare directory at page 1', () => {
        expect(resolveLocationsPagination({})).toEqual({ basePath: '/locations', pageNumber: 1 });
        expect(next({})).toBe('/locations/2');
    });

    it('pages a category under its own slug', () => {
        expect(next({ categorySlug })).toBe(`/locations/${categorySlug}/2`);
        expect(next({ categorySlug, pageNumber: '3' })).toBe(`/locations/${categorySlug}/4`);
        expect(prev({ categorySlug, pageNumber: '2' })).toBe(`/locations/${categorySlug}`);
    });

    it('keeps city pages on the city', () => {
        expect(next({ citySlug })).toBe(`/locations/city/${citySlug}/2`);
        expect(resolveLocationsPagination({ citySlug, categorySlug: '4' })).toEqual({
            basePath: `/locations/city/${citySlug}`,
            pageNumber: 4,
        });
        expect(next({ citySlug, categorySlug: '4' })).toBe(`/locations/city/${citySlug}/5`);
    });

    it('keeps city + category pages on both', () => {
        expect(next({ citySlug, categorySlug })).toBe(`/locations/city/${citySlug}/${categorySlug}/2`);
        expect(prev({ citySlug, categorySlug, pageNumber: '3' })).toBe(`/locations/city/${citySlug}/${categorySlug}/2`);
    });

    it('sends the /locations/<city> shortcut on to the canonical city path', () => {
        expect(next({ categorySlug: citySlug })).toBe(`/locations/city/${citySlug}/2`);
    });

    it('falls back to page 1 for zero, negative or junk page numbers', () => {
        expect(resolveLocationsPagination({ categorySlug, pageNumber: '0' }).pageNumber).toBe(1);
        expect(resolveLocationsPagination({ categorySlug: '-3' }).pageNumber).toBe(1);
        expect(resolveLocationsPagination({ categorySlug, pageNumber: 'abc' }).pageNumber).toBe(1);
    });
});

describe('resolveCityShortcutPath', () => {
    it('sends /locations/<city> to the city page the sitemap lists (#3538)', () => {
        expect(resolveCityShortcutPath('chicago-il')).toBe('/locations/city/chicago-il');
    });

    it('leaves categories, page numbers and unknown slugs alone', () => {
        ['restaurants', '18', 'cities', 'not-a-city', 'constructor', '', undefined].forEach((slug) => {
            expect(resolveCityShortcutPath(slug)).toBeUndefined();
        });
    });
});
