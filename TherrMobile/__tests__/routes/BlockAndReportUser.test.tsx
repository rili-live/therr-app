import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';

/**
 * Blocking and reporting someone from their profile. Both used to say it was done before the server
 * replied, so a block that failed looked saved.
 */

const mockToastError = jest.fn();
const mockToastSuccess = jest.fn();
const mockReport = jest.fn<any>();
let mockHasAreas = true;
let mockIsFocused = true;

jest.mock('therr-react/redux/actions', () => ({
    ContentActions: {}, NotificationActions: {}, UserConnectionsActions: {},
}));
jest.mock('therr-react/services', () => ({ UsersService: { report: (...args: any[]) => mockReport(...args) } }));
jest.mock('../../main/utilities/getConfig', () => () => ({
    featureFlags: { ENABLE_AREAS: mockHasAreas },
}));
jest.mock('../../main/redux/actions/UsersActions', () => ({ __esModule: true, default: {} }));
// The screen's own class, without the store.
jest.mock('react-redux', () => ({ connect: () => (component: any) => component }));
jest.mock('@notifee/react-native', () => ({
    __esModule: true, default: {}, AndroidImportance: { DEFAULT: 3, HIGH: 4, LOW: 2 }, AndroidChannel: {},
}));
// Only this branch's profile shows habits. Their components load native modules (camera, analytics).
jest.mock('../../main/components/Habits', () => ({}));
jest.mock('react-native-vector-icons/FontAwesome5', () => 'FontAwesome5Icon');
jest.mock('../../main/components/BaseStatusBar', () => 'BaseStatusBar');
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => 'MainButtonMenu');
jest.mock('../../main/components/LottieLoader', () => 'LottieLoader');
jest.mock('../../main/components/Modals/ConfirmModal', () => 'ConfirmModal');
jest.mock('../../main/components/ListEmpty', () => 'ListEmpty');
jest.mock('../../main/routes/ViewUser/UserDisplayHeader', () => 'UserDisplayHeader');
jest.mock('../../main/routes/Areas/AreaCarousel', () => 'AreaCarousel');
jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true, default: { requestIfAppropriate: jest.fn() },
}));
jest.mock('../../main/utilities/toasts', () => ({
    showToast: {
        error: (...args: any[]) => mockToastError(...args),
        success: (...args: any[]) => mockToastSuccess(...args),
    },
}));

import ViewUserScreen from '../../main/routes/ViewUser';
import en from '../../main/locales/en-us/dictionary.json';

const build = (activeConfirmModal: string, blockUser: any) => {
    const screen: any = new (ViewUserScreen as any)({
        navigation: { goBack: jest.fn(), isFocused: () => mockIsFocused, navigate: jest.fn(), setOptions: jest.fn() },
        route: { params: { userInView: { id: 'sam' } } },
        user: {
            details: { id: 'me', userName: 'me', blockedUsers: [] },
            settings: { locale: 'en-us', mobileThemeName: 'light' },
            userInView: { id: 'sam' },
        },
        blockUser,
    });
    screen.state = { ...screen.state, activeConfirmModal };
    screen.setState = jest.fn();
    return screen;
};

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe.each([
    ['block-user', en.alertTitles.userBlocked, true],
    ['report-user', en.alertTitles.userReportSent, false],
])('confirming %s', (action, successTitle, leavesProfile) => {
    let request: any;
    let screen: any;

    beforeEach(() => {
        mockToastError.mockReset();
        mockToastSuccess.mockReset();
        request = {};
        request.promise = new Promise((resolve, reject) => {
            Object.assign(request, { resolve, reject });
        });
        const send = jest.fn(() => request.promise);
        mockReport.mockImplementation(send);
        screen = build(action, send);
        screen.onAcceptConfirmModal();
    });

    it('says it is done only once the server has answered', async () => {
        await flush();
        expect(mockToastSuccess).not.toHaveBeenCalled();
        expect(screen.props.navigation.navigate).not.toHaveBeenCalled();

        request.resolve({});
        await flush();

        expect(mockToastSuccess).toHaveBeenCalledWith({ text1: successTitle });
        expect(screen.props.navigation.navigate).toHaveBeenCalledTimes(leavesProfile ? 1 : 0);
        expect(screen.setState).toHaveBeenLastCalledWith({ isConfirmProcessing: false, activeConfirmModal: '' });
    });

    it('stays on the profile and says so when it fails', async () => {
        request.reject({ statusCode: 500 });
        await flush();

        expect(mockToastSuccess).not.toHaveBeenCalled();
        expect(screen.props.navigation.navigate).not.toHaveBeenCalled();
        expect(mockToastError).toHaveBeenCalledWith({
            text1: en.alertTitles.backendErrorMessage,
            text2: en.alertMessages.backendErrorMessage,
        });
        expect(screen.setState).toHaveBeenLastCalledWith({ isConfirmProcessing: false, activeConfirmModal: '' });
    });
});

describe('leaving the profile after a block', () => {
    it.each([
        [true, true, 1, 0],
        [false, true, 0, 1], // Friends with Habits, which has no Areas screen
        [false, false, 0, 0], // another screen was opened before the answer came
    ])('with the Areas screen: %p, still on the profile: %p', async (hasAreas, isFocused, navigations, returns) => {
        mockHasAreas = hasAreas;
        mockIsFocused = isFocused;
        const screen = build('block-user', jest.fn<any>().mockResolvedValue({}));

        screen.onAcceptConfirmModal();
        await flush();

        expect(screen.props.navigation.navigate).toHaveBeenCalledTimes(navigations);
        expect(screen.props.navigation.goBack).toHaveBeenCalledTimes(returns);
    });
});
