/**
 * @jest-environment jsdom
 */
import * as React from 'react';
import { mount } from 'enzyme';
import { MantineProvider } from '@mantine/core';
import { UserConnectionTypes } from 'therr-js-utilities/constants';
import { UserMenuComponent } from '../UserMenu';

jest.mock('lottie-react', () => ({ __esModule: true, default: () => null }));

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
        it(`sends the answer to the server on ${button}`, () => {
            const updateUserConnection = jest.fn();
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
            expect(updateNotification.mock.calls[0][0].notification.userConnection.requestStatus).toBe(requestStatus);
            wrapper.unmount();
        });
    });
});
