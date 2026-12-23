import 'react-native';
import React from 'react';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, beforeEach, afterEach, expect } from '@jest/globals';

/**
 * Verification texts go only to some countries. A number we don't text used to be told "The app is
 * not yet available in this region", which is false: e-mail and Google sign-up work everywhere. Each
 * screen must say what is wrong with the *number* and what the person can still do.
 */

const mockStartPhoneRegistration = jest.fn();
const mockVerifyPhone = jest.fn();
jest.mock('therr-react/services', () => ({
    ApiService: {
        startPhoneRegistration: (...args: any[]) => mockStartPhoneRegistration(...args),
        verifyPhone: (...args: any[]) => mockVerifyPhone(...args),
    },
}));

jest.mock('react-redux', () => ({
    ...jest.requireActual('react-redux'),
    useSelector: (selector: (state: any) => any) => selector({ user: { settings: {} } }),
}));

jest.mock('react-native-toast-message', () => {
    const MockToast = () => null;
    MockToast.show = jest.fn();
    MockToast.hide = jest.fn();
    return { __esModule: true, default: MockToast };
});

jest.mock('@react-native-firebase/analytics', () => ({
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

jest.mock('react-native-country-picker-modal');
jest.mock('react-native-phone-input');
jest.mock('react-native-date-picker', () => 'DatePicker');

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';
import Toast from 'react-native-toast-message';
import { ErrorCodes } from 'therr-js-utilities/constants';
import CreateProfilePhoneVerify from '../../main/components/0_First_Time_UI/onboarding-stages/CreateProfilePhoneVerify';
import { PhoneSignupFormComponent as PhoneSignupForm } from '../../main/routes/Register/PhoneSignupForm';
import translator from '../../main/utilities/translator';

// What the response interceptor rejects with: the response body, not an axios error.
const regionRefusal = {
    statusCode: 405,
    errorCode: ErrorCodes.INVALID_REGION,
    message: 'Region not enabled for phone number',
};

const styles = new Proxy({}, { get: () => ({}) });
const mockTheme: any = { styles, colors: {}, colorVariations: {} };

const lastToast = () => (Toast.show as jest.Mock).mock.calls.at(-1)?.[0] as any;

beforeEach(() => {
    jest.useFakeTimers();
    mockStartPhoneRegistration.mockRejectedValue(regionRefusal);
    mockVerifyPhone.mockRejectedValue(regionRefusal);
});

afterEach(() => {
    jest.clearAllMocks();
    jest.clearAllTimers();
});

describe.each([
    ['en-us', /sign up with e-mail/, /still use the app and share your invite link/],
    ['es', /regístrate con tu correo/, /seguir usando la app y compartir tu enlace/],
    ['fr-ca', /inscrivez-vous avec un courriel/, /utiliser l'appli et partager votre lien/],
])('a number we cannot text (%s)', (locale, signUpAlternative, verifyAlternative) => {
    it('points sign-up at e-mail', async () => {
        const onSwitchToEmailSignup = jest.fn();
        let component: renderer.ReactTestRenderer;
        act(() => {
            component = renderer.create(
                <PhoneSignupForm
                    register={jest.fn()}
                    onSuccess={jest.fn()}
                    onSwitchToEmailSignup={onSwitchToEmailSignup}
                    onSwitchToSignIn={jest.fn()}
                    toggleEULA={jest.fn()}
                    userSettings={{ mobileThemeName: 'light', locale }}
                    theme={mockTheme}
                    themeAlerts={mockTheme}
                    themeAuthForm={mockTheme}
                    themeForms={mockTheme}
                />
            );
        });
        const instance = component!.getInstance() as any;

        act(() => { instance.onPhoneInputChange('+2348012345678', true); });
        await act(async () => { instance.onRequestCode(); });

        expect(instance.state.step).toBe('phone');
        expect(instance.state.errorMessage).toMatch(signUpAlternative);
        expect(lastToast().text2).toBe(instance.state.errorMessage);
        // The message names a way out, so that way out has to be on the same screen.
        const emailButton = component!.root.findAll((node) => node.props.onPress === onSwitchToEmailSignup);
        expect(emailButton.length).toBeGreaterThan(0);
    });

    it('tells someone verifying a number that the app and the invite link still work', async () => {
        const ref = React.createRef<any>();
        act(() => {
            renderer.create(
                <CreateProfilePhoneVerify
                    ref={ref}
                    user={{ details: { id: 'user-1' } }}
                    errorMsg=""
                    isFormDisabled={false}
                    onInputChange={jest.fn()}
                    onSubmit={jest.fn()}
                    onVerified={jest.fn()}
                    translate={(key: string, params?: any) => translator(locale, key, params)}
                    theme={mockTheme}
                    themeAlerts={mockTheme}
                    themeForms={mockTheme}
                    themeSettingsForm={mockTheme}
                />
            );
        });

        await act(async () => { ref.current.onSubmitVerifyPhone(); });

        expect(lastToast().text2).toMatch(verifyAlternative);
        expect(ref.current.state.isVerifying).toBe(false);
    });
});
