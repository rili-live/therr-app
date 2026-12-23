import { Platform } from 'react-native';
import { it, describe, beforeEach, afterEach, expect } from '@jest/globals';
import ConnectedMap from '../../main/routes/Map';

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
jest.mock('../../main/utilities/requestOSPermissions', () => ({}));
jest.mock('../../main/utilities/pickImage', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../main/utilities/requestLocationServiceActivation', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('react-native-permissions', () => ({ PERMISSIONS: { IOS: {}, ANDROID: {} }, RESULTS: {} }));
jest.mock('react-native-geolocation-service', () => ({ __esModule: true, default: {} }));
jest.mock('react-native-maps', () => ({ __esModule: true, default: 'MapView' }));

/**
 * iOS users must accept the EULA before creating content (App Store Guideline 1.2), and must not see it
 * until they do. It used to open at launch, because every map press went through the create-menu toggle,
 * while the create button itself opened EditMoment without asking.
 */
const MapScreen = (ConnectedMap as any).WrappedComponent;

const createScreen = (details: any) => {
    const props: any = {
        location: { settings: { isGpsEnabled: true } },
        map: {},
        navigation: { navigate: jest.fn(), reset: jest.fn() },
        route: { params: {} },
        updateUser: jest.fn(() => Promise.resolve()),
        user: { isAuthenticated: true, details: { id: 'u1', accessLevels: ['user.verified.email'], ...details }, settings: {} },
    };
    const screen = new MapScreen(props);
    screen.setState = (next: any) => { screen.state = { ...screen.state, ...next }; };
    screen.isUserAuthenticated = () => true;
    return { props, screen };
};

describe('Map EULA gate', () => {
    const originalOS = Platform.OS;

    beforeEach(() => { (Platform as any).OS = 'ios'; });
    afterEach(() => { (Platform as any).OS = originalOS; });

    it('does not open the EULA on a map press', () => {
        const { screen } = createScreen({ hasAgreedToTerms: false });

        screen.hideCreateActions();

        expect(screen.state.isConfirmEULAModalVisible).toBe(false);
    });

    it('asks before creating, then resumes the same action once agreed', async () => {
        const { props, screen } = createScreen({ hasAgreedToTerms: false });

        screen.handleCreate('drop');
        expect(screen.state.isConfirmEULAModalVisible).toBe(true);
        expect(props.navigation.navigate).not.toHaveBeenCalled();

        screen.onConfirmModalAccept();
        await Promise.resolve();
        expect(props.updateUser).toHaveBeenCalledWith('u1', { hasAgreedToTerms: true });
        expect(props.navigation.navigate).toHaveBeenCalledWith('CreateDrop', {});
    });

    it('when saving the agreement fails, opens nothing and asks again with the same action', async () => {
        const { props, screen } = createScreen({ hasAgreedToTerms: false });
        props.updateUser = jest.fn(() => Promise.reject(new Error('Network Error')));
        screen.props = props;

        screen.handleCreate('drop');
        screen.onConfirmModalAccept();
        await new Promise((resolve) => setImmediate(resolve));

        expect(props.navigation.navigate).not.toHaveBeenCalled();
        expect(screen.state.isConfirmEULAModalVisible).toBe(true);

        // One more tap on Agree retries the same action, once the save goes through
        props.updateUser = jest.fn(() => Promise.resolve());
        screen.onConfirmModalAccept();
        await Promise.resolve();
        expect(props.navigation.navigate).toHaveBeenCalledWith('CreateDrop', {});
    });

    it('creates straight away for a user who already agreed', () => {
        const { props, screen } = createScreen({ hasAgreedToTerms: true });

        screen.handleCreate('drop');

        expect(screen.state.isConfirmEULAModalVisible).toBe(false);
        expect(props.navigation.navigate).toHaveBeenCalledWith('CreateDrop', {});
    });

    it('does not ask on Android', () => {
        (Platform as any).OS = 'android';
        const { props, screen } = createScreen({ hasAgreedToTerms: false });

        screen.handleCreate('drop');

        expect(screen.state.isConfirmEULAModalVisible).toBe(false);
        expect(props.navigation.navigate).toHaveBeenCalledWith('CreateDrop', {});
    });
});
