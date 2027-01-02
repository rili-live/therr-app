import { describe, it, expect } from '@jest/globals';
import { Categories, Cities } from 'therr-js-utilities/constants';
import { parseLocationsLink } from '../../main/utilities/locationsLink';

const HOTELS = 'categories.hotels/lodging';
const CITY_RADIUS = 50000;
const chicago = { latitude: 41.8781, longitude: -87.6298, radiusMeters: CITY_RADIUS };

describe('parseLocationsLink', () => {
    it.each([
        ['https://www.therr.com/locations/hotels', { category: HOTELS }],
        ['https://therr.com/locations/hotels/', { category: HOTELS }],
        ['https://www.therr.com/locations/hotels/3?utm_source=x#top', { category: HOTELS }],
        ['https://www.therr.com/es/locations/hotels', { category: HOTELS }],
        ['https://www.therr.com/fr/locations/hotels', { category: HOTELS }],
        ['https://www.therr.com/locations/city/chicago-il', chicago],
        ['https://www.therr.com/locations/city/chicago-il/2', chicago],
        ['https://www.therr.com/locations/chicago-il', chicago],
        ['https://www.therr.com/locations/city/chicago-il/hotels', { category: HOTELS, ...chicago }],
        ['https://www.therr.com/guides/category/bars', { category: 'categories.bar/drinks' }],
        ['https://www.therr.com/guides/city/chicago-il', chicago],
        ['https://www.therr.com/locations', {}],
        ['https://www.therr.com/locations/18', {}],
        ['https://www.therr.com/locations/categories', {}],
        ['https://www.therr.com/locations/constructor', {}],
        ['https://www.therr.com/locations/hotels?q=Oslo&lat=59.9&lng=10.7&r=900',
            { category: HOTELS, latitude: 59.9, longitude: 10.7, radiusMeters: 900 }],
        ['https://www.therr.com/locations/hotels?lat=999&lng=10', { category: HOTELS }],
    ])('reads %s', (url, expected) => {
        expect(parseLocationsLink(url)).toEqual(expected);
    });

    it('reads every category and city page the website has', () => {
        Object.entries(Categories.SlugToCategoryMap).forEach(([slug, category]) => {
            expect(parseLocationsLink(`https://www.therr.com/locations/${slug}`)).toEqual({ category });
        });
        Cities.CitiesList.forEach(({ slug, lat, lng }) => {
            expect(parseLocationsLink(`https://www.therr.com/locations/city/${slug}`))
                .toEqual({ latitude: lat, longitude: lng, radiusMeters: CITY_RADIUS });
        });
    });

    it.each([
        undefined,
        null,
        '',
        'https://www.therr.com/',
        'https://www.therr.com/locationsfoo',
        'https://www.therr.com/guides',
        'https://www.therr.com/guides/editors-picks-bars-chicago',
        'https://www.therr.com/users/0b6e1b0e-1111-4222-8333-444455556666/locations',
        'https://habits.therr.com/locations/hotels',
        'https://example.com/https://therr.com/locations/hotels',
    ])('ignores %s', (url) => {
        expect(parseLocationsLink(url)).toBeUndefined();
    });
});
