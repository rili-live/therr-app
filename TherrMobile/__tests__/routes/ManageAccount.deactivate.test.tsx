/**
 * Deactivating ends every session on the server (#3880), so this device signs out too instead of
 * staying on a screen whose next request is refused.
 */
import 'react-native';
import { it, describe, expect, afterEach } from '@jest/globals';
import { ManageAccount } from '../../main/routes/Settings/ManageAccount';
import { showToast } from '../../main/utilities/toasts';

jest.mock('@react-native-firebase/analytics', () => ({ getAnalytics: jest.fn(), logEvent: jest.fn(() => Promise.resolve()) }));
jest.mock('react-native-keyboard-controller', () => ({ KeyboardAwareScrollView: () => null }));
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => () => null);
jest.mock('../../main/components/Modals/DeleteAccountModal', () => () => null);
jest.mock('../../main/components/BaseStatusBar', () => () => null);
jest.mock('../../main/redux/actions/UsersActions', () => ({ __esModule: true, default: {} }));
jest.mock('../../main/utilities/toasts', () => ({
    DURATION: { LONG: 4000 },
    showToast: { success: jest.fn(), error: jest.fn() },
}));

const deactivate = async (updateUser: any) => {
    const logout = jest.fn(() => Promise.resolve());
    const user: any = { details: { id: 'user-1' }, settings: { locale: 'en-us' } };
    const screen = new ManageAccount({ user, logout, updateUser, navigation: {} } as any);
    await screen.requestUserUpdate(user, { settingsIsAccountSoftDeleted: true });
    return logout;
};

describe('ManageAccount deactivation', () => {
    afterEach(() => {
        jest.clearAllMocks();
    });

    it('signs out once the server has deactivated the account', async () => {
        const logout = await deactivate(jest.fn(() => Promise.resolve()));

        expect(logout).toHaveBeenCalledTimes(1);
        expect(showToast.success).toHaveBeenCalledTimes(1);
    });

    it('stays signed in and says so when the request fails', async () => {
        const logout = await deactivate(jest.fn(() => Promise.reject(new Error('offline'))));

        expect(logout).not.toHaveBeenCalled();
        expect(showToast.error).toHaveBeenCalledTimes(1);
    });
});
