/**
 * @jest-environment jsdom
 */

// Mock utilities that depend on global-config
import {
    ListSpacesComponent, DEFAULT_LATITUDE, DEFAULT_LONGITUDE, DEFAULT_ITEMS_PER_PAGE,
} from '../ListSpaces';

jest.mock('../../utilities/getUserContentUri', () => ({
    __esModule: true,
    default: () => 'https://example.com/image.jpg',
}));

// Mock socket-io-middleware before any imports that depend on it
jest.mock('../../socket-io-middleware', () => ({
    socketIO: {
        on: jest.fn(),
        emit: jest.fn(),
        connect: jest.fn(),
        disconnect: jest.fn(),
    },
}));

// Mock Mantine components to avoid duplicate React issue in bundled therr-react
jest.mock('therr-react/components/mantine', () => {
    const React = require('react'); // eslint-disable-line global-require
    return {
        MantineSearchBox: (props: any) => React.createElement('input', {
            id: props.id,
            name: props.name,
            value: props.value,
            onChange: (e: any) => props.onChange(props.name, e.target.value),
            placeholder: props.placeholder,
        }),
    };
});

// Mock Leaflet/SpacesMap (not available in jsdom)
jest.mock('../../components/SpacesMap', () => () => null);

describe('ListSpaces', () => {
    const mockNavigate = jest.fn();
    const mockListSpaces = jest.fn().mockResolvedValue({});
    const mockGeocodeLocation = jest.fn().mockResolvedValue({ results: [] });
    const mockUpdateUserCoordinates = jest.fn();

    const buildInstance = (overrides: Record<string, any> = {}, urlSearch = '') => {
        // The query string comes from the router location, not window, so the server and
        // the client's first render parse the same params (#3530)
        const props = {
            navigation: { navigate: mockNavigate },
            routeLocation: { search: urlSearch },
            routeParams: { categorySlug: '', citySlug: '', pageNumber: '1' },
            geocodeLocation: mockGeocodeLocation,
            listSpaces: mockListSpaces,
            updateUserCoordinates: mockUpdateUserCoordinates,
            content: {} as any,
            location: { user: {} } as any,
            map: { spaces: {} } as any,
            user: {} as any,
            locale: 'en-us',
            translate: (key: string) => key,
            ...overrides,
        };

        // Construct the class directly without rendering (avoids Mantine/Enzyme issues)
        const instance = new ListSpacesComponent(props);
        return instance;
    };

    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe('constructor / URL param parsing', () => {
        it('initializes with default state when no URL params', () => {
            const instance = buildInstance();

            expect((instance as any).state.searchQuery).toBe('');
            expect((instance as any).state.searchLat).toBeNull();
            expect((instance as any).state.searchLng).toBeNull();
            expect((instance as any).state.searchRadius).toBeNull();
            expect((instance as any).state.searchLocationName).toBe('');
            expect((instance as any).state.itemsPerPage).toBe(DEFAULT_ITEMS_PER_PAGE);
        });

        it('parses q param from URL', () => {
            const instance = buildInstance({}, '?q=Michigan');
            expect((instance as any).state.searchQuery).toBe('Michigan');
        });

        it('parses lat, lng, r params from URL', () => {
            const instance = buildInstance({}, '?q=Michigan&lat=44.3148&lng=-85.6024&r=300000');

            expect((instance as any).state.searchLat).toBeCloseTo(44.3148);
            expect((instance as any).state.searchLng).toBeCloseTo(-85.6024);
            expect((instance as any).state.searchRadius).toBe(300000);
        });

        it('handles invalid lat/lng gracefully (NaN guard)', () => {
            const instance = buildInstance({}, '?q=test&lat=abc&lng=xyz');

            expect((instance as any).state.searchLat).toBeNull();
            expect((instance as any).state.searchLng).toBeNull();
        });

        it('handles partial lat without lng', () => {
            const instance = buildInstance({}, '?lat=44.3');

            expect((instance as any).state.searchLat).toBeCloseTo(44.3);
            expect((instance as any).state.searchLng).toBeNull();
        });

        it('handles URL with only r param (no lat/lng)', () => {
            const instance = buildInstance({}, '?r=300000');

            expect((instance as any).state.searchLat).toBeNull();
            expect((instance as any).state.searchLng).toBeNull();
            expect((instance as any).state.searchRadius).toBe(300000);
        });
    });

    describe('getSearchCenter', () => {
        it('returns geocoded coordinates when available', () => {
            const instance = buildInstance();
            (instance as any).state.searchLat = 44.3;
            (instance as any).state.searchLng = -85.6;

            const center = instance.getSearchCenter();
            expect(center.lat).toBe(44.3);
            expect(center.lng).toBe(-85.6);
        });

        it('falls back to browser location when no geocoded search', () => {
            const instance = buildInstance({
                location: { user: { latitude: 42.0, longitude: -83.0 } } as any,
            });

            const center = instance.getSearchCenter();
            expect(center.lat).toBe(42.0);
            expect(center.lng).toBe(-83.0);
        });

        it('falls back to defaults when no browser location or geocoded search', () => {
            const instance = buildInstance();

            const center = instance.getSearchCenter();
            expect(center.lat).toBe(DEFAULT_LATITUDE);
            expect(center.lng).toBe(DEFAULT_LONGITUDE);
        });

        it('prioritizes geocoded coords over browser location', () => {
            const instance = buildInstance({
                location: { user: { latitude: 42.0, longitude: -83.0 } } as any,
            });
            (instance as any).state.searchLat = 44.3;
            (instance as any).state.searchLng = -85.6;

            const center = instance.getSearchCenter();
            expect(center.lat).toBe(44.3);
            expect(center.lng).toBe(-85.6);
        });
    });

    describe('getDistanceOverride', () => {
        it('returns search radius when set', () => {
            const instance = buildInstance();
            (instance as any).state.searchRadius = 300000;

            expect(instance.getDistanceOverride()).toBe(300000);
        });

        it('returns default distance override when no search radius', () => {
            const instance = buildInstance();

            expect(instance.getDistanceOverride()).toBe(40075 * (1000 / 2));
        });
    });

    describe('buildSearchParams', () => {
        it('returns empty string when no search state', () => {
            const instance = buildInstance();
            expect(instance.buildSearchParams()).toBe('');
        });

        it('includes q param for text-only search', () => {
            const instance = buildInstance();
            (instance as any).state.searchQuery = 'coffee shops';

            const params = instance.buildSearchParams();
            expect(params).toContain('q=coffee');
            expect(params).not.toContain('lat=');
            expect(params).not.toContain('lng=');
        });

        it('includes q, lat, lng, r for geocoded search', () => {
            const instance = buildInstance();
            (instance as any).state.searchQuery = 'Michigan';
            (instance as any).state.searchLat = 44.3148;
            (instance as any).state.searchLng = -85.6024;
            (instance as any).state.searchRadius = 300000;

            const params = instance.buildSearchParams();
            expect(params).toContain('q=Michigan');
            expect(params).toContain('lat=44.3148');
            expect(params).toContain('lng=-85.6024');
            expect(params).toContain('r=300000');
        });

        it('truncates lat/lng to 4 decimal places', () => {
            const instance = buildInstance();
            (instance as any).state.searchQuery = 'test';
            (instance as any).state.searchLat = 44.31481234567;
            (instance as any).state.searchLng = -85.60245678901;

            const params = instance.buildSearchParams();
            expect(params).toContain('lat=44.3148');
            expect(params).toContain('lng=-85.6025');
        });

        it('rounds radius to integer', () => {
            const instance = buildInstance();
            (instance as any).state.searchQuery = 'test';
            (instance as any).state.searchLat = 44.0;
            (instance as any).state.searchLng = -85.0;
            (instance as any).state.searchRadius = 299876.543;

            const params = instance.buildSearchParams();
            expect(params).toContain('r=299877');
        });

        it('omits lat/lng when only one is null', () => {
            const instance = buildInstance();
            (instance as any).state.searchQuery = 'test';
            (instance as any).state.searchLat = 44.0;
            (instance as any).state.searchLng = null;

            const params = instance.buildSearchParams();
            expect(params).toContain('q=test');
            expect(params).not.toContain('lat=');
        });
    });

    describe('searchPaginatedSpaces', () => {
        it('uses distance filter when geocoded coordinates are set', async () => {
            const instance = buildInstance();
            (instance as any).state.searchQuery = 'Michigan';
            (instance as any).state.searchLat = 44.3;
            (instance as any).state.searchLng = -85.6;
            (instance as any).state.searchRadius = 300000;

            await instance.searchPaginatedSpaces(1);

            expect(mockListSpaces).toHaveBeenCalledWith(
                expect.objectContaining({
                    latitude: 44.3,
                    longitude: -85.6,
                    filterBy: 'distance',
                }),
                expect.objectContaining({
                    distanceOverride: 300000,
                }),
            );
        });

        it('uses text search filter when query exists but no coordinates', async () => {
            const instance = buildInstance();
            (instance as any).state.searchQuery = 'coffee shops';
            (instance as any).state.searchLat = null;

            await instance.searchPaginatedSpaces(1);

            expect(mockListSpaces).toHaveBeenCalledWith(
                expect.objectContaining({
                    filterBy: 'notificationMsg',
                    filterOperator: 'ilike',
                    query: 'coffee shops',
                }),
                expect.any(Object),
            );
        });

        it('uses distance filter with defaults when no query and no coordinates', async () => {
            const instance = buildInstance();

            await instance.searchPaginatedSpaces(1);

            expect(mockListSpaces).toHaveBeenCalledWith(
                expect.objectContaining({
                    latitude: DEFAULT_LATITUDE,
                    longitude: DEFAULT_LONGITUDE,
                    filterBy: 'distance',
                }),
                expect.any(Object),
            );
        });

        it('passes correct page number and items per page', async () => {
            const instance = buildInstance();

            await instance.searchPaginatedSpaces(3, 25);

            expect(mockListSpaces).toHaveBeenCalledWith(
                expect.objectContaining({
                    pageNumber: 3,
                    itemsPerPage: 25,
                }),
                expect.any(Object),
            );
        });
    });

    describe('handleLocation (browser geolocation)', () => {
        it('does not re-fetch when geocoded search is active', () => {
            const instance = buildInstance();
            (instance as any).state.searchLat = 44.3;
            (instance as any).state.searchLng = -85.6;

            instance.handleLocation({ coords: { latitude: 42.0, longitude: -83.0 } });

            // Should update user coords but NOT re-fetch spaces
            expect(mockUpdateUserCoordinates).toHaveBeenCalledWith({ latitude: 42.0, longitude: -83.0 });
            expect(mockListSpaces).not.toHaveBeenCalled();
        });

        it('re-fetches spaces when no geocoded search is active', () => {
            const instance = buildInstance();
            (instance as any).state.searchLat = null;
            (instance as any).state.searchLng = null;

            instance.handleLocation({ coords: { latitude: 42.0, longitude: -83.0 } });

            expect(mockUpdateUserCoordinates).toHaveBeenCalledWith({ latitude: 42.0, longitude: -83.0 });
            expect(mockListSpaces).toHaveBeenCalled();
        });
    });

    describe('executeSearch', () => {
        it('calls geocodeLocation with trimmed query', () => {
            const geocodeFn = jest.fn().mockResolvedValue({ results: [] });
            const instance = buildInstance({ geocodeLocation: geocodeFn });

            instance.executeSearch('  Michigan  ');

            expect(geocodeFn).toHaveBeenCalledWith('Michigan');
        });

        it('calls geocodeLocation on non-empty query', () => {
            const geocodeFn = jest.fn().mockResolvedValue({
                results: [{
                    latitude: 44.3148,
                    longitude: -85.6024,
                    displayName: 'Michigan, United States',
                    boundingBox: [41.696, 48.306, -90.418, -82.122],
                    type: 'state',
                }],
            });
            const instance = buildInstance({ geocodeLocation: geocodeFn });

            instance.executeSearch('Michigan');

            expect(geocodeFn).toHaveBeenCalledWith('Michigan');
        });

        it('calls geocodeLocation for gibberish query (no results)', () => {
            const geocodeFn = jest.fn().mockResolvedValue({ results: [] });
            const instance = buildInstance({ geocodeLocation: geocodeFn });

            instance.executeSearch('asdfghjkl');

            expect(geocodeFn).toHaveBeenCalledWith('asdfghjkl');
        });

        it('does not throw when geocoding rejects', async () => {
            const geocodeFn = jest.fn().mockRejectedValue(new Error('Network error'));
            const instance = buildInstance({ geocodeLocation: geocodeFn });

            // Should not throw
            instance.executeSearch('Michigan');

            await new Promise((r) => { setTimeout(r, 50); });

            expect(geocodeFn).toHaveBeenCalledWith('Michigan');
        });

        it('does not call geocode when query is empty', () => {
            const geocodeFn = jest.fn().mockResolvedValue({ results: [] });
            const instance = buildInstance({ geocodeLocation: geocodeFn });

            instance.executeSearch('  ');

            expect(geocodeFn).not.toHaveBeenCalled();
        });

        it('does not call geocode when query is cleared', () => {
            const geocodeFn = jest.fn().mockResolvedValue({ results: [] });
            const instance = buildInstance({ geocodeLocation: geocodeFn });

            instance.executeSearch('');

            expect(geocodeFn).not.toHaveBeenCalled();
        });
    });

    describe('page changes (componentDidUpdate)', () => {
        // Every /locations route renders the same <ListSpaces />, so React keeps the instance and only
        // routeParams change. A page that is not re-fetched here keeps showing the previous page's places.
        const navigateBetween = (from: Record<string, string>, to: Record<string, string>) => {
            const instance = buildInstance({ routeParams: to });
            const searchSpy = jest.spyOn(instance, 'searchPaginatedSpaces').mockResolvedValue(undefined as any);
            instance.componentDidUpdate({ ...instance.props, routeParams: from } as any);
            return searchSpy;
        };

        it('re-fetches page 1 when going back from page 2 of a category (#3538)', () => {
            const searchSpy = navigateBetween({ categorySlug: 'shops', pageNumber: '2' }, { categorySlug: 'shops' });
            expect(searchSpy).toHaveBeenCalledTimes(1);
            expect(searchSpy).toHaveBeenCalledWith(1);
        });

        it('re-fetches page 1 when going back from page 2 of a city category', () => {
            const city = { citySlug: 'portland-or', categorySlug: 'restaurants' };
            const searchSpy = navigateBetween({ ...city, pageNumber: '2' }, city);
            expect(searchSpy).toHaveBeenCalledTimes(1);
            expect(searchSpy).toHaveBeenCalledWith(1);
        });

        it('fetches the next page of a category and of the whole directory', () => {
            expect(navigateBetween({ categorySlug: 'shops' }, { categorySlug: 'shops', pageNumber: '2' }))
                .toHaveBeenCalledWith(2);
            expect(navigateBetween({ categorySlug: '18' }, { categorySlug: '19' })).toHaveBeenCalledWith(19);
            expect(navigateBetween({ categorySlug: '2' }, {})).toHaveBeenCalledWith(1);
        });

        it('re-fetches when only the city or category changes', () => {
            expect(navigateBetween({ categorySlug: 'shops' }, { categorySlug: 'bars' })).toHaveBeenCalledWith(1);
            expect(navigateBetween(
                { citySlug: 'portland-or', categorySlug: 'bars' },
                { citySlug: 'denver-co', categorySlug: 'bars' },
            )).toHaveBeenCalledWith(1);
        });

        it('does not re-fetch when the page is unchanged', () => {
            expect(navigateBetween({ categorySlug: 'shops' }, { categorySlug: 'shops' })).not.toHaveBeenCalled();
        });
    });

    describe('requests sent by a new search (#3595)', () => {
        const michigan = {
            latitude: 44.3148,
            longitude: -85.6024,
            displayName: 'Michigan',
            boundingBox: [],
        };
        const geocoded = { results: [michigan] };
        const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });

        const moveTo = (instance: any, routeParams: Record<string, string>) => {
            const prevProps = instance.props;
            Object.assign(instance, { props: { ...prevProps, routeParams } });
            instance.componentDidUpdate(prevProps);
        };

        // An unmounted instance ignores setState, and the router is mocked. Stand in for both: apply the state,
        // then hand the component the route params of the URL the search moved to.
        const buildLiveInstance = (routeParams: Record<string, string>, geocodeResult: any = { results: [] }) => {
            const instance: any = buildInstance({
                routeParams,
                geocodeLocation: jest.fn().mockResolvedValue(geocodeResult),
            });
            instance.setState = (update: any, callback?: () => void) => {
                Object.assign(instance.state, typeof update === 'function' ? update(instance.state) : update);
                callback?.();
            };
            return instance;
        };

        const search = async (instance: any, query: string, routeParamsAfter: Record<string, string>) => {
            instance.setState({ searchQuery: query });
            instance.handleSearch();
            await flush();
            moveTo(instance, routeParamsAfter);
            await flush();
        };

        it.each([
            ['a numbered page', { categorySlug: '2' }, {}, '/locations?'],
            ['a city page', { citySlug: 'chicago-il', categorySlug: '2' }, {}, '/locations?'],
            ['a city category', { citySlug: 'chicago-il', categorySlug: 'bars' }, { categorySlug: 'bars' }, '/locations/bars?'],
            ['page 1, where the URL path stays the same', {}, {}, '/locations?'],
        ])('sends one request for a place searched from %s', async (_name, from, to, expectedUrl) => {
            const instance = buildLiveInstance(from as any, geocoded);

            await search(instance, 'Michigan', to as any);

            expect(mockNavigate).toHaveBeenCalledTimes(1);
            expect(mockNavigate.mock.calls[0][0]).toContain(expectedUrl);
            expect(mockListSpaces).toHaveBeenCalledTimes(1);
            expect(mockListSpaces).toHaveBeenCalledWith(
                expect.objectContaining({ pageNumber: 1, latitude: 44.3148, longitude: -85.6024 }),
                expect.any(Object),
            );
            expect(instance.state.isSearching).toBe(false);
        });

        it('sends one request when a search is cleared from a numbered page', async () => {
            const instance = buildLiveInstance({ categorySlug: '2' });

            instance.handleClearSearch();
            moveTo(instance, {});
            await flush();

            expect(mockListSpaces).toHaveBeenCalledTimes(1);
            expect(instance.state.isSearching).toBe(false);
        });

        it('still loads the page for Next and Back after a search', async () => {
            const instance = buildLiveInstance({ categorySlug: '2' }, geocoded);
            await search(instance, 'Michigan', {});
            mockListSpaces.mockClear();

            moveTo(instance, { categorySlug: '2' });
            moveTo(instance, {});

            expect(mockListSpaces.mock.calls.map(([query]: any) => query.pageNumber)).toEqual([2, 1]);
        });

        it('still loads page 2 of a city after a text search that stayed on page 1', async () => {
            const cityList = { citySlug: 'chicago-il', categorySlug: '1' };
            const instance = buildLiveInstance(cityList);
            await search(instance, 'pizza', cityList);
            expect(mockListSpaces).toHaveBeenCalledTimes(1);
            mockListSpaces.mockClear();

            moveTo(instance, { ...cityList, categorySlug: '2' });
            moveTo(instance, cityList);

            expect(mockListSpaces.mock.calls.map(([query]: any) => query.pageNumber)).toEqual([2, 1]);
        });
    });

    describe('landing heading and browser title', () => {
        const translate = (key: string, params?: any) => (params ? `${key}|${Object.values(params).join('|')}` : key);
        const restaurants = 'pages.spaces.categoryNames.restaurants';

        it.each([
            [{ citySlug: 'chicago-il', categorySlug: 'restaurants' }, `pages.spaces.cityCategoryHeading|${restaurants}|Chicago, IL`],
            [{ citySlug: 'chicago-il', categorySlug: '2' }, 'pages.spaces.cityHeading|Chicago, IL'],
            [{ categorySlug: 'restaurants' }, `pages.spaces.categoryHeading|${restaurants}`],
        ])('names what %j lists (#3538)', (routeParams, heading) => {
            const instance = buildInstance({ routeParams, translate });
            instance.updateDocumentTitle();

            expect(instance.getLandingHeading()).toBe(heading);
            expect(document.title).toBe(`${heading} | Therr`);
        });

        it('has no landing heading on the whole directory', () => {
            const instance = buildInstance({ routeParams: { categorySlug: '18' }, translate });
            instance.updateDocumentTitle();

            expect(instance.getLandingHeading()).toBeUndefined();
            expect(document.title).toBe('Therr | pages.spaces.pageTitle');
        });

        it('updates the title when only the city changes', () => {
            const instance = buildInstance({ routeParams: { citySlug: 'denver-co', categorySlug: 'bars' }, translate });
            instance.componentDidUpdate({
                ...instance.props, routeParams: { citySlug: 'chicago-il', categorySlug: 'bars' },
            } as any);

            expect(document.title).toContain('Denver, CO');
        });
    });

    describe('updateSearchUrl', () => {
        const searchFrom = (routeParams: Record<string, string>, state: Record<string, any>) => {
            const instance = buildInstance({ routeParams });
            Object.assign((instance as any).state, state);
            instance.updateSearchUrl();
            return mockNavigate.mock.calls[0][0];
        };
        const text = { searchQuery: 'pizza' };
        const coords = { searchLat: 42, searchLng: -83 };

        it('starts a search from a numbered page over at page 1 (#3538)', () => {
            expect(searchFrom({ categorySlug: '18' }, text)).toBe('/locations?q=pizza');
        });

        it('starts over at page 1 of a category', () => {
            expect(searchFrom({ categorySlug: 'shops', pageNumber: '3' }, text)).toBe('/locations/shops?q=pizza');
        });

        it('keeps a text search in the city, on the list rather than the city guide', () => {
            expect(searchFrom({ citySlug: 'chicago-il', categorySlug: '2' }, text)).toBe('/locations/city/chicago-il/1?q=pizza');
            mockNavigate.mockClear();
            expect(searchFrom({ citySlug: 'chicago-il', categorySlug: 'bars', pageNumber: '2' }, text))
                .toBe('/locations/city/chicago-il/bars?q=pizza');
        });

        it('leaves the city once the search has its own coordinates', () => {
            expect(searchFrom({ citySlug: 'chicago-il', categorySlug: '2' }, coords)).toBe('/locations?lat=42.0000&lng=-83.0000');
            mockNavigate.mockClear();
            expect(searchFrom({ citySlug: 'chicago-il', categorySlug: 'bars' }, coords))
                .toBe('/locations/bars?lat=42.0000&lng=-83.0000');
        });
    });
});
