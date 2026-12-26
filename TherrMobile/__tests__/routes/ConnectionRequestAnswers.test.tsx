import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';

/**
 * Answering a friend request. The screens used to show it as answered before the server replied, so a
 * refused answer looked saved (#3721).
 */

const mockToastError = jest.fn();
const mockToastSuccess = jest.fn();

jest.mock('therr-react/redux/actions', () => ({
    ContentActions: {}, NotificationActions: {}, UserConnectionsActions: {},
}));
jest.mock('therr-react/services', () => ({ UsersService: {} }));
jest.mock('../../main/redux/actions/UsersActions', () => ({ __esModule: true, default: {} }));
// The screens' own classes, without the store.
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
jest.mock('../../main/routes/Notifications/Notification', () => 'Notification');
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

import NotificationsScreen from '../../main/routes/Notifications';
import ViewUserScreen from '../../main/routes/ViewUser';
import en from '../../main/locales/en-us/dictionary.json';

const user: any = {
    details: { id: 'me', userName: 'me' },
    settings: { locale: 'en-us', mobileThemeName: 'light' },
    userInView: { id: 'sam' },
};
const notification = {
    id: 'notification-1',
    isUnread: true,
    userConnection: { requestingUserId: 'sam', acceptingUserId: 'me', requestStatus: 'pending' },
};

const build = (Screen: any, props: any) => {
    const screen = new Screen({
        navigation: { navigate: jest.fn(), setOptions: jest.fn() },
        route: { params: { userInView: { id: 'sam' } } },
        notifications: { messages: [notification] },
        user,
        ...props,
    });
    screen.setState = jest.fn();
    return screen;
};

describe('answering a friend request', () => {
    beforeEach(() => {
        mockToastError.mockReset();
        mockToastSuccess.mockReset();
    });

    it('marks the notification as answered once the server has accepted it', async () => {
        const updateUserConnection = jest.fn<any>().mockResolvedValue({});
        const updateNotification = jest.fn<any>();
        const screen = build(NotificationsScreen, { updateNotification, updateUserConnection });

        const answer = screen.handleConnectionRequestAction({}, notification, true);
        expect(updateNotification).not.toHaveBeenCalled();
        await answer;

        expect((updateNotification.mock.calls[0][0] as any).notification.userConnection.requestStatus).toBe('complete');
    });

    it.each([
        [{ statusCode: 403 }, en.alertMessages.connectionRequestRefused],
        [new Error('Network Error'), en.alertMessages.connectionRequestNotSaved],
    ])('leaves the notification alone and says why when the answer fails (%p)', async (error, text2) => {
        const updateUserConnection = jest.fn<any>().mockRejectedValue(error);
        const updateNotification = jest.fn<any>();
        const screen = build(NotificationsScreen, { updateNotification, updateUserConnection });

        await Promise.all([
            screen.handleConnectionRequestAction({}, notification, true),
            screen.handleConnectionRequestAction({}, notification, true),
        ]);

        // The second tap came while the first answer was on its way
        expect(updateUserConnection).toHaveBeenCalledTimes(1);
        expect(updateNotification).not.toHaveBeenCalled();
        expect(mockToastError).toHaveBeenCalledWith({ text1: en.alertTitles.backendErrorMessage, text2 });
    });

    it('does not show a profile as connected when the server refuses', async () => {
        const updateUserConnection = jest.fn<any>().mockRejectedValue({ statusCode: 403 });
        const updateUserInView = jest.fn();
        const screen = build(ViewUserScreen, { updateUserConnection, updateUserInView });

        await screen.onAcceptConnectionRequest({ id: 'sam' });

        expect(updateUserInView).not.toHaveBeenCalled();
        expect(mockToastSuccess).not.toHaveBeenCalled();
        expect(mockToastError).toHaveBeenCalledTimes(1);
    });
});
