import 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import EmailVerification from '../../main/routes/EmailVerification';
import VerificationCodesService from '../../main/utilities/VerificationCodesService';
import en from '../../main/locales/en-us/dictionary.json';

jest.mock('../../main/utilities/VerificationCodesService', () => ({
    __esModule: true,
    default: { verifyEmail: jest.fn(), resendVerification: jest.fn() },
}));

const copy = en.pages.emailVerification;
const service = VerificationCodesService as any;
// The interceptor rejects with the response body, not with an axios error
const refusal = (statusCode: number, message: string) => ({ statusCode, message });

const state = { user: { settings: { locale: 'en-us' } } };
const store = {
    getState: () => state,
    subscribe: () => () => undefined,
    dispatch: jest.fn(),
};

let mounted: any;

const open = async () => {
    const navigation = { dispatch: jest.fn(), setOptions: jest.fn() };
    let component: any;
    await act(async () => {
        component = renderer.create(
            <Provider store={store as any}>
                <EmailVerification
                    navigation={navigation}
                    route={{ params: { verificationToken: 'abc' } }}
                />
            </Provider>
        );
    });
    mounted = component;
    return { component, navigation };
};

const loginMessage = (navigation: any) => {
    expect(navigation.dispatch).toHaveBeenCalledTimes(1);
    const [route] = navigation.dispatch.mock.calls[0][0].payload.routes;
    expect(route.name).toBe('Login');
    return route.params.userMessage;
};

const shows = (component: any, text: string) => component.root.findAll(
    (node: any) => node.props?.message === text && node.props?.isVisible === true
).length > 0;

const resend = async (component: any, email: string) => {
    const [input] = component.root.findAll((node: any) => !!node.props?.onChangeText && !!node.props?.onSubmitEditing);
    await act(async () => { input.props.onChangeText(email); });
    await act(async () => { input.props.onSubmitEditing(); });
};

describe('EmailVerification', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.useFakeTimers();
    });

    // The input animates its label, which would otherwise outlive the test
    afterEach(async () => {
        await act(async () => { mounted.unmount(); });
        jest.useRealTimers();
    });

    it('sends a newly verified person to sign in', async () => {
        service.verifyEmail.mockResolvedValue({});
        const { navigation } = await open();

        expect(loginMessage(navigation)).toBe(copy.successVerifiedMessage);
    });

    it('sends someone who opens the link a second time to sign in, not to an error', async () => {
        service.verifyEmail.mockRejectedValue(refusal(400, 'Email already verified'));
        const { navigation } = await open();

        expect(loginMessage(navigation)).toBe(copy.failedMessageAlreadyVerified);
    });

    it('says when the link has expired and stays on the resend form', async () => {
        service.verifyEmail.mockRejectedValue(refusal(400, 'Token has expired'));
        const { component, navigation } = await open();

        expect(navigation.dispatch).not.toHaveBeenCalled();
        expect(shows(component, copy.failedMessageExpired)).toBe(true);
    });

    it('says a new e-mail was sent after a resend, not that the account is verified', async () => {
        service.verifyEmail.mockRejectedValue(refusal(400, 'Token has expired'));
        service.resendVerification.mockResolvedValue({});
        const { component, navigation } = await open();
        await resend(component, ' sam@example.com ');

        expect(service.resendVerification).toHaveBeenCalledWith('sam@example.com');
        expect(loginMessage(navigation)).toBe(copy.failedMessageVerificationResent.replace('{email}', 'sam@example.com'));
    });

    it('says when the resend itself failed, and allows another try', async () => {
        service.verifyEmail.mockRejectedValue(refusal(400, 'Token has expired'));
        service.resendVerification.mockRejectedValue(refusal(429, 'Too many requests'));
        const { component, navigation } = await open();
        await resend(component, 'sam@example.com');

        expect(navigation.dispatch).not.toHaveBeenCalled();
        expect(shows(component, copy.failedMessageResend)).toBe(true);

        await resend(component, 'sam@example.com');
        expect(service.resendVerification).toHaveBeenCalledTimes(2);
    });
});
