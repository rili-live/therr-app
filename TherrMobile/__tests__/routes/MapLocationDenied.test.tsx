import { Platform } from 'react-native';
import { it, describe, beforeEach, afterEach, expect } from '@jest/globals';
import ConnectedMap from '../../main/routes/Map';

const mockRequestOSMapPermissions: any = jest.fn();
const mockShowPermissionSettingsToast = jest.fn();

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

/** Once location was refused, the recenter button did nothing at all, on every press (#3409). */
const MapScreen = (ConnectedMap as any).WrappedComponent;

const createScreen = () => {
    const screen = new MapScreen({
        location: { settings: {} },
        map: {},
        navigation: { navigate: jest.fn(), reset: jest.fn() },
        route: { params: {} },
        updateGpsStatus: jest.fn(),
        updateLocationDisclosure: jest.fn(),
        updateLocationPermissions: jest.fn(),
        user: { details: { id: 'u1' }, settings: {} },
    });
    screen.setState = (next: any) => { screen.state = { ...screen.state, ...next }; };
    return screen;
};

describe('Map with location denied', () => {
    const originalOS = Platform.OS;
    let screen: any;

    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation(() => {});
        (Platform as any).OS = 'ios';
        mockRequestOSMapPermissions.mockResolvedValue({ location: 'blocked' });
        screen = createScreen();
    });
    afterEach(() => {
        clearTimeout(screen.timeoutIdLocationReady);
        (Platform as any).OS = originalOS;
    });

    it('leads to Settings when the user presses recenter', async () => {
        await screen.handleGpsRecenterPress();

        expect(mockShowPermissionSettingsToast).toHaveBeenCalledWith(expect.any(Function), 'location');
    });

    it('stays quiet when another screen opened the map', async () => {
        await screen.handleGpsRecenterPress(true);

        expect(mockRequestOSMapPermissions).toHaveBeenCalled();
        expect(mockShowPermissionSettingsToast).not.toHaveBeenCalled();
    });

    it('stays quiet while the OS can still ask again', async () => {
        mockRequestOSMapPermissions.mockResolvedValue({ location: 'denied' });

        await screen.handleGpsRecenterPress();

        expect(mockShowPermissionSettingsToast).not.toHaveBeenCalled();
    });

    it.each(['moment', 'event', 'claim'])('leads to Settings when the user adds a %s', async (action) => {
        const recenter = jest.spyOn(screen, 'handleGpsRecenterPress');

        screen.handleCreate(action);
        await recenter.mock.results[0].value;

        expect(mockShowPermissionSettingsToast).toHaveBeenCalledWith(expect.any(Function), 'location');
        expect(screen.props.navigation.reset).not.toHaveBeenCalled();
    });

    it('does not open the editor while location is refused, even with GPS marked as enabled', () => {
        screen.props = {
            ...screen.props,
            location: { settings: { isGpsEnabled: true }, permissions: { location: 'blocked' } },
        };
        const recenter = jest.spyOn(screen, 'handleGpsRecenterPress').mockResolvedValue(undefined);

        screen.handleCreate('moment');

        expect(recenter).toHaveBeenCalled();
        expect(screen.props.navigation.reset).not.toHaveBeenCalled();
    });
});
