/**
 * @jest-environment jsdom
 */
import * as React from 'react';
import { mount, ReactWrapper } from 'enzyme';
import { act } from 'react-test-renderer';
import { MantineProvider } from '@mantine/core';
import { ChangePasswordComponent } from '../ChangePassword';

// The real module opens a socket at import; the component under test receives `changePassword`
// as a prop, so the action itself is never reached here.
jest.mock('../../redux/actions/UsersActions', () => ({
    __esModule: true,
    default: { changePassword: jest.fn() },
}));

const mountWithProviders = (component: React.ReactElement) => mount(
    <MantineProvider>
        {component}
    </MantineProvider>,
);

const getInstance = (wrapper: ReactWrapper) => wrapper.find(ChangePasswordComponent).instance() as any;

describe('ChangePassword', () => {
    const defaultProps = {
        user: {
            details: {
                email: 'test@test.com',
                userName: 'testuser',
            },
        } as any,
        translate: (key: string) => key,
        changePassword: jest.fn(() => Promise.resolve()),
    };

    beforeEach(() => {
        jest.clearAllMocks();
    });

    // Through the redux action, which adopts the new session tokens the change answers with.
    // Calling UsersService directly dropped them, and the change signs this device out too.
    it('submits through the changePassword action', async () => {
        const changePassword = jest.fn(() => Promise.resolve());
        const wrapper = mountWithProviders(<ChangePasswordComponent {...defaultProps} changePassword={changePassword} />);
        const instance = getInstance(wrapper);

        act(() => {
            instance.setState({
                inputs: {
                    oldPassword: 'oldpass',
                    newPassword: 'Newpass-123',
                    newPasswordRepeat: 'Newpass-123',
                },
            });
        });
        await act(async () => {
            instance.onSubmit({ preventDefault: () => {} });
        });

        expect(changePassword).toHaveBeenCalledWith({
            oldPassword: 'oldpass',
            newPassword: 'Newpass-123',
            email: 'test@test.com',
            userName: 'testuser',
        });
        expect(instance.state.isSuccess).toBe(true);
    });

    it('does not submit a password the server would refuse, even with Enter', async () => {
        const changePassword = jest.fn(() => Promise.resolve());
        const wrapper = mountWithProviders(<ChangePasswordComponent {...defaultProps} changePassword={changePassword} />);
        const instance = getInstance(wrapper);

        act(() => {
            instance.setState({ inputs: { oldPassword: 'oldpass', newPassword: 'weak', newPasswordRepeat: 'weak' } });
        });
        await act(async () => {
            instance.onSubmit({ preventDefault: () => {} });
        });
        wrapper.update();

        expect(changePassword).not.toHaveBeenCalled();
        expect(wrapper.find('button#email').prop('disabled')).toBe(true);
    });

    it.each([
        ['the reason the server gave', { statusCode: 400, message: 'La contraseña es incorrecta' }, 'La contraseña es incorrecta'],
        ['general copy when the server broke', { statusCode: 500, message: 'SQL:USER_ROUTES:ERROR' }, 'pages.changePassword.failedMessage'],
    ])('shows %s', async (_name, error, expected) => {
        const changePassword = jest.fn(() => Promise.reject(error));
        const wrapper = mountWithProviders(<ChangePasswordComponent {...defaultProps} changePassword={changePassword} />);
        const instance = getInstance(wrapper);

        act(() => {
            instance.setState({ inputs: { oldPassword: 'oldpass', newPassword: 'Newpass-123', newPasswordRepeat: 'Newpass-123' } });
        });
        await act(async () => {
            instance.onSubmit({ preventDefault: () => {} });
        });
        wrapper.update();

        expect(wrapper.text()).toContain(expected);
        expect(wrapper.text()).not.toContain('SQL:');
    });

    it('renders without crashing', () => {
        const wrapper = mountWithProviders(<ChangePasswordComponent {...defaultProps} />);
        expect(wrapper.find(ChangePasswordComponent).length).toBe(1);
    });

    it('renders three password inputs', () => {
        const wrapper = mountWithProviders(<ChangePasswordComponent {...defaultProps} />);
        expect(wrapper.find('input[name="oldPassword"]').length).toBe(1);
        expect(wrapper.find('input[name="newPassword"]').length).toBe(1);
        expect(wrapper.find('input[name="newPasswordRepeat"]').length).toBe(1);
    });

    it('renders submit button as disabled when fields are empty', () => {
        const wrapper = mountWithProviders(<ChangePasswordComponent {...defaultProps} />);
        const button = wrapper.find('button#email');
        expect(button.length).toBe(1);
        expect(button.prop('disabled')).toBe(true);
    });

    it('enables submit button when all fields filled and passwords match', () => {
        const wrapper = mountWithProviders(<ChangePasswordComponent {...defaultProps} />);
        const instance = getInstance(wrapper);

        act(() => {
            instance.setState({
                inputs: {
                    oldPassword: 'oldpass',
                    newPassword: 'Newpass-123',
                    newPasswordRepeat: 'Newpass-123',
                },
            });
        });
        wrapper.update();

        const button = wrapper.find('button#email');
        expect(button.prop('disabled')).toBeFalsy();
    });

    it('keeps submit disabled when new passwords do not match', () => {
        const wrapper = mountWithProviders(<ChangePasswordComponent {...defaultProps} />);
        const instance = getInstance(wrapper);

        act(() => {
            instance.setState({
                inputs: {
                    oldPassword: 'oldpass',
                    newPassword: 'Newpass-123',
                    newPasswordRepeat: 'differentpass',
                },
            });
        });
        wrapper.update();

        const button = wrapper.find('button#email');
        expect(button.prop('disabled')).toBe(true);
    });

    it('displays success message on successful change', () => {
        const wrapper = mountWithProviders(<ChangePasswordComponent {...defaultProps} />);
        const instance = getInstance(wrapper);

        act(() => {
            instance.setState({ isSuccess: true, errorReason: '' });
        });
        wrapper.update();

        expect(wrapper.text()).toContain('pages.changePassword.successMessage');
    });

    it('displays error for incorrect password', () => {
        const wrapper = mountWithProviders(<ChangePasswordComponent {...defaultProps} />);
        const instance = getInstance(wrapper);

        act(() => {
            instance.setState({ errorReason: 'IncorrectPassword' });
        });
        wrapper.update();

        expect(wrapper.text()).toContain('pages.changePassword.failedMessageIncorrectPassword');
    });

    it('displays error for user not found', () => {
        const wrapper = mountWithProviders(<ChangePasswordComponent {...defaultProps} />);
        const instance = getInstance(wrapper);

        act(() => {
            instance.setState({ errorReason: 'UserNotFound' });
        });
        wrapper.update();

        expect(wrapper.text()).toContain('pages.changePassword.failedMessageUserNotFound');
    });

    it('clears error when input changes', () => {
        const wrapper = mountWithProviders(<ChangePasswordComponent {...defaultProps} />);
        const instance = getInstance(wrapper);

        act(() => {
            instance.setState({ errorReason: 'SomeError' });
        });
        expect(instance.state.errorReason).toBe('SomeError');

        act(() => {
            instance.onInputChange('oldPassword', 'test');
        });
        expect(instance.state.errorReason).toBe('');
    });

    it('sets document title on mount', () => {
        mountWithProviders(<ChangePasswordComponent {...defaultProps} />);
        expect(document.title).toContain('Therr');
    });
});
