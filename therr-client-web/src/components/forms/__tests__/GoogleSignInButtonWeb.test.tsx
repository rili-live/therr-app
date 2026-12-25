/**
 * @jest-environment jsdom
 */
import * as React from 'react';
import { mount } from 'enzyme';
import { act } from 'react-dom/test-utils';
import { GoogleLogin } from '@react-oauth/google';
import GoogleSignInButtonWeb from '../GoogleSignInButtonWeb';

jest.mock('@react-oauth/google', () => ({
    GoogleLogin: () => null,
}));

// Without rememberMe the login ends with the tab, and a new tab opens signed out (#3710)
it('asks for the Google login to be remembered', () => {
    const onSuccess = jest.fn();
    const wrapper = mount(
        <GoogleSignInButtonWeb onSuccess={onSuccess} onError={jest.fn()} buttonText="signin_with" translate={(key) => key} />,
    );
    wrapper.update();
    const credential = `header.${btoa(JSON.stringify({ email: 'person@example.com' }))}.signature`;

    act(() => {
        (wrapper.find(GoogleLogin).props() as any).onSuccess({ credential });
    });

    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({
        isSSO: true, idToken: credential, rememberMe: true, userEmail: 'person@example.com',
    }));
});
