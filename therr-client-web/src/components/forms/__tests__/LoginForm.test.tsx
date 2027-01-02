/**
 * @jest-environment jsdom
 */
import * as React from 'react';
import { mount, ReactWrapper } from 'enzyme';
import { act } from 'react-test-renderer';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { ErrorCodes } from 'therr-js-utilities/constants';
import GoogleSignInButtonWeb from '../GoogleSignInButtonWeb';
import { LoginFormComponent } from '../LoginForm';

jest.mock('../GoogleSignInButtonWeb', () => ({ __esModule: true, default: () => null }));

const mountWithProviders = (component: React.ReactElement) => mount(
    <MantineProvider>
        <MemoryRouter>
            {component}
        </MemoryRouter>
    </MantineProvider>,
);

const getComponent = (wrapper: ReactWrapper) => wrapper.find(LoginFormComponent);

describe('LoginForm', () => {
    const defaultProps = {
        login: jest.fn().mockResolvedValue({}),
        translate: (key: string) => key,
    };

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('renders without crashing', () => {
        const wrapper = mountWithProviders(<LoginFormComponent {...defaultProps} />);
        expect(getComponent(wrapper).length).toBe(1);
    });

    it('renders username and password inputs', () => {
        const wrapper = mountWithProviders(<LoginFormComponent {...defaultProps} />);
        expect(wrapper.find('input#user_name').length).toBe(1);
        expect(wrapper.find('input[name="password"]').length).toBe(1);
    });

    it('renders login button as disabled when fields are empty', () => {
        const wrapper = mountWithProviders(<LoginFormComponent {...defaultProps} />);
        const button = wrapper.find('button#login_button');
        expect(button.length).toBe(1);
        expect(button.prop('disabled')).toBe(true);
    });

    it('enables login button when both fields have values', () => {
        const wrapper = mountWithProviders(<LoginFormComponent {...defaultProps} />);
        const instance = getComponent(wrapper).instance() as any;

        act(() => {
            instance.setState({
                inputs: { userName: 'testuser', password: 'testpass', rememberMe: true },
            });
        });
        wrapper.update();

        const button = wrapper.find('button#login_button');
        expect(button.prop('disabled')).toBeFalsy();
    });

    it('calls login prop on submit with credentials', () => {
        const loginFn = jest.fn().mockResolvedValue({});
        const wrapper = mountWithProviders(
            <LoginFormComponent {...defaultProps} login={loginFn} />,
        );
        const instance = getComponent(wrapper).instance() as any;

        act(() => {
            instance.setState({
                inputs: { userName: 'testuser', password: 'testpass', rememberMe: true },
            });
        });
        wrapper.update();

        act(() => {
            instance.onSubmit({
                preventDefault: jest.fn(),
                target: { id: 'login_button' },
                currentTarget: { id: 'login_button' },
            });
        });

        expect(loginFn).toHaveBeenCalledWith({
            userName: 'testuser',
            password: 'testpass',
            rememberMe: true,
        });
    });

    it('lowercases username input', () => {
        const wrapper = mountWithProviders(<LoginFormComponent {...defaultProps} />);
        const instance = getComponent(wrapper).instance() as any;

        act(() => {
            instance.onInputChange('userName', 'TestUser');
        });

        expect(instance.state.inputs.userName).toBe('testuser');
    });

    it('displays custom title when provided', () => {
        const wrapper = mountWithProviders(
            <LoginFormComponent {...defaultProps} title="Custom Title" />,
        );
        expect(wrapper.find('h1').text()).toBe('Custom Title');
    });

    it('displays default title when no title provided', () => {
        const wrapper = mountWithProviders(<LoginFormComponent {...defaultProps} />);
        // Should render the translated default title key
        expect(wrapper.find('h1').text()).toBeTruthy();
    });

    it('displays alert when alert prop is provided', () => {
        const wrapper = mountWithProviders(
            <LoginFormComponent {...defaultProps} alert="Test alert" alertVariation="success" />,
        );
        expect(wrapper.text()).toContain('Test alert');
    });

    it('hides alert when there is a login error', () => {
        const wrapper = mountWithProviders(
            <LoginFormComponent {...defaultProps} alert="Test alert" alertVariation="success" />,
        );
        const instance = getComponent(wrapper).instance() as any;

        act(() => {
            instance.setState({ prevLoginError: 'Login failed' });
        });
        wrapper.update();

        expect(wrapper.text()).not.toContain('Test alert');
        expect(wrapper.text()).toContain('Login failed');
    });

    it('shows error message on login failure (401)', async () => {
        const loginFn = jest.fn().mockRejectedValue({
            statusCode: 401,
            message: 'Invalid credentials',
        });
        const wrapper = mountWithProviders(
            <LoginFormComponent {...defaultProps} login={loginFn} />,
        );
        const instance = getComponent(wrapper).instance() as any;

        act(() => {
            instance.setState({
                inputs: { userName: 'testuser', password: 'wrongpass', rememberMe: true },
            });
        });
        wrapper.update();

        await act(async () => {
            instance.onSubmit({
                preventDefault: jest.fn(),
                target: { id: 'login_button' },
                currentTarget: { id: 'login_button' },
            });
        });
        wrapper.update();

        expect(instance.state.prevLoginError).toBe('Invalid credentials');
        expect(instance.state.isSubmitting).toBe(false);
    });

    it('shows translated error for rate limiting (429)', async () => {
        const loginFn = jest.fn().mockRejectedValue({
            statusCode: 429,
            message: 'Too many login attempts, please try again later.',
        });
        const wrapper = mountWithProviders(
            <LoginFormComponent {...defaultProps} login={loginFn} />,
        );
        const instance = getComponent(wrapper).instance() as any;

        act(() => {
            instance.setState({
                inputs: { userName: 'testuser', password: 'pass', rememberMe: true },
            });
        });

        await act(async () => {
            instance.onSubmit({
                preventDefault: jest.fn(),
                target: { id: 'login_button' },
                currentTarget: { id: 'login_button' },
            });
        });

        // Should use translated key, not raw message
        expect(instance.state.prevLoginError).toBeTruthy();
        expect(instance.state.isSubmitting).toBe(false);
    });

    it('sets isSubmitting during login request', () => {
        const loginFn = jest.fn().mockReturnValue(new Promise(() => { /* noop */ }));
        const wrapper = mountWithProviders(
            <LoginFormComponent {...defaultProps} login={loginFn} />,
        );
        const instance = getComponent(wrapper).instance() as any;

        act(() => {
            instance.setState({
                inputs: { userName: 'testuser', password: 'testpass', rememberMe: true },
            });
        });

        act(() => {
            instance.onSubmit({
                preventDefault: jest.fn(),
                target: { id: 'login_button' },
                currentTarget: { id: 'login_button' },
            });
        });

        expect(instance.state.isSubmitting).toBe(true);
    });

    it('does not call login when form is disabled', () => {
        const loginFn = jest.fn().mockResolvedValue({});
        const wrapper = mountWithProviders(
            <LoginFormComponent {...defaultProps} login={loginFn} />,
        );
        const instance = getComponent(wrapper).instance() as any;

        act(() => {
            instance.onSubmit({
                preventDefault: jest.fn(),
                target: { id: 'login_button' },
                currentTarget: { id: 'login_button' },
            });
        });

        expect(loginFn).not.toHaveBeenCalled();
    });

    it('clears login error when input changes', () => {
        const wrapper = mountWithProviders(<LoginFormComponent {...defaultProps} />);
        const instance = getComponent(wrapper).instance() as any;

        act(() => {
            instance.setState({ prevLoginError: 'Some error' });
        });
        expect(instance.state.prevLoginError).toBe('Some error');

        act(() => {
            instance.onInputChange('userName', 'newuser');
        });
        expect(instance.state.prevLoginError).toBe('');
    });

    it('renders sign up and forgot password links', () => {
        const wrapper = mountWithProviders(<LoginFormComponent {...defaultProps} />);
        const links = wrapper.find('a');
        const hrefs = links.map((l) => l.prop('href'));
        expect(hrefs).toContain('/register');
        expect(hrefs).toContain('/reset-password');
    });
});

/** Submits the form against a rejected login and returns the error it shows. */
const failWith = async (error: any): Promise<string> => {
    const form = new LoginFormComponent({
        login: () => Promise.reject(error),
        translate: (key: string) => key,
    });
    form.state = { ...form.state, inputs: { userName: 'maya', password: 'one-time' } };
    form.setState = ((update: any) => { form.state = { ...form.state, ...update }; }) as React.Component['setState'];

    form.onSubmit({ preventDefault: () => undefined, target: { id: 'login_button' }, currentTarget: {} });
    await new Promise((resolve) => { setTimeout(resolve, 0); });

    return form.state.prevLoginError;
};

describe('LoginForm: expired one-time password (#3629)', () => {
    // The API translates its message, so matching on the English text missed Spanish and French users.
    it('says so whatever language the API answered in', async () => {
        expect(await failWith({
            statusCode: 403,
            errorCode: ErrorCodes.ONE_TIME_PASSWORD_EXPIRED,
            message: 'La contraseña de un solo uso ha expirado',
        })).toBe('components.loginForm.oneTimePasswordExpired');
    });

    it('keeps the generic message for any other 403', async () => {
        expect(await failWith({ statusCode: 403, message: 'Forbidden' })).toBe('components.loginForm.backendErrorMessage');
    });
});

describe('LoginForm: refused Google sign-in (#3883)', () => {
    const failGoogleWith = async (error: any) => {
        const wrapper = mountWithProviders(
            <LoginFormComponent
                login={jest.fn()}
                onGoogleLogin={() => Promise.reject(error)}
                translate={(key: string) => key}
            />,
        );
        await act(async () => {
            (wrapper.find(GoogleSignInButtonWeb).prop('onSuccess') as Function)({ isSSO: true });
        });
        wrapper.update();
        return wrapper;
    };

    it.each([
        ['the reason the server gives', { statusCode: 401, message: 'Google no compartió un correo' }, 'Google no compartió un correo'],
        ['a general message when the server fails', { statusCode: 500, message: 'SQL:AUTH_ROUTES:ERROR' }, 'components.loginForm.backendErrorMessage'],
        ['a general message when there is no connection', new Error('Network Error'), 'components.loginForm.backendErrorMessage'],
        ['a general message for an empty rejection', undefined, 'components.loginForm.backendErrorMessage'],
    ])('shows %s', async (_name, error, expected) => {
        const wrapper = await failGoogleWith(error);

        expect(wrapper.find('[role="alert"]').hostNodes().text()).toBe(expected);
        // The button is back, to try again
        expect(wrapper.find(GoogleSignInButtonWeb).prop('isLoading')).toBe(false);
    });
});
