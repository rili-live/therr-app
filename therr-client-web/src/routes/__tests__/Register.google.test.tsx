/**
 * @jest-environment jsdom
 */
import * as React from 'react';
import { mount } from 'enzyme';
import { act } from 'react-test-renderer';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import GoogleSignInButtonWeb from '../../components/forms/GoogleSignInButtonWeb';
import { RegisterFormComponent } from '../../components/forms/RegisterForm';
import { RegisterComponent } from '../Register';

// The real module opens a socket at import; `login` reaches the components as a prop.
jest.mock('../../redux/actions/UsersActions', () => ({
    __esModule: true,
    default: { login: jest.fn(), register: jest.fn() },
}));
jest.mock('../../components/forms/GoogleSignInButtonWeb', () => ({ __esModule: true, default: () => null }));

// The page and its form together: each was right alone, but the page kept the failure to itself, so the
// form went on showing a loader where the button was.
describe('Register: a Google sign-up that fails', () => {
    beforeEach(() => {
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    it('says why, and brings the Google button back', async () => {
        const translate = (key: string) => key;
        const page: any = new RegisterComponent({
            location: { search: '', state: null },
            login: jest.fn(() => Promise.reject(Object.assign(new Error('E-mail is not verified'), { statusCode: 401 }))),
            navigation: { navigate: jest.fn() },
            register: jest.fn(),
            translate,
            user: { isAuthenticated: false, details: {} },
        } as any);
        page.setState = jest.fn();
        const wrapper = mount(
            <MantineProvider>
                <MemoryRouter>
                    <RegisterFormComponent
                        register={jest.fn()}
                        onGoogleRegister={page.registerSSO}
                        title="title"
                        locale="en-us"
                        translate={translate}
                    />
                </MemoryRouter>
            </MantineProvider>,
        );
        const isLoading = () => wrapper.update().find(GoogleSignInButtonWeb).prop('isLoading');

        act(() => { (wrapper.find(GoogleSignInButtonWeb).prop('onSuccess') as any)({ isSSO: true, idToken: 'token' }); });
        expect(isLoading()).toBe(true);
        await act(async () => { await Promise.resolve(); });

        expect(isLoading()).toBe(false);
        expect(page.setState).toHaveBeenCalledWith({ errorMessage: 'E-mail is not verified' });
    });
});
