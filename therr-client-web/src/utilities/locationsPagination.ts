import { Categories, Cities } from 'therr-js-utilities/constants';

/**
 * Pagination for the /locations directory pages, shared by the SSR view (server-client.tsx,
 * rel="next"/"prev") and the client "Next"/"Previous" buttons (routes/ListSpaces.tsx) so the
 * two cannot disagree.
 *
 * The routes reuse one param for two jobs. `:categorySlug` is a category (/locations/shops),
 * a page number (/locations/18, /locations/city/denver-co/2) or, on the bare /locations route,
 * a city slug (/locations/chicago-il). Treating a page number as a category is what sent
 * "Next" on /locations/18 to /locations/18/2.
 */
export interface ILocationsRouteParams {
    categorySlug?: string;
    citySlug?: string;
    pageNumber?: string;
}

export interface ILocationsPagination {
    /** Path of page 1, without locale prefix or query string. */
    basePath: string;
    /** The page this URL shows, 1-based. */
    pageNumber: number;
}

const toPage = (value?: string): number => {
    const parsed = parseInt(value || '', 10);
    return Number.isNaN(parsed) || parsed < 1 ? 1 : parsed;
};

export const resolveLocationsPagination = (params: ILocationsRouteParams = {}): ILocationsPagination => {
    const categorySlug = params.categorySlug || '';
    const citySlug = params.citySlug || '';
    const isCategory = !!(categorySlug && Categories.SlugToCategoryMap[categorySlug]);

    if (citySlug) {
        if (isCategory) {
            return { basePath: `/locations/city/${citySlug}/${categorySlug}`, pageNumber: toPage(params.pageNumber) };
        }
        // /locations/city/<city>/<page>
        return { basePath: `/locations/city/${citySlug}`, pageNumber: toPage(categorySlug) };
    }

    if (isCategory) {
        return { basePath: `/locations/${categorySlug}`, pageNumber: toPage(params.pageNumber) };
    }

    if (categorySlug && Cities.CitySlugMap[categorySlug]) {
        // /locations/chicago-il lists that city; its later pages live under the canonical city path.
        return { basePath: `/locations/city/${categorySlug}`, pageNumber: 1 };
    }

    // /locations or /locations/<page>
    return { basePath: '/locations', pageNumber: toPage(categorySlug || params.pageNumber) };
};

/**
 * The path /locations/<slug> should redirect to, or undefined when it should be served. A city there is
 * the same place as /locations/city/<city>, the page the sitemap lists, so serving both splits it in two.
 */
export const resolveCityShortcutPath = (slug = ''): string | undefined => {
    const isCity = Object.prototype.hasOwnProperty.call(Cities.CitySlugMap, slug);

    return isCity && !Categories.SlugToCategoryMap[slug] ? `/locations/city/${slug}` : undefined;
};

/** Path of `pageNumber` under `basePath`; page 1 is the base path itself. */
export const buildLocationsPagePath = (basePath: string, pageNumber: number): string => (
    pageNumber > 1 ? `${basePath}/${pageNumber}` : basePath
);
