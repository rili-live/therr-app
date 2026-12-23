import 'react-native';
import React from 'react';
import { Provider } from 'react-redux';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, beforeEach, afterEach, expect } from '@jest/globals';

/**
 * The Invite screen's "invite phone contacts" button. `synceMobileContacts` resolves even when the
 * server lookup fails, so the screen has to check `isMatchingFailed` itself: opening PhoneContacts
 * with an empty match list would show friends already on the app as people to invite.
 */

jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: { createChannel: jest.fn() },
    AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2 },
    AndroidVisibility: { PUBLIC: 1 },
}));

jest.mock('@react-native-firebase/analytics', () => ({
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

const mockSyncMobileContacts: any = jest.fn();
jest.mock('../../main/utilities/contacts', () => ({
    synceMobileContacts: (...args: any[]) => mockSyncMobileContacts(...args),
}));

const mockShowPermissionSettingsToast = jest.fn();
jest.mock('../../main/utilities/permissionSettings', () => ({
    showPermissionSettingsToast: (...args: any[]) => mockShowPermissionSettingsToast(...args),
}));

import CreateConnection from '../../main/routes/Invite/components/CreateConnection';

const user = {
    details: { id: 'user-123', firstName: 'Ana', lastName: 'Lopez', userName: 'ana' },
    settings: { locale: 'en-us', mobileThemeName: 'light' },
};

// One state object: react-redux re-renders forever if getState returns a new one each call.
const mockState = { user, userConnections: { connections: [{ id: 'c1' }] } };
const mockStore = {
    getState: () => mockState,
    subscribe: () => () => {},
    dispatch: () => {},
};

const mounted: renderer.ReactTestRenderer[] = [];

const render = async (navigation: any) => {
    let component: renderer.ReactTestRenderer;
    await act(async () => {
        component = renderer.create(
            <Provider store={mockStore as any}>
                <CreateConnection
                    didIgnoreNameConfirm={false}
                    shouldLaunchContacts={false}
                    navigation={navigation}
                    toggleNameConfirmModal={jest.fn()}
                />
            </Provider>
        );
        await Promise.resolve();
    });
    mounted.push(component!);
    return component!;
};

const pressInviteContacts = async (component: renderer.ReactTestRenderer) => {
    const [button] = component.root.findAll(
        (node) => node.props?.title === 'Invite Phone Contacts' && typeof node.props?.onPress === 'function'
    );
    await act(async () => {
        await button.props.onPress();
    });
};

const findErrorAlert = (component: renderer.ReactTestRenderer) => component.root.findAll(
    (node) => node.props?.type === 'error' && node.props?.isVisible === true && typeof node.props?.message === 'string'
);

describe('CreateConnection: invite phone contacts', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation(() => {});
    });

    // react-native-paper's TextInput sets a timer on mount. Left mounted, it fires after Jest tears the
    // environment down, which fails the whole run even though every test passed.
    afterEach(() => {
        act(() => {
            mounted.splice(0).forEach((component) => component.unmount());
        });
    });

    it('opens PhoneContacts with the matches when the lookup worked', async () => {
        mockSyncMobileContacts.mockResolvedValueOnce({ contacts: [{}], matchedUsers: [{ id: 'friend' }] });
        const navigation = { navigate: jest.fn(), setOptions: jest.fn() };
        const component = await render(navigation);

        await pressInviteContacts(component);

        expect(navigation.navigate).toHaveBeenCalledWith('PhoneContacts', {
            allContacts: [{}],
            matchedUsers: [{ id: 'friend' }],
        });
        expect(findErrorAlert(component)).toHaveLength(0);
    });

    it('says the lookup failed instead of listing everyone as someone to invite', async () => {
        mockSyncMobileContacts.mockResolvedValueOnce({ contacts: [{}], matchedUsers: [], isMatchingFailed: true });
        const navigation = { navigate: jest.fn(), setOptions: jest.fn() };
        const component = await render(navigation);

        await pressInviteContacts(component);

        expect(navigation.navigate).not.toHaveBeenCalled();
        const [alert] = findErrorAlert(component);
        expect(alert.props.message).toBe('We could not sync your contacts. Please try again.');
    });

    it('shows the permissions message instead of rejecting when contact access is denied', async () => {
        mockSyncMobileContacts.mockRejectedValueOnce(new Error('permissions-denied'));
        const navigation = { navigate: jest.fn(), setOptions: jest.fn() };
        const component = await render(navigation);

        await pressInviteContacts(component);

        expect(navigation.navigate).not.toHaveBeenCalled();
        const [alert] = findErrorAlert(component);
        expect(alert.props.message).toContain('Contact access is off');
    });

    it('leads to Settings when the OS denied contact access', async () => {
        mockSyncMobileContacts.mockRejectedValueOnce(Object.assign(new Error('permissions-denied'), { isDeniedByOS: true }));
        const component = await render({ navigate: jest.fn(), setOptions: jest.fn() });

        await pressInviteContacts(component);

        expect(mockShowPermissionSettingsToast).toHaveBeenCalledWith(expect.any(Function), 'contacts');
        expect(findErrorAlert(component)).toHaveLength(0);
    });
});
