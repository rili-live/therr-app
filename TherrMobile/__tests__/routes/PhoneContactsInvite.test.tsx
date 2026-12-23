import 'react-native';
import React from 'react';
import { Alert, Linking } from 'react-native';
import { Provider } from 'react-redux';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, beforeEach, afterEach, expect } from '@jest/globals';

/**
 * Inviting from the phone's contact list (#3633). The server refuses the invite for an account with
 * no verified phone. The screen used to look for that refusal on `error.response`, which callers never
 * receive: `interceptors.ts` rejects with the response body. So it said "try again", which failed too,
 * and it had already marked the contact as invited.
 *
 * Every rejection below therefore has the shape the interceptor really produces.
 */

const mockInvite: any = jest.fn();
jest.mock('therr-react/services', () => ({
    UserConnectionsService: {
        invite: (...args: any[]) => mockInvite(...args),
    },
}));

const mockShowToast = { success: jest.fn(), error: jest.fn(), warn: jest.fn(), info: jest.fn() };
jest.mock('../../main/utilities/toasts', () => ({
    get showToast() { return mockShowToast; },
}));

jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => () => null);
jest.mock('../../main/components/BaseStatusBar', () => () => null);

import PhoneContacts from '../../main/routes/Invite/PhoneContacts';
import PhoneContactItem from '../../main/routes/Invite/components/PhoneContactItem';

const user = {
    details: { id: 'user-123', firstName: 'Ana', lastName: 'Lopez', userName: 'ana', email: 'ana@example.com' },
    settings: { locale: 'en-us', mobileThemeName: 'light' },
};
// One state object: react-redux re-renders forever if getState returns a new one each call.
const mockState = { user, userConnections: { connections: [] } };
const mockStore = { getState: () => mockState, subscribe: () => () => {}, dispatch: () => {} };

const withPhone = { recordID: 'c1', givenName: 'Ben', phoneNumbers: [{ label: 'mobile', number: '+13125550100' }], emailAddresses: [] };
const mounted: renderer.ReactTestRenderer[] = [];

const render = async (navigation: any, allContacts: any[] = [withPhone]) => {
    let component: renderer.ReactTestRenderer;
    await act(async () => {
        component = renderer.create(
            <Provider store={mockStore as any}>
                <PhoneContacts navigation={navigation} route={{ params: { allContacts, matchedUsers: [] } }} />
            </Provider>
        );
    });
    mounted.push(component!);
    return component!;
};

const getRow = (component: renderer.ReactTestRenderer) => component.root.findAllByType(PhoneContactItem)[0];
const pressInvite = async (component: renderer.ReactTestRenderer) => {
    await act(async () => {
        getRow(component).props.onActionPress();
    });
};
const lastDialog = () => {
    const [title, message, buttons] = (Alert.alert as jest.Mock).mock.calls[0] as any[];
    return { title, message, buttons, labels: buttons.map((button: any) => button.text) };
};
const pressDialogButton = async (label: string) => {
    await act(async () => {
        lastDialog().buttons.find((button: any) => button.text === label).onPress();
    });
};

describe('PhoneContacts: sending an invite', () => {
    let navigation: any;

    beforeEach(() => {
        jest.clearAllMocks();
        mockInvite.mockReset();
        jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        jest.spyOn(Linking, 'openURL').mockResolvedValue(true as any);
        navigation = { navigate: jest.fn(), setOptions: jest.fn() };
    });

    afterEach(() => {
        act(() => {
            mounted.splice(0).forEach((component) => component.unmount());
        });
    });

    it('asks an unverified person to verify their phone, and opens the phone step', async () => {
        mockInvite.mockRejectedValueOnce({ statusCode: 403, message: 'Invalid Access Levels' });
        const component = await render(navigation);

        await pressInvite(component);

        expect(lastDialog().title).toBe('Verify Your Phone');
        expect(Linking.openURL).not.toHaveBeenCalled();

        await pressDialogButton('Verify phone');
        expect(navigation.navigate).toHaveBeenCalledWith('CreateProfile', { stage: 'phone' });
    });

    it('lets an unverified person send the invite link themselves', async () => {
        mockInvite.mockRejectedValueOnce({ statusCode: 403, message: 'Invalid Access Levels' });
        const component = await render(navigation);

        await pressInvite(component);
        await pressDialogButton('Send it myself');

        expect((Linking.openURL as jest.Mock).mock.calls[0][0]).toContain('sms:+13125550100');
    });

    it.each([
        [403, 'Verify Your Phone'],
        [429, 'Too Many Invites'],
        [500, 'Invite Not Sent'],
    ])('does not show the contact as invited after a %s', async (statusCode, title) => {
        mockInvite.mockRejectedValueOnce({ statusCode, message: 'refused' });
        const component = await render(navigation);

        await pressInvite(component);

        expect(lastDialog().title).toBe(title);
        expect(getRow(component).props.actionLabel).toBe('Invite');
        expect(getRow(component).props.isActionDisabled).toBe(false);
    });

    it('marks the contact as invited and opens the composer once the server accepts', async () => {
        let accept: (value?: any) => void = () => {};
        mockInvite.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
        const component = await render(navigation);

        await pressInvite(component);
        expect(getRow(component).props.actionLabel).toBe('Invite');
        expect(Linking.openURL).not.toHaveBeenCalled();

        await act(async () => { accept({ data: {} }); });

        expect(getRow(component).props.actionLabel).toBe('Invited');
        expect(Linking.openURL).toHaveBeenCalledTimes(1);
        expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('sends once when the button is tapped again before the server answers', async () => {
        mockInvite.mockReturnValue(new Promise(() => {}));
        const component = await render(navigation);

        await pressInvite(component);
        await pressInvite(component);

        expect(mockInvite).toHaveBeenCalledTimes(1);
    });
});
