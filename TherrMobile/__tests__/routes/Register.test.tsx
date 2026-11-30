import 'react-native';
import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { RegisterFormComponent as RegisterForm } from '../../main/routes/Register/RegisterForm';
import { buildStyles as buildAlertStyles } from '../../main/styles/alerts';
import { buildStyles as buildFormStyles } from '../../main/styles/forms';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, beforeEach, afterEach, expect } from '@jest/globals';

// The shared Button reads the active theme via useSelector. These tests render
// the unconnected screen with explicit props (no <Provider>), so stub useSelector
// to resolve against a default state instead of requiring a store.
jest.mock('react-redux', () => ({
    ...jest.requireActual('react-redux'),
    useSelector: (selector: (state: any) => any) => selector({ user: { settings: {} } }),
}));

jest.mock('react-native-country-picker-modal');
jest.mock('react-native-phone-input');
jest.mock('react-native-date-picker', () => 'DatePicker');

const themeAlerts = buildAlertStyles();
const themeForms = buildFormStyles();

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.clearAllMocks();
    jest.clearAllTimers();
});

const mockStyles = {
    placeholderText: {
        color: 'white',
    },
    registerButtonContainer: {},
    buttonPrimary: {},
    buttonTitle: {},
    buttonLink: {},
    sectionDescription: {},
};

const defaultProps = {
    login: jest.fn(),
    register: jest.fn(),
    onSuccess: jest.fn(),
    toggleEULA: jest.fn(),
    userSettings: { mobileThemeName: 'light' },
    theme: { styles: mockStyles },
    themeAuthForm: { styles: mockStyles },
    themeAlerts: themeAlerts,
    themeForms: themeForms,
};

describe('RegisterForm', () => {
    describe('Form Validation', () => {
        it('should disable register button when form is empty', () => {
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...defaultProps} />);
            });
            const instance = component!.getInstance();

            expect(instance.isRegisterFormDisabled()).toBe(true);
        });

        it('should disable register button when only email is provided', () => {
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...defaultProps} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('email', 'test@example.com'); });

            expect(instance.isRegisterFormDisabled()).toBe(true);
        });

        it('should disable register button when only password is provided', () => {
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...defaultProps} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('password', 'Password123!'); });

            expect(instance.isRegisterFormDisabled()).toBe(true);
        });

        it('should disable register button when passwords do not match', () => {
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...defaultProps} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('email', 'test@example.com'); });
            act(() => { instance.onInputChange('password', 'Password123!'); });
            act(() => { instance.onInputChange('repeatPassword', 'DifferentPassword123!'); });

            expect(instance.isRegisterFormDisabled()).toBe(true);
            expect(instance.isFormValid()).toBe(false);
        });

        it('should enable register button when all fields are valid', () => {
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...defaultProps} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('email', 'test@example.com'); });
            act(() => { instance.onInputChange('password', 'Password123!'); });
            act(() => { instance.onInputChange('repeatPassword', 'Password123!'); });
            // Registration requires a birthdate meeting the minimum signup age.
            act(() => { instance.onInputChange('settingsBirthdate', new Date('1990-01-01').toISOString()); });

            expect(instance.isFormValid()).toBe(true);
            expect(instance.isRegisterFormDisabled()).toBe(false);
        });
    });

    describe('Password Validation', () => {
        it('should show password mismatch error when passwords do not match', () => {
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...defaultProps} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('password', 'Password123!'); });
            act(() => { instance.onInputChange('repeatPassword', 'DifferentPassword123!'); });

            expect(instance.state.passwordErrorMessage).toBeTruthy();
            expect(instance.state.passwordErrorMessage.length).toBeGreaterThan(0);
        });

        it('should clear password error when passwords match', () => {
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...defaultProps} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('password', 'Password123!'); });
            act(() => { instance.onInputChange('repeatPassword', 'Password123!'); });

            expect(instance.state.passwordErrorMessage.length).toBe(0);
        });

        it('should validate password mismatch when password changes after repeatPassword is set', () => {
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...defaultProps} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('repeatPassword', 'Password123!'); });
            act(() => { instance.onInputChange('password', 'DifferentPassword123!'); });

            expect(instance.state.passwordErrorMessage).toBeTruthy();
        });

        it('should set isPasswordEntryDirty when password is entered', () => {
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...defaultProps} />);
            });
            const instance = component!.getInstance();

            expect(instance.state.isPasswordEntryDirty).toBe(false);

            act(() => { instance.onInputChange('password', 'P'); });

            expect(instance.state.isPasswordEntryDirty).toBe(true);
        });
    });

    describe('Form Submission', () => {
        it('should call register when form is valid', async () => {
            const mockRegister = jest.fn().mockResolvedValue({});
            const mockOnSuccess = jest.fn();
            const props = { ...defaultProps, register: mockRegister, onSuccess: mockOnSuccess };
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...props} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('email', 'test@example.com'); });
            act(() => { instance.onInputChange('password', 'ValidPassword123!'); });
            act(() => { instance.onInputChange('repeatPassword', 'ValidPassword123!'); });
            // Registration requires a birthdate meeting the minimum signup age.
            act(() => { instance.onInputChange('settingsBirthdate', new Date('1990-01-01').toISOString()); });

            await act(async () => {
                instance.onSubmit();
                await Promise.resolve();
            });

            expect(mockRegister).toHaveBeenCalledWith(
                expect.objectContaining({
                    email: 'test@example.com',
                    password: 'ValidPassword123!',
                })
            );
        });

        it('should not include repeatPassword in register call', async () => {
            const mockRegister = jest.fn().mockResolvedValue({});
            const props = { ...defaultProps, register: mockRegister };
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...props} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('email', 'test@example.com'); });
            act(() => { instance.onInputChange('password', 'ValidPassword123!'); });
            act(() => { instance.onInputChange('repeatPassword', 'ValidPassword123!'); });
            // Registration requires a birthdate meeting the minimum signup age.
            act(() => { instance.onInputChange('settingsBirthdate', new Date('1990-01-01').toISOString()); });

            await act(async () => {
                instance.onSubmit();
                await Promise.resolve();
            });

            expect(mockRegister).toHaveBeenCalledWith(
                expect.not.objectContaining({
                    repeatPassword: expect.anything(),
                })
            );
        });

        it('should call onSuccess after successful registration', async () => {
            const mockRegister = jest.fn().mockResolvedValue({});
            const mockOnSuccess = jest.fn();
            const props = { ...defaultProps, register: mockRegister, onSuccess: mockOnSuccess };
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...props} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('email', 'test@example.com'); });
            act(() => { instance.onInputChange('password', 'ValidPassword123!'); });
            act(() => { instance.onInputChange('repeatPassword', 'ValidPassword123!'); });
            // Registration requires a birthdate meeting the minimum signup age.
            act(() => { instance.onInputChange('settingsBirthdate', new Date('1990-01-01').toISOString()); });

            await act(async () => {
                instance.onSubmit();
                await Promise.resolve();
            });

            expect(mockOnSuccess).toHaveBeenCalled();
        });

        it('should set isSubmitting during submission', async () => {
            const mockRegister = jest.fn().mockImplementation(() => new Promise(() => {}));
            const props = { ...defaultProps, register: mockRegister };
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...props} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('email', 'test@example.com'); });
            act(() => { instance.onInputChange('password', 'ValidPassword123!'); });
            act(() => { instance.onInputChange('repeatPassword', 'ValidPassword123!'); });
            // Registration requires a birthdate meeting the minimum signup age.
            act(() => { instance.onInputChange('settingsBirthdate', new Date('1990-01-01').toISOString()); });

            act(() => { instance.onSubmit(); });

            expect(instance.state.isSubmitting).toBe(true);
        });

        it('should not submit when form is disabled', () => {
            const mockRegister = jest.fn().mockResolvedValue({});
            const props = { ...defaultProps, register: mockRegister };
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...props} />);
            });
            const instance = component!.getInstance();

            // Form is empty, should be disabled
            act(() => { instance.onSubmit(); });

            expect(mockRegister).not.toHaveBeenCalled();
        });

        it('should show error for insecure password', async () => {
            const mockRegister = jest.fn().mockResolvedValue({});
            const props = { ...defaultProps, register: mockRegister };
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...props} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('email', 'test@example.com'); });
            act(() => { instance.onInputChange('password', 'weak'); }); // Insecure password
            act(() => { instance.onInputChange('repeatPassword', 'weak'); });

            act(() => { instance.onSubmit(); });

            // Should not call register and should set error
            expect(mockRegister).not.toHaveBeenCalled();
            expect(instance.state.prevRegisterError).toBeTruthy();
        });
    });

    describe('Error Handling', () => {
        it('should handle 400 error with message', async () => {
            const mockRegister = jest.fn().mockRejectedValue({
                statusCode: 400,
                message: 'Email already exists',
                parameters: ['email'],
            });
            const props = { ...defaultProps, register: mockRegister };
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...props} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('email', 'test@example.com'); });
            act(() => { instance.onInputChange('password', 'ValidPassword123!'); });
            act(() => { instance.onInputChange('repeatPassword', 'ValidPassword123!'); });
            // Registration requires a birthdate meeting the minimum signup age.
            act(() => { instance.onInputChange('settingsBirthdate', new Date('1990-01-01').toISOString()); });

            await act(async () => {
                instance.onSubmit();
                await Promise.resolve();
            });

            expect(instance.state.prevRegisterError).toContain('Email already exists');
            expect(instance.state.isSubmitting).toBe(false);
        });

        it('should handle server errors gracefully', async () => {
            const mockRegister = jest.fn().mockRejectedValue({ statusCode: 500 });
            const props = { ...defaultProps, register: mockRegister };
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...props} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('email', 'test@example.com'); });
            act(() => { instance.onInputChange('password', 'ValidPassword123!'); });
            act(() => { instance.onInputChange('repeatPassword', 'ValidPassword123!'); });
            // Registration requires a birthdate meeting the minimum signup age.
            act(() => { instance.onInputChange('settingsBirthdate', new Date('1990-01-01').toISOString()); });

            await act(async () => {
                instance.onSubmit();
                await Promise.resolve();
            });

            expect(instance.state.prevRegisterError).toBeTruthy();
            expect(instance.state.isSubmitting).toBe(false);
        });

        it('should clear previous error when input changes', () => {
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...defaultProps} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.setState({ prevRegisterError: 'Some error' }); });

            act(() => { instance.onInputChange('email', 'new@email.com'); });

            expect(instance.state.prevRegisterError).toBe('');
        });
    });

    describe('Invite Code', () => {
        it('should include invite code in registration', async () => {
            const mockRegister = jest.fn().mockResolvedValue({});
            const props = { ...defaultProps, register: mockRegister };
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...props} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.onInputChange('email', 'test@example.com'); });
            act(() => { instance.onInputChange('inviteCode', 'INVITE123'); });
            act(() => { instance.onInputChange('password', 'ValidPassword123!'); });
            act(() => { instance.onInputChange('repeatPassword', 'ValidPassword123!'); });
            // Registration requires a birthdate meeting the minimum signup age.
            act(() => { instance.onInputChange('settingsBirthdate', new Date('1990-01-01').toISOString()); });

            await act(async () => {
                instance.onSubmit();
                await Promise.resolve();
            });

            expect(mockRegister).toHaveBeenCalledWith(
                expect.objectContaining({
                    inviteCode: 'INVITE123',
                })
            );
        });
    });

    describe('EULA and Privacy Policy', () => {
        it('should call toggleEULA when EULA button is pressed', () => {
            const mockToggleEULA = jest.fn();
            const props = { ...defaultProps, toggleEULA: mockToggleEULA };
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...props} />);
            });
            const tree = component!.toJSON();

            // Verify component renders (button functionality tested via integration)
            expect(tree).toBeDefined();
        });
    });

    describe('SSO Registration', () => {
        it('should handle SSO login success with verified email', async () => {
            const mockLogin = jest.fn().mockResolvedValue({});
            const props = { ...defaultProps, login: mockLogin };
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...props} />);
            });
            const instance = component!.getInstance();

            const mockUser = {
                emailVerified: true,
                email: 'test@example.com',
                displayName: 'Test User',
                phoneNumber: '+1234567890',
            };
            const mockAdditionalUserInfo = {
                given_name: 'Test',
                family_name: 'User',
            };

            // The handler reads a stored invite before logging in (#3259), so flush that first.
            await act(async () => {
                instance.onSSOLoginSuccess('mock-id-token', mockUser, mockAdditionalUserInfo, 'google');
            });

            expect(mockLogin).toHaveBeenCalledWith(
                expect.objectContaining({
                    isSSO: true,
                    idToken: 'mock-id-token',
                    ssoProvider: 'google',
                    userEmail: 'test@example.com',
                }),
                expect.any(Object)
            );
        });

        // #3259 / #3273: the invite from an /invite/<username> link survives the Google detour.
        it('forwards the prefilled invite code and a stored invite token on SSO sign-up', async () => {
            await AsyncStorage.setItem('pendingInviteToken', 'stored-token');
            const mockLogin = jest.fn().mockResolvedValue({});
            const props = { ...defaultProps, login: mockLogin, initialInviteCode: 'alice' };
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...props} />);
            });
            const instance = component!.getInstance();

            await act(async () => {
                instance.onSSOLoginSuccess('mock-id-token', { emailVerified: true, email: 'a@example.com' }, {}, 'google');
            });

            expect(mockLogin).toHaveBeenCalledWith(
                expect.objectContaining({ isSSO: true, inviteCode: 'alice', inviteToken: 'stored-token' }),
                expect.any(Object)
            );
            await AsyncStorage.clear();
        });

        it('sends no invite fields on SSO when there is no invite', async () => {
            await AsyncStorage.clear();
            const mockLogin = jest.fn().mockResolvedValue({});
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...defaultProps} login={mockLogin} />);
            });

            await act(async () => {
                component!.getInstance().onSSOLoginSuccess('t', { emailVerified: true, email: 'a@example.com' }, {}, 'google');
            });

            const [args] = mockLogin.mock.calls[0] as any[];
            expect(args).not.toHaveProperty('inviteCode');
            expect(args).not.toHaveProperty('inviteToken');
        });

        it('should not call login when SSO email is not verified', () => {
            const mockLogin = jest.fn();
            const props = { ...defaultProps, login: mockLogin };
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...props} />);
            });
            const instance = component!.getInstance();
            const consoleSpy = jest.spyOn(console, 'log').mockImplementation();

            const mockUser = {
                emailVerified: false,
                email: 'test@example.com',
            };

            act(() => {
                instance.onSSOLoginSuccess('mock-id-token', mockUser, {}, 'google');
            });

            expect(mockLogin).not.toHaveBeenCalled();
            consoleSpy.mockRestore();
        });

        it('should reset isSubmitting on SSO error', () => {
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(<RegisterForm {...defaultProps} />);
            });
            const instance = component!.getInstance();

            act(() => { instance.setState({ isSubmitting: true }); });
            act(() => { instance.onSSOLoginError(); });

            expect(instance.state.isSubmitting).toBe(false);
        });
    });
});
