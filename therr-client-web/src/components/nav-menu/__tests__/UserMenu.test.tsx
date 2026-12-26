/**
 * @jest-environment jsdom
 */
import * as React from 'react';
import { mount } from 'enzyme';
import { act } from 'react-dom/test-utils';
import { MantineProvider } from '@mantine/core';
import { UserConnectionTypes } from 'therr-js-utilities/constants';
import { UserMenuComponent } from '../UserMenu';

jest.mock('lottie-react', () => ({ __esModule: true, default: () => null }));

const flush = () => act(async () => {
    await new Promise((resolve) => { setTimeout(resolve, 0); });
});

describe('UserMenu connection requests', () => {
    const notification = {
        id: 'notification-1',
        type: 'CONNECTION_REQUEST_RECEIVED',
        message: 'Sam sent you a connection request',
        isUnread: true,
        userConnection: {
            requestingUserId: 'sam',
            acceptingUserId: 'me',
            requestStatus: UserConnectionTypes.PENDING,
        },
    };

    [
        { button: 'accept', requestStatus: UserConnectionTypes.COMPLETE },
        { button: 'deny', requestStatus: UserConnectionTypes.DENIED },
    ].forEach(({ button, requestStatus }) => {
        it(`sends the answer to the server on ${button}`, async () => {
            const updateUserConnection = jest.fn().mockResolvedValue({});
            const updateNotification = jest.fn();
            const user = { details: { id: 'me', userName: 'me' } };
            const Menu = UserMenuComponent as any;
            const wrapper = mount(
                <MantineProvider>
                    <Menu
                        handleLogout={jest.fn()}
                        handleWidthResize={jest.fn()}
                        toggleNavMenu={jest.fn()}
                        navigation={{ navigate: jest.fn() }}
                        translate={(key: string) => key}
                        notifications={{ messages: [notification] }}
                        updateNotification={updateNotification}
                        updateUserConnection={updateUserConnection}
                        user={user}
                    />
                </MantineProvider>,
            );

            wrapper.find(`button#${button}_connection_request_button`).simulate('click');

            expect(updateUserConnection).toHaveBeenCalledTimes(1);
            expect(updateUserConnection).toHaveBeenCalledWith({
                connection: { otherUserId: 'sam', requestStatus },
                user: user.details,
            });
            // Nothing is shown as answered until the server has accepted it
            expect(updateNotification).not.toHaveBeenCalled();
            await flush();
            expect(updateNotification.mock.calls[0][0].notification.userConnection.requestStatus).toBe(requestStatus);
            wrapper.unmount();
        });
    });

    [
        { name: 'users-service answers 403', error: { statusCode: 403 }, text: 'components.userMenu.connectionRequestRefused' },
        { name: 'the request never arrives', error: new Error('Network Error'), text: 'components.userMenu.connectionRequestNotSaved' },
    ].forEach(({ name, error, text }) => {
        it(`keeps the buttons and says why when ${name}`, async () => {
            const updateUserConnection = jest.fn().mockRejectedValue(error);
            const updateNotification = jest.fn();
            const user = { details: { id: 'me', userName: 'me' } };
            const Menu = UserMenuComponent as any;
            const wrapper = mount(
                <MantineProvider>
                    <Menu
                        handleLogout={jest.fn()}
                        handleWidthResize={jest.fn()}
                        toggleNavMenu={jest.fn()}
                        navigation={{ navigate: jest.fn() }}
                        translate={(key: string) => key}
                        notifications={{ messages: [notification] }}
                        updateNotification={updateNotification}
                        updateUserConnection={updateUserConnection}
                        user={user}
                    />
                </MantineProvider>,
            );

            wrapper.find('button#accept_connection_request_button').simulate('click');
            wrapper.find('button#accept_connection_request_button').simulate('click');
            await flush();
            wrapper.update();

            // The second click came while the first answer was on its way
            expect(updateUserConnection).toHaveBeenCalledTimes(1);
            expect(updateNotification).not.toHaveBeenCalled();
            expect(wrapper.find('button#accept_connection_request_button').exists()).toBe(true);
            expect(wrapper.find('[role="alert"]').text()).toBe(text);
            wrapper.unmount();
        });
    });
});
