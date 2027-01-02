import qs from 'qs';
import { Categories, Cities } from 'therr-js-utilities/constants';

/**
 * What a therr.com directory link asks the map to show. Without coordinates it means "near me".
 * Passed to the Map route as `params.locationSearch`.
 */
export interface ILocationSearch {
    /** e.g. 'categories.hotels/lodging'. Undefined lists every category. */
    category?: string;
    latitude?: number;
    longitude?: number;
    radiusMeters?: number;
}

// The same metro radius the web city pages search (ListSpaces.tsx getDistanceOverride)
const CITY_RADIUS_METERS = 50000;

// therr.com only: the niche hosts have no directory pages. 'es' and 'fr' are the web's locale prefixes,
// and '/fr-ca' redirects to '/fr' there.
const DIRECTORY_LINK_REGEX = /^https?:\/\/(?:www\.)?therr\.com(?:\/(?:es|fr|fr-ca))?\/(locations|guides)(\/[^?#]*)?(?:\?([^#]*))?(?:#.*)?$/i;

const lookup = <T>(map: Record<string, T>, slug?: string): T | undefined => (
    slug && Object.prototype.hasOwnProperty.call(map, slug) ? map[slug] : undefined
);

const toNumber = (value: any): number | undefined => {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) ? parsed : undefined;
};

/**
 * Reads the web's directory pages: /locations, /locations/<category>, /locations/<city>,
 * /locations/city/<city>[/<category>] and /guides/city|category/<slug>, each with an optional page
 * number. Returns undefined for any other link, including a single guide, which the app cannot show.
 */
export const parseLocationsLink = (url?: string | null): ILocationSearch | undefined => {
    const match = url?.match(DIRECTORY_LINK_REGEX);
    if (!match) {
        return undefined;
    }

    const segments = (match[2] || '').toLowerCase().split('/').filter(Boolean);
    let citySlug: string | undefined;
    let categorySlug: string | undefined;

    if (match[1].toLowerCase() === 'guides') {
        if (segments[0] === 'city') {
            citySlug = segments[1];
        } else if (segments[0] === 'category') {
            categorySlug = segments[1];
        }
        if (!lookup(Cities.CitySlugMap, citySlug) && !lookup(Categories.SlugToCategoryMap, categorySlug)) {
            return undefined;
        }
    } else if (segments[0] === 'city') {
        [, citySlug, categorySlug] = segments;
    } else {
        // The first segment is a category or, on links the web redirects, a city
        [categorySlug] = segments;
        citySlug = segments[0];
    }

    const category = lookup(Categories.SlugToCategoryMap, categorySlug);
    const city = lookup(Cities.CitySlugMap, citySlug);
    const search: ILocationSearch = category ? { category } : {};

    // A search made on the web page puts where it looked in the URL, and that wins over the city
    const query = qs.parse(match[3] || '');
    const latitude = toNumber(query.lat);
    const longitude = toNumber(query.lng);
    if (latitude !== undefined && longitude !== undefined && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) {
        const radiusMeters = toNumber(query.r);
        return {
            ...search,
            latitude,
            longitude,
            radiusMeters: radiusMeters && radiusMeters > 0 ? radiusMeters : CITY_RADIUS_METERS,
        };
    }

    return city
        ? { ...search, latitude: city.lat, longitude: city.lng, radiusMeters: CITY_RADIUS_METERS }
        : search;
};
