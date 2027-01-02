import { it, describe, beforeEach, afterEach, expect } from '@jest/globals';
import ConnectedMap from '../../main/routes/Map';

const mockRequestOSMapPermissions: any = jest.fn();
const mockShowPermissionSettingsToast = jest.fn();
const mockGetLastMapLocation: any = jest.fn();

jest.mock('../../main/routes/Map/TherrMapView', () => 'TherrMapView');
jest.mock('../../main/routes/Map/MapActionButtons', () => 'MapActionButtons');
jest.mock('../../main/components/BottomSheet/MapBottomSheetContent', () => 'MapBottomSheetContent');
jest.mock('../../main/components/BottomSheet/BottomSheetPlus', () => ({ __esModule: true, default: 'BottomSheetPlus', defaultSnapPoints: ['10%'] }));
jest.mock('../../main/components/Modals/TouringModal', () => 'TouringModal');
jest.mock('../../main/routes/Map/MapTourRenderer', () => 'MapTourRenderer');
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => 'MainButtonMenu');
jest.mock('../../main/redux/actions/UsersActions', () => ({ __esModule: true, default: {} }));
jest.mock('../../main/utilities/pushNotifications', () => ({ sendForegroundNotification: jest.fn() }));
jest.mock('@notifee/react-native', () => ({ __esModule: true, default: {}, AndroidImportance: {} }));
jest.mock('../../main/utilities/pickImage', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../main/utilities/permissionSettings', () => ({
    showPermissionSettingsToast: (...args: any[]) => mockShowPermissionSettingsToast(...args),
}));
jest.mock('../../main/utilities/requestOSPermissions', () => ({
    requestOSMapPermissions: (...args: any[]) => mockRequestOSMapPermissions(...args),
    isLocationPermissionGranted: () => false,
    isLocationPermissionBlocked: (perms: any) => perms?.location === 'blocked',
}));
jest.mock('../../main/utilities/requestLocationServiceActivation', () => ({
    __esModule: true,
    default: jest.fn(() => Promise.resolve({ status: 'enabled' })),
}));
jest.mock('react-native-permissions', () => ({ PERMISSIONS: { IOS: {}, ANDROID: {} }, RESULTS: {} }));
jest.mock('react-native-geolocation-service', () => ({ __esModule: true, default: {} }));
jest.mock('react-native-maps', () => ({ __esModule: true, default: 'MapView' }));

jest.mock('../../main/utilities/lastMapLocation', () => ({
    getLastMapLocation: () => mockGetLastMapLocation(),
    setLastMapLocation: jest.fn(),
}));

/** therr.com/locations/hotels opened the app on whatever the map last showed, with no hotel search. */
const MapScreen = (ConnectedMap as any).WrappedComponent;
const HOTELS = 'categories.hotels/lodging';
const chicago = { latitude: 41.8781, longitude: -87.6298, radiusMeters: 50000 };

const createScreen = (props: any = {}) => {
    const search = () => jest.fn(() => Promise.resolve({ results: [] }));
    const screen = new MapScreen({
        location: { settings: {} },
        map: {},
        navigation: { navigate: jest.fn(), setParams: jest.fn() },
        route: { params: {} },
        searchEvents: search(),
        searchMoments: search(),
        searchSpaces: search(),
        setSearchDropdownVisibility: jest.fn(),
        updateGpsStatus: jest.fn(),
        updateLocationDisclosure: jest.fn(),
        updateLocationPermissions: jest.fn(),
        user: { details: {}, settings: {} },
        ...props,
    });
    screen.setState = (next: any, callback?: () => void) => {
        screen.state = { ...screen.state, ...next };
        callback?.();
    };
    screen.props.setMapFilters = jest.fn((filters: any) => {
        const prevProps = screen.props;
        screen.props = { ...prevProps, map: { ...prevProps.map, ...filters } };
        screen.componentDidUpdate(prevProps);
    });
    screen.mapRef = { animateToRegion: jest.fn(), props: { onPress: jest.fn() } };
    screen.state.isMapReady = true;
    return screen;
};

const checked = (filters: any[]) => filters.filter((f) => f.isChecked).map((f) => f.name);

describe('Map opened from a directory link', () => {
    let screen: any;

    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation(() => {});
        mockRequestOSMapPermissions.mockResolvedValue({ location: 'denied' });
        mockGetLastMapLocation.mockResolvedValue(undefined);
    });
    afterEach(() => {
        screen.clearTimeouts();
    });

    it('searches the category around the city and shows only its places', async () => {
        screen = createScreen();
        await screen.runLocationSearch({ category: HOTELS, ...chicago });

        expect(screen.props.searchSpaces).toHaveBeenCalledTimes(1);
        expect(screen.props.searchSpaces).toHaveBeenCalledWith(
            expect.objectContaining({ latitude: chicago.latitude, longitude: chicago.longitude }),
            expect.objectContaining({ category: HOTELS, distanceOverride: 50000 }),
            expect.anything(),
        );
        expect(checked(screen.props.map.filtersCategory)).toEqual([HOTELS]);
        expect(checked(screen.props.map.filtersVisibility)).toEqual(['public', 'private', 'spaces']);
        expect(screen.mapRef.animateToRegion).toHaveBeenCalledWith(expect.objectContaining({ latitude: chicago.latitude }), expect.anything());
        expect(screen.mapRef.props.onPress).toHaveBeenCalledTimes(1);
        expect(mockRequestOSMapPermissions).not.toHaveBeenCalled();
    });

    it('searches near the user when the link names no city', async () => {
        screen = createScreen({ location: { settings: {}, user: { latitude: 30, longitude: -97 } } });
        await screen.runLocationSearch({ category: HOTELS });

        expect(screen.props.searchSpaces.mock.calls[0][0]).toMatchObject({ latitude: 30, longitude: -97 });
        expect(screen.props.searchSpaces.mock.calls[0][1]).toMatchObject({ category: HOTELS });
    });

    it('starts from the last known place, then searches again where GPS finds the user', async () => {
        screen = createScreen({ user: { details: { lastKnownLatitude: 10, lastKnownLongitude: 20 }, settings: {} } });
        screen.handleGpsRecenterPress = jest.fn(async () => {
            screen.props = { ...screen.props, location: { settings: {}, user: { latitude: 30, longitude: -97 } } };
        });
        await screen.runLocationSearch({ category: HOTELS });

        expect(screen.props.searchSpaces.mock.calls.map(([query]: any) => query.latitude)).toEqual([10, 30]);
    });

    it('still shows results when location is refused and nothing is known', async () => {
        screen = createScreen();
        await screen.runLocationSearch({ category: HOTELS });

        expect(screen.props.searchSpaces).toHaveBeenCalledTimes(1);
        expect(screen.mapRef.props.onPress).toHaveBeenCalledTimes(1);
    });

    it('runs when the link is tapped with the map already open, and only once per tap', () => {
        screen = createScreen();
        screen.runLocationSearch = jest.fn();
        const prevProps = screen.props;
        const locationSearch = { category: HOTELS };
        screen.props = { ...prevProps, route: { params: { locationSearch } } };
        screen.componentDidUpdate(prevProps);
        screen.componentDidUpdate(screen.props);

        expect(screen.runLocationSearch).toHaveBeenCalledTimes(1);
        expect(screen.runLocationSearch).toHaveBeenCalledWith(locationSearch);
    });

    it('moves to the city once the map is laid out, if the link opened the app', async () => {
        screen = createScreen();
        screen.state.isMapReady = false;
        await screen.runLocationSearch({ category: HOTELS, ...chicago });
        expect(screen.mapRef.animateToRegion).not.toHaveBeenCalled();

        screen.onMapLayout();
        expect(screen.mapRef.animateToRegion).toHaveBeenCalledWith(expect.objectContaining({ latitude: chicago.latitude }), expect.anything());
    });

    it('searches every category again once the filter is cleared', async () => {
        screen = createScreen();
        await screen.runLocationSearch({ category: HOTELS, ...chicago });
        screen.state.region = { latitude: 41, longitude: -87, latitudeDelta: 0.1, longitudeDelta: 0.1 };
        screen.props.searchSpaces.mockClear();

        screen.handleQuickFilterSelect('0');

        expect(screen.props.searchSpaces).toHaveBeenCalledTimes(1);
        expect(screen.props.searchSpaces.mock.calls[0][1].category).toBeUndefined();
    });

    it('lets posts and events show for a category that is not for places', async () => {
        screen = createScreen();
        await screen.runLocationSearch({ category: 'categories.nightLife', ...chicago });

        expect(checked(screen.props.map.filtersVisibility)).toEqual(expect.arrayContaining(['moments', 'events', 'spaces']));
    });
});
