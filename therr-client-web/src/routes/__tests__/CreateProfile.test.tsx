/**
 * @jest-environment jsdom
 */
import * as React from 'react';
import axios from 'axios';
import { mount, ReactWrapper } from 'enzyme';
import { act } from 'react-test-renderer';
import { configureStore } from '@reduxjs/toolkit';
import { Provider, useSelector } from 'react-redux';
import { MemoryRouter, useLocation, useRoutes } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { GoogleOAuthProvider } from '@react-oauth/google';
import { AccessLevels } from 'therr-js-utilities/constants';
import { UsersService } from 'therr-react/services';
import rootReducer from '../../redux/reducers';
import { CreateProfileComponent } from '../CreateProfile';
import getRoutes from '..';

jest.mock('axios', () => Object.assign(jest.fn(), { interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } }, defaults: { headers: {} } }));
jest.mock('../../socket-io-middleware', () => ({
    __esModule: true,
    default: () => (next) => (action) => next(action),
    socketIO: { connect: jest.fn(), disconnect: jest.fn(), on: jest.fn() },
    updateSocketToken: jest.fn(),
}));
// There is no entry for NODE_ENV=test
jest.mock('../../../../global-config', () => {
    const config = jest.requireActual('../../../../global-config') as any;
    return { ...config, test: config.development };
});
jest.mock('../../store', () => ({ __esModule: true, default: { dispatch: jest.fn(), getState: () => ({}) } }));
jest.mock('react-ga4', () => ({ __esModule: true, default: { event: jest.fn(), send: jest.fn() } }));

const PHONE_NUMBER = '+13175448348';
let visitedPaths: string[] = [];

// The app's own routes, so the access check on /create-profile runs as it does on the site. The page
// someone goes on to is left out: only its address matters here.
const App = () => {
    const location = useLocation();
    const user = useSelector((state: any) => state.user);
    const path = `${location.pathname}${location.search}`;
    if (visitedPaths[visitedPaths.length - 1] !== path) {
        visitedPaths.push(path);
    }
    const routes = getRoutes({
        isAuthorized: (access) => UsersService.isAuthorized(access, user),
        onInitMessaging: jest.fn(),
    } as any).filter((route) => ['/create-profile', '/login'].includes(route.path as string));

    return useRoutes([...routes, { path: '*', element: null }] as any);
};

const settle = async (wrapper: ReactWrapper) => {
    await act(async () => {
        await new Promise((resolve) => { setTimeout(resolve, 50); });
    });
    wrapper.update();
};

const openPage = async (path = '/create-profile', accessLevels = [AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES]) => {
    const store = configureStore({
        reducer: rootReducer as any,
        preloadedState: { user: { isAuthenticated: true, details: { id: 'user-1', accessLevels }, settings: { locale: 'en-us' } } } as any,
        middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }),
    });
    const wrapper = mount(
        <Provider store={store}>
            <MemoryRouter initialEntries={[path]}>
                <MantineProvider>
                    <GoogleOAuthProvider clientId="test">
                        <App />
                    </GoogleOAuthProvider>
                </MantineProvider>
            </MemoryRouter>
        </Provider>,
    );
    await settle(wrapper);

    return wrapper;
};

const submitProfile = async (wrapper: ReactWrapper, inputs: any) => {
    await act(async () => {
        (wrapper.find(CreateProfileComponent).instance() as any).onSubmitVerifyPhone({ userName: 'jordan', isBusinessAccount: false, ...inputs });
    });
    await settle(wrapper);
};

const requestsTo = (path: string) => (axios as any as jest.Mock).mock.calls.map(([config]) => config).filter(({ url }) => url.includes(path));

describe('CreateProfile', () => {
    beforeEach(() => {
        visitedPaths = [];
        window.scrollTo = jest.fn();
        // What users-service answers: a username completes the profile, which changes the access level
        (axios as any as jest.Mock).mockReset().mockImplementation(async ({ method, url }) => (
            method === 'put' && url.startsWith('/users-service/users/')
                ? { data: { id: 'user-1', userName: 'jordan', accessLevels: [AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED] } }
                : { data: {} }
        ));
    });

    it('asks for the code after a profile with a phone number is saved', async () => {
        const wrapper = await openPage();
        await submitProfile(wrapper, { phoneNumber: PHONE_NUMBER });

        expect(requestsTo('/phone/verify')).toHaveLength(1);
        expect(visitedPaths).toEqual(['/create-profile']);
        expect(wrapper.find('VerifyPhoneCodeFormComponent')).toHaveLength(1);
    });

    it('goes on without a text message when the phone number is left empty', async () => {
        const wrapper = await openPage('/create-profile?returnTo=%2Fapi-access');
        await submitProfile(wrapper, {});

        expect(requestsTo('/users-service/users/')).toHaveLength(1);
        expect(requestsTo('/phone/verify')).toHaveLength(0);
        expect(visitedPaths).toEqual(['/create-profile?returnTo=%2Fapi-access', '/api-access']);
    });

    it('takes the person on once the code is accepted', async () => {
        const wrapper = await openPage('/create-profile?returnTo=%2Fapi-access');
        await submitProfile(wrapper, { phoneNumber: PHONE_NUMBER });
        await act(async () => {
            (wrapper.find(CreateProfileComponent).instance() as any).onSubmitCode({ verificationCode: '123456' });
        });
        await settle(wrapper);

        expect(requestsTo('/users-service/users/')[1].data).toEqual({ phoneNumber: PHONE_NUMBER });
        expect(visitedPaths).toEqual(['/create-profile?returnTo=%2Fapi-access', '/api-access']);
    });

    it.each([
        ['/create-profile', '/explore'],
        ['/create-profile?returnTo=%2Fapi-access', '/api-access'],
        ['/create-profile?returnTo=%2Fcreate-profile', '/explore'],
    ])('is still closed to someone whose profile is already complete (%s)', async (path, destination) => {
        await openPage(path, [AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED]);

        expect(visitedPaths).toEqual([path, destination]);
    });

    it('lets someone go on without a number after the text message failed', async () => {
        const wrapper = await openPage();
        const answer = (axios as any as jest.Mock).getMockImplementation() as any;
        (axios as any as jest.Mock).mockImplementation((config) => (
            config.url === '/phone/verify' ? Promise.reject(new Error('refused')) : answer(config)
        ));
        await submitProfile(wrapper, { phoneNumber: PHONE_NUMBER });
        expect(visitedPaths).toEqual(['/create-profile']);
        expect(wrapper.text()).toContain('Failed to send verification code');

        await submitProfile(wrapper, {});
        expect(visitedPaths).toEqual(['/create-profile', '/explore']);
    });
});
