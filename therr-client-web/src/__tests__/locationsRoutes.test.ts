/**
 * @jest-environment jsdom
 */
import express from 'express';
import { Categories, Cities } from 'therr-js-utilities/constants';
import routeConfig from '../routeConfig';
import { buildLocationsPagePath, resolveLocationsPagination } from '../utilities/locationsPagination';

// server-client.tsx registers routeConfig in order and Express takes the first match, so the params the
// /locations renderer sees depend on the order of the table, not only on the helper that reads them.
// '/locations/:pageNumber' used to sit above '/locations/:categorySlug': /locations/shops arrived as
// pageNumber 'shops' and every category page was served as the generic directory (#3538).
const router = express.Router();
let matched: { view: string; params: Record<string, string> };
routeConfig.forEach(({ route, view }) => {
    router.get(route, (req, res, next) => {
        matched = { view, params: req.params };
        next('router');
    });
});

// The router is called directly, without a server: only the matching matters here.
const matchUrl = (url: string) => new Promise<typeof matched>((resolve) => {
    router({ method: 'GET', url } as any, {} as any, () => resolve(matched));
});

const resolveUrl = async (url: string) => {
    const { view, params } = await matchUrl(url);
    const { basePath, pageNumber } = resolveLocationsPagination(params);

    return {
        view,
        categoryKey: Categories.SlugToCategoryMap[params.categorySlug],
        pageNumber,
        next: buildLocationsPagePath(basePath, pageNumber + 1),
    };
};

const citySlug = Cities.CitiesList[0].slug;

describe('/locations URLs through the server route table', () => {
    it.each(Object.entries(Categories.CategorySlugMap))('serves %s as a category page', async (key, slug) => {
        expect(await resolveUrl(`/locations/${slug}`)).toEqual({
            view: 'locations', categoryKey: key, pageNumber: 1, next: `/locations/${slug}/2`,
        });
    });

    it('serves a number as a page of the whole directory', async () => {
        expect(await resolveUrl('/locations/18')).toEqual({
            view: 'locations', categoryKey: undefined, pageNumber: 18, next: '/locations/19',
        });
    });

    it('keeps city pages on the city', async () => {
        expect(await resolveUrl(`/locations/city/${citySlug}/2`)).toMatchObject({
            view: 'locations', pageNumber: 2, next: `/locations/city/${citySlug}/3`,
        });
        expect(await resolveUrl(`/locations/city/${citySlug}/restaurants/2`)).toMatchObject({
            view: 'locations', pageNumber: 2, next: `/locations/city/${citySlug}/restaurants/3`,
        });
    });

    it('still reaches the city and category hubs', async () => {
        expect((await matchUrl('/locations/cities')).view).toBe('hub-cities');
        expect((await matchUrl('/locations/categories')).view).toBe('hub-categories');
    });
});
