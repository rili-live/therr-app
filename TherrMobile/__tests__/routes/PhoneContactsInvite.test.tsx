import 'react-native';
import React from 'react';
import { Linking } from 'react-native';
import { Provider } from 'react-redux';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, beforeEach, afterEach, expect } from '@jest/globals';

/**
 * Inviting a phone contact (#3633). The server refuses it with a 403 until the user has verified a
 * phone number, and the rejection that reaches this screen is the response body (`{ statusCode }`),
 * because main/interceptors.ts unwraps the axios error.
 */

jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: { createChannel: jest.fn() },
    AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2 },
    AndroidVisibility: { PUBLIC: 1 },
}));

const mockInvite: any = jest.fn();
jest.mock('therr-react/services', () => ({
    UserConnectionsService: { invite: (...args: any[]) => mockInvite(...args) },
}));

jest.mock('therr-react/redux/actions', () => ({
    UserConnectionsActions: { create: jest.fn() },
}));

jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => () => null);

jest.mock('react-native-toast-message', () => {
    const MockToast: any = () => null;
    MockToast.show = jest.fn();
    MockToast.hide = jest.fn();
    return { __esModule: true, default: MockToast };
});

import Toast from 'react-native-toast-message';
import PhoneContacts from '../../main/routes/Invite/PhoneContacts';
import PhoneContactItem from '../../main/routes/Invite/components/PhoneContactItem';

const user = {
    details: { id: 'user-123', firstName: 'Ana', lastName: 'Lopez', userName: 'ana', email: 'ana@example.com' },
    settings: { locale: 'en-us', mobileThemeName: 'light' },
};
const mockState = { user, userConnections: { connections: [] } };
const mockStore = {
    getState: () => mockState,
    subscribe: () => () => {},
    dispatch: () => {},
};

const contact = {
    recordID: 'c1',
    givenName: 'Ben',
    familyName: 'Ito',
    phoneNumbers: [{ label: 'mobile', number: '+15555550100' }],
    emailAddresses: [],
};

const navigation = { navigate: jest.fn(), setOptions: jest.fn() };
let component: renderer.ReactTestRenderer;

const row = () => component.root.findByType(PhoneContactItem).props;
const toasts = () => (Toast.show as any).mock.calls.map(([options]: any[]) => options);
const pressInvite = () => act(async () => { row().onActionPress(); });

describe('PhoneContacts invite', () => {
    beforeEach(async () => {
        jest.clearAllMocks();
        jest.useFakeTimers();
        jest.spyOn(Linking, 'openURL').mockResolvedValue(true as any);
        await act(async () => {
            component = renderer.create(
                <Provider store={mockStore as any}>
                    <PhoneContacts
                        navigation={navigation}
                        route={{ params: { allContacts: [contact], matchedUsers: [] } }}
                    />
                </Provider>
            );
        });
    });

    afterEach(() => {
        act(() => { component.unmount(); });
        jest.clearAllTimers();
    });

    it('asks an unverified user to verify their phone, and opens the phone step on tap', async () => {
        mockInvite.mockRejectedValue({ statusCode: 403, message: 'Invalid Access Levels' });

        await pressInvite();

        expect(toasts()).toHaveLength(1);
        expect(toasts()[0].text1).toBe('Verify Your Phone');
        toasts()[0].onPress();
        expect(navigation.navigate).toHaveBeenCalledWith('CreateProfile', { stage: 'phone' });
    });

    it('leaves the contact invitable when the server refused the invite', async () => {
        mockInvite.mockRejectedValue({ statusCode: 429, message: 'Too many invite requests' });

        await pressInvite();

        expect(toasts()[0].text1).toBe('Invite Not Sent');
        expect(row().contactDetails.isInvited).toBe(false);
        expect(row().isActionDisabled).toBe(false);
        // The prefilled text message opens either way
        expect(Linking.openURL).toHaveBeenCalledTimes(1);
    });

    it('marks the contact invited only once the server accepts, and sends one request meanwhile', async () => {
        let accept: any;
        mockInvite.mockReturnValue(new Promise((resolve) => { accept = resolve; }));

        await pressInvite();
        await pressInvite();

        expect(mockInvite).toHaveBeenCalledTimes(1);
        expect(row().contactDetails.isInvited).toBe(false);
        expect(row().isActionDisabled).toBe(true);

        await act(async () => { accept({}); });

        expect(row().contactDetails.isInvited).toBe(true);
        expect(toasts()[0].text1).toBe('Invite Success');
    });
});
