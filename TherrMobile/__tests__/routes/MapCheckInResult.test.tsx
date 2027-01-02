import { it, describe, beforeEach, expect } from '@jest/globals';
import ConnectedMap from '../../main/routes/Map';

const mockSuccess = jest.fn();
const mockWarn = jest.fn();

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
jest.mock('../../main/utilities/toasts', () => ({
    showToast: {
        success: (...args: any[]) => mockSuccess(...args),
        warn: (...args: any[]) => mockWarn(...args),
    },
}));
jest.mock('../../main/utilities/requestLocationServiceActivation', () => ({
    __esModule: true,
    default: jest.fn(() => Promise.resolve({ status: 'enabled' })),
}));
jest.mock('react-native-permissions', () => ({ PERMISSIONS: { IOS: {}, ANDROID: {} }, RESULTS: {} }));
jest.mock('react-native-geolocation-service', () => ({ __esModule: true, default: {} }));
jest.mock('react-native-maps', () => ({ __esModule: true, default: 'MapView' }));

/** A saved check-in without a reward used to read "Something went wrong" (#3994). */
const MapScreen = (ConnectedMap as any).WrappedComponent;

const checkIn = async (answer: Promise<any>, locale = 'en-us') => {
    const screen = new MapScreen({
        createSpaceCheckInMetrics: jest.fn(() => answer),
        location: { settings: { isGpsEnabled: true }, permissions: {} },
        map: {},
        navigation: { navigate: jest.fn(), reset: jest.fn() },
        route: { params: {} },
        user: { details: { id: 'u1' }, settings: { locale } },
    });
    screen.setState = (next: any) => { screen.state = { ...screen.state, ...next }; };
    screen.state = { ...screen.state, nearbySpaces: [{ id: 's1' }], circleCenter: { latitude: 1, longitude: 2 } };
    screen.isUserAuthenticated = () => true;

    screen.handleCreate('check-in');
    await new Promise((resolve) => { setImmediate(resolve); });
};

describe('Map check-in result', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it.each([
        ['en-us', "You're checked in"],
        ['es', 'Tu visita quedó registrada'],
        ['fr-ca', 'Votre visite est enregistrée'],
    ])('says the visit was saved when it earned no coins, in %s', async (locale, title) => {
        await checkIn(Promise.resolve({ metrics: [], therrCoinRewarded: 0, isMySpace: false }), locale);

        expect(mockSuccess).toHaveBeenCalledTimes(1);
        expect(mockSuccess).toHaveBeenCalledWith(expect.objectContaining({ text1: title }));
        expect(mockWarn).not.toHaveBeenCalled();
    });

    it('still announces the coins when there are some', async () => {
        await checkIn(Promise.resolve({ therrCoinRewarded: 2, isMySpace: false }));

        expect(mockSuccess).toHaveBeenCalledWith(expect.objectContaining({ text1: 'You Received Coins' }));
    });

    it('still says you cannot check in to your own space', async () => {
        await checkIn(Promise.resolve({ therrCoinRewarded: 0, isMySpace: true }));

        expect(mockSuccess).not.toHaveBeenCalled();
        expect(mockWarn).toHaveBeenCalledWith(expect.objectContaining({ text1: 'Cannot check in to own spaces' }));
    });

    it.each([
        ['when the answer has no reward field', () => Promise.resolve({})],
        ['when the request fails', () => Promise.reject(new Error('500'))],
    ])('still shows the error %s', async (_, answer) => {
        await checkIn(answer());

        expect(mockSuccess).not.toHaveBeenCalled();
        expect(mockWarn).toHaveBeenCalledWith(expect.objectContaining({ text1: 'Oops! Something went wrong. Try again later' }));
    });
});
