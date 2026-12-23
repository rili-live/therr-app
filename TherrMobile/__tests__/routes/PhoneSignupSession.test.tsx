import 'react-native';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, afterEach, expect } from '@jest/globals';

/**
 * A phone-first sign-up lands signed in (#3012, B7). The form asks for a session with the account;
 * when one comes back the screen must not send the user to Login, where they would be texted a
 * second code. When none does, the old paths still work.
 */

jest.mock('@react-native-firebase/analytics', () => ({
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
    setUserId: jest.fn(() => Promise.resolve()),
    setUserProperties: jest.fn(() => Promise.resolve()),
}));

jest.mock('therr-react/services', () => ({
    ApiService: {},
    UsersService: { getInviteByToken: jest.fn() },
}));

jest.mock('../../main/utilities/installReferrer', () => ({
    getInstallAcquisition: jest.fn(() => Promise.resolve(null)),
}));

jest.mock('../../main/utilities/rememberedProfiles', () => ({
    getRememberedProfiles: jest.fn(() => Promise.resolve([])),
    rememberCurrentUser: jest.fn(() => Promise.resolve()),
    forgetProfile: jest.fn(() => Promise.resolve([])),
}));

jest.mock('react-native-toast-message', () => {
    const MockToast = () => null;
    MockToast.show = jest.fn();
    MockToast.hide = jest.fn();
    return { __esModule: true, default: MockToast };
});

jest.mock('@invertase/react-native-apple-authentication', () => ({
    appleAuth: { isSupported: false },
    AppleButton: { Type: { SIGN_IN: 'SIGN_IN' } },
}));

jest.mock('../../main/components/LoginButtons/GoogleSignInButton', () => () => null);
jest.mock('../../main/components/LoginButtons/AppleSignInButton', () => () => null);
jest.mock('../../main/components/Modals/AccountPickerModal', () => () => null);
jest.mock('react-native-country-picker-modal');
jest.mock('react-native-phone-input');
jest.mock('react-native-date-picker', () => 'DatePicker');

// Note: must be required after the mocks above.
const { RegisterComponent } = require('../../main/routes/Register');
const { PhoneSignupFormComponent } = require('../../main/routes/Register/PhoneSignupForm');
const { rememberCurrentUser } = require('../../main/utilities/rememberedProfiles');

const PHONE = '+13175551234';
const flush = () => new Promise((resolve) => setImmediate(resolve));

const buildScreen = () => {
    const login = jest.fn(() => Promise.resolve());
    const navigate = jest.fn();
    const screen = new RegisterComponent({
        register: jest.fn(),
        login,
        setPreLoginLocale: jest.fn(),
        navigation: { setOptions: jest.fn(), navigate },
        route: { params: {} },
        user: { settings: {} },
    });
    return { screen, login, navigate };
};

describe('phone-first sign-up — session', () => {
    afterEach(() => {
        jest.clearAllMocks();
    });

    it('asks for a session and reports whether one came back', async () => {
        const register = jest.fn((_registration: any) => Promise.resolve({ id: 'u1', isSignedIn: true }));
        const onSuccess = jest.fn();
        const form = new PhoneSignupFormComponent({
            register,
            onSuccess,
            onSwitchToEmailSignup: jest.fn(),
            onSwitchToSignIn: jest.fn(),
            toggleEULA: jest.fn(),
            userSettings: {},
        });
        form.setState = jest.fn();
        form.state = {
            ...form.state,
            step: 'details',
            phoneNumber: PHONE,
            phoneVerificationToken: 'phone-token',
            email: 'new@example.com',
            settingsBirthdate: '1990-01-01',
        };

        form.onSubmitDetails();
        await flush();

        expect(register.mock.calls[0][0]).toEqual(expect.objectContaining({
            phoneVerificationToken: 'phone-token',
            shouldStartSession: true,
            rememberMe: true,
        }));
        expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ phoneNumber: PHONE, isSignedIn: true }));
    });

    it('does not send a signed-in user to Login', () => {
        const { screen, login, navigate } = buildScreen();

        screen.onPhoneSignupSuccess({ email: 'new@example.com', phoneNumber: PHONE, isSignedIn: true });

        expect(navigate).not.toHaveBeenCalled();
        expect(login).not.toHaveBeenCalled();
        expect(rememberCurrentUser).toHaveBeenCalledWith(PHONE);
    });

    it('falls back to Login when no session came back and there is no password', () => {
        const { screen, login, navigate } = buildScreen();

        screen.onPhoneSignupSuccess({ email: 'new@example.com', phoneNumber: PHONE, isSignedIn: false });

        expect(login).not.toHaveBeenCalled();
        expect(navigate).toHaveBeenCalledWith('Login', expect.objectContaining({ prefillIdentifier: PHONE }));
    });

    it('falls back to the password when no session came back but one was chosen', () => {
        const { screen, login, navigate } = buildScreen();

        screen.onPhoneSignupSuccess({
            email: 'New@Example.com', phoneNumber: PHONE, password: 'strinG123!', isSignedIn: false,
        });

        expect(login).toHaveBeenCalledWith(expect.objectContaining({ userName: 'new@example.com', password: 'strinG123!' }));
        expect(navigate).not.toHaveBeenCalled();
    });
});
