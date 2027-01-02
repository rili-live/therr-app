import 'react-native';
import React from 'react';
import { TextInput } from 'react-native';
import { Provider } from 'react-redux';
import CountryPicker from 'react-native-country-picker-modal';
import { CreateProfile } from '../../main/routes/CreateProfile/index';
import { PhoneSignupFormComponent as PhoneSignupForm } from '../../main/routes/Register/PhoneSignupForm';
import { Button } from '../../main/components/BaseButton';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, beforeEach, afterEach, expect } from '@jest/globals';

/**
 * Verify sends the number the field shows. The real phone library is used on purpose: it starts over with
 * its country's dialing code each time it appears, and reports neither that nor a change of country. That
 * left the button enabled for a number that was no longer there (#3958).
 */
jest.mock('react-native-phone-input', () => jest.requireActual('react-native-phone-input'));
jest.mock('react-native-country-picker-modal', () => 'CountryPicker');
jest.mock('react-native-date-picker', () => 'DatePicker');

// Friends with Habits leaves the phone step out of its flow. Pinning the brand keeps these tests meaning
// the same thing on `general` and on niche branches.
jest.mock('../../main/config/brandConfig', () => ({
    ...(jest.requireActual('../../main/config/brandConfig') as any),
    CURRENT_BRAND_VARIATION: 'therr',
}));

jest.mock('react-native-keyboard-controller', () => {
    const { View } = require('react-native');
    return { KeyboardAwareScrollView: ({ children }: any) => <View>{children}</View> };
});

jest.mock('react-native-toast-message', () => {
    const MockToast = () => null;
    MockToast.show = jest.fn();
    MockToast.hide = jest.fn();
    return { __esModule: true, default: MockToast };
});

jest.mock('lottie-react-native', () => 'LottieView');

jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: { createChannel: jest.fn() },
    AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2 },
    AndroidVisibility: { PUBLIC: 1 },
}));

jest.mock('react-native-blob-util', () => ({ fetch: jest.fn(), wrap: jest.fn() }));

jest.mock('../../main/components/UserContent/UserImage', () => () => null);

jest.mock('@react-native-firebase/analytics', () => ({
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

const mockVerifyPhone = jest.fn();
const mockStartPhoneRegistration = jest.fn();
jest.mock('therr-react/services', () => ({
    UsersService: { getInterests: jest.fn(() => Promise.resolve({ data: {} })) },
    ApiService: {
        verifyPhone: (...args: any[]) => mockVerifyPhone(...args),
        startPhoneRegistration: (...args: any[]) => mockStartPhoneRegistration(...args),
    },
}));

jest.mock('../../main/utilities/content', () => ({
    getUserImageUri: jest.fn(() => 'https://example.com/image.jpg'),
    signImageUrl: jest.fn(() => Promise.resolve({ data: { url: [] } })),
}));

jest.mock('../../main/utilities/areaUtils', () => ({ getImagePreviewPath: jest.fn() }));
jest.mock('../../main/utilities/contacts', () => ({ synceMobileContacts: jest.fn() }));

const store: any = {
    getState: () => ({ user: { settings: { mobileThemeName: 'light' } } }),
    subscribe: () => () => {},
    dispatch: () => {},
};

const openPhoneStep = async (phoneNumber = '') => {
    const ref = React.createRef<CreateProfile>();
    const updateUser = jest.fn((..._args: any[]) => Promise.resolve({}));
    let component: renderer.ReactTestRenderer;
    await act(async () => {
        component = renderer.create(
            <Provider store={store}>
                <CreateProfile
                    ref={ref}
                    {...{
                        navigation: { navigate: jest.fn(), setOptions: jest.fn(), goBack: jest.fn() },
                        route: { params: { stage: 'phone' } },
                        user: {
                            details: { id: 'user-123', email: 'test@example.com', userName: 'testuser', phoneNumber },
                            settings: { mobileThemeName: 'light', locale: 'en-us' },
                        },
                        updateUser,
                    } as any}
                />
            </Provider>
        );
    });
    const { root } = component!;

    return {
        getField: () => root.findByType(TextInput).props.value,
        getCountry: () => root.findByType(CountryPicker as any).props.countryCode,
        isVerifyDisabled: () => !!root.findByType(Button).props.disabled,
        type: (text: string) => act(async () => { root.findByType(TextInput).props.onChangeText(text); }),
        pickCountry: (cca2: string) => act(async () => { root.findByType(CountryPicker as any).props.onSelect({ cca2 }); }),
        verify: () => act(async () => { root.findByType(Button).props.onPress(); }),
        saveDetails: async () => {
            await act(async () => { ref.current!.onSubmit('details'); });
            return updateUser.mock.calls[0][1];
        },
        leaveAndReturn: async () => {
            await act(async () => { ref.current!.onGoBackStage(); });
            expect(ref.current!.state.stage).toBe('picture');
            await act(async () => { ref.current!.onContinue(); });
        },
    };
};

describe('CreateProfile phone step', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        mockVerifyPhone.mockReset();
        mockVerifyPhone.mockImplementation(() => Promise.resolve({}));
    });

    afterEach(() => {
        jest.clearAllTimers();
    });

    it('still shows and sends the number after going back and returning', async () => {
        const step = await openPhoneStep();
        await step.type('+13175448348');
        await step.leaveAndReturn();

        expect(step.getField().replace(/\D/g, '')).toBe('13175448348');
        expect(step.isVerifyDisabled()).toBe(false);
        await step.verify();
        expect(mockVerifyPhone).toHaveBeenCalledWith('+13175448348');
    });

    it('brings the country back with the number', async () => {
        const step = await openPhoneStep();
        await step.pickCountry('GB');
        await step.type('+447400123456');
        await step.leaveAndReturn();

        expect(step.getCountry()).toBe('GB');
        await step.verify();
        expect(mockVerifyPhone).toHaveBeenCalledWith('+447400123456');
    });

    it('starts empty again after a number that was not finished', async () => {
        const step = await openPhoneStep();
        await step.type('+1317');
        await step.leaveAndReturn();

        expect(step.getField()).toBe('+1');
        expect(step.isVerifyDisabled()).toBe(true);
    });

    it('does not offer to verify a number that a change of country removed', async () => {
        const step = await openPhoneStep();
        await step.type('+13175448348');
        await step.pickCountry('GB');

        expect(step.getField().replace(/\D/g, '')).toBe('44');
        expect(step.isVerifyDisabled()).toBe(true);
    });

    // The server refuses a bare dialing code, and the name and username in the same save with it.
    it('still saves the other details after only a country was picked', async () => {
        const step = await openPhoneStep();
        await step.pickCountry('GB');

        const saved = await step.saveDetails();
        expect(saved.userName).toBe('testuser');
        expect(saved.phoneNumber).toBeUndefined();
    });

    it('does not show the placeholder Apple sign-in leaves as a number', async () => {
        const step = await openPhoneStep('apple-sso');

        expect(step.getField()).toBe('+1');
        expect(step.isVerifyDisabled()).toBe(true);
    });
});

describe('Phone sign-up', () => {
    it('shows the number again after "Change number", so Send code never uses a hidden one', async () => {
        jest.useFakeTimers();
        mockStartPhoneRegistration.mockImplementation(() => Promise.resolve({}));
        const styles = new Proxy({}, { get: () => ({}) });
        const theme: any = { styles, colors: {}, colorVariations: {} };
        let component: renderer.ReactTestRenderer;
        await act(async () => {
            component = renderer.create(
                <Provider store={store}>
                    <PhoneSignupForm
                        register={jest.fn()}
                        onSuccess={jest.fn()}
                        onSwitchToEmailSignup={jest.fn()}
                        onSwitchToSignIn={jest.fn()}
                        toggleEULA={jest.fn()}
                        userSettings={{ mobileThemeName: 'light', locale: 'en-us' } as any}
                        theme={theme}
                        themeAlerts={theme}
                        themeAuthForm={theme}
                        themeForms={theme}
                    />
                </Provider>
            );
        });
        const { root } = component!;
        const form = root.findByType(PhoneSignupForm).instance as any;
        await act(async () => { root.findByType(TextInput).props.onChangeText('+13175448348'); });
        await act(async () => { form.onRequestCode(); });
        expect(form.state.step).toBe('code');

        const changeNumber = root.findAllByType(Button).find(({ props }) => /change|different/i.test(String(props.title)));
        await act(async () => { changeNumber!.props.onPress(); });

        expect(root.findByType(TextInput).props.value.replace(/\D/g, '')).toBe('13175448348');
        jest.clearAllTimers();
    });
});
