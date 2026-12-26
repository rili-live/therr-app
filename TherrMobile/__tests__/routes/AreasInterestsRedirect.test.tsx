import 'react-native';
import { UsersService } from 'therr-react/services';
import ConnectedAreas from '../../main/routes/Areas/index';
import { bypassInterestsRedirect, resetInterestsRedirectBypass } from '../../main/utilities/interestsRedirectGuard';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, beforeEach, afterEach, expect } from '@jest/globals';

jest.mock('react-native-actions-sheet', () => ({ SheetManager: { show: jest.fn() } }));
jest.mock('@notifee/react-native', () => ({
    __esModule: true, default: {}, AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2 },
}));
jest.mock('react-native-tab-view', () => ({ TabBar: 'TabBar', TabView: 'TabView' }));
jest.mock('../../main/routes/Areas/AreaCarousel', () => 'AreaCarousel');
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => 'MainButtonMenu');
jest.mock('../../main/components/IncompleteProfileBanner', () => 'IncompleteProfileBanner');
jest.mock('../../main/components/LottieLoader', () => 'LottieLoader');
jest.mock('../../main/components/Modals/LocationUseDisclosureModal', () => 'LocationUseDisclosureModal');
jest.mock('../../main/components/Modals/RepostModal', () => 'RepostModal');
jest.mock('../../main/utilities/postViewHelpers', () => ({}));
jest.mock('../../main/utilities/requestLocationServiceActivation', () => jest.fn());
jest.mock('../../main/utilities/requestOSPermissions', () => ({ isLocationPermissionGranted: jest.fn() }));

const Areas = (ConnectedAreas as any).WrappedComponent;

/** Runs the mount code without drawing the feed. */
const openFeed = async (userInterestsResponse: any) => {
    jest.spyOn(UsersService, 'getUserInterests').mockImplementation(() => userInterestsResponse());
    const navigation = { navigate: jest.fn(), setOptions: jest.fn() };
    const areas = new Areas({
        content: { activeEvents: [], activeMoments: [], activeSpaces: [], activeThoughts: [] },
        navigation,
        updateTour: jest.fn(),
        user: { isAuthenticated: true, details: { id: 'u1', accessLevels: ['user.default', 'user.verified.email'] }, settings: {} },
    });
    areas.handleRefresh = jest.fn();
    areas.componentDidMount();
    await new Promise((resolve) => setImmediate(resolve));
    expect(UsersService.getUserInterests).toHaveBeenCalledTimes(1);
    return navigation.navigate;
};

describe('Areas: asking for interests', () => {
    beforeEach(() => resetInterestsRedirectBypass());
    afterEach(() => { jest.restoreAllMocks(); });

    it('asks someone who has chosen none', async () => {
        expect(await openFeed(() => Promise.resolve({ data: [] }))).toHaveBeenCalledWith('ManagePreferences');
    });

    it.each([
        ['there is no connection', () => Promise.resolve({ data: {}, isOfflineFallback: true })],
        ['the server fails', () => Promise.reject({ statusCode: 500 })],
        ['they have chosen some', () => Promise.resolve({ data: [{ interestId: 'i1' }] })],
        ['they skip while it loads', () => { bypassInterestsRedirect(); return Promise.resolve({ data: [] }); }],
    ])('stays on the feed when %s', async (_, response) => {
        expect(await openFeed(response)).not.toHaveBeenCalled();
    });
});
