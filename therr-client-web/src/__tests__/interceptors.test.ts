/**
 * @jest-environment jsdom
 */
import axios from 'axios';
import { UsersService } from 'therr-react/services';
import initInterceptors from '../interceptors';
import store from '../store';

jest.mock('../store', () => ({
    __esModule: true,
    default: { getState: jest.fn(() => ({ user: { details: {}, settings: {} } })), dispatch: jest.fn() },
}));
jest.mock('../redux/actions/UsersActions', () => ({
    __esModule: true,
    default: { logout: jest.fn(() => ({ type: 'LOGOUT' })) },
}));

const REFRESH_KEY = 'therrRefreshToken';
const refused = { response: { status: 401 } };

// #3388: a password change revokes this tab's tokens and hands it new ones. A 401 that lands
// before they are stored refreshes with the revoked token.
describe('web interceptors — refresh refused after a password change', () => {
    const navigate = jest.fn();
    let onResponseError: (error: any) => Promise<any>;
    let refreshToken: jest.SpyInstance;

    const build401 = () => ({
        config: {
            url: '/api/data',
            headers: {},
            adapter: (config: any) => Promise.resolve({
                data: 'retried', status: 200, statusText: 'OK', headers: {}, config,
            }),
        },
        response: { status: 401, data: {} },
    });

    beforeAll(() => {
        const use = jest.spyOn(axios.interceptors.response, 'use');
        initInterceptors(navigate, 'https://api.example.com');
        onResponseError = use.mock.calls[0][1] as any;
        use.mockRestore();
    });

    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
        (store.dispatch as jest.Mock).mockClear();
        refreshToken = jest.spyOn(UsersService, 'refreshToken');
    });

    afterEach(() => refreshToken.mockRestore());

    it('retries once with a token stored while the refresh was in flight', async () => {
        sessionStorage.setItem(REFRESH_KEY, 'revoked');
        refreshToken
            .mockImplementationOnce(() => {
                sessionStorage.setItem(REFRESH_KEY, 'adopted');
                return Promise.reject(refused);
            })
            .mockResolvedValueOnce({ data: { idToken: 'new-id-token', refreshToken: 'rotated' } });

        const response = await onResponseError(build401());

        expect(response.data).toBe('retried');
        expect(refreshToken.mock.calls.map(([token]) => token)).toEqual(['revoked', 'adopted']);
        expect(sessionStorage.getItem(REFRESH_KEY)).toBe('rotated');
        expect(store.dispatch).not.toHaveBeenCalledWith({ type: 'LOGOUT' });
    });

    it('signs out when the stored token is the one that was refused', async () => {
        sessionStorage.setItem(REFRESH_KEY, 'revoked');
        refreshToken.mockRejectedValue(refused);

        await expect(onResponseError(build401())).rejects.toBe(refused);

        expect(refreshToken).toHaveBeenCalledTimes(1);
        expect(store.dispatch).toHaveBeenCalledWith({ type: 'LOGOUT' });
    });

    it('signs out when the newer token is refused too, without a third attempt', async () => {
        sessionStorage.setItem(REFRESH_KEY, 'revoked');
        refreshToken.mockImplementation(() => {
            sessionStorage.setItem(REFRESH_KEY, 'adopted');
            return Promise.reject(refused);
        });

        await expect(onResponseError(build401())).rejects.toBe(refused);

        expect(refreshToken).toHaveBeenCalledTimes(2);
        expect(store.dispatch).toHaveBeenCalledWith({ type: 'LOGOUT' });
    });
});
