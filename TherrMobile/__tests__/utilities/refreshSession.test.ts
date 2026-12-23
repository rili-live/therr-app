import { it, describe, beforeEach, expect } from '@jest/globals';

const mockGetItem: any = jest.fn();
jest.mock('../../main/utilities/SecureStorage', () => ({
    __esModule: true,
    default: { getItem: (...args: any[]) => mockGetItem(...args) },
}));

const mockRefreshToken: any = jest.fn();
jest.mock('therr-react/services', () => ({
    UsersService: { refreshToken: (...args: any[]) => mockRefreshToken(...args) },
}));

const mockAdoptSessionTokens: any = jest.fn();
jest.mock('../../main/redux/actions/UsersActions', () => ({
    __esModule: true,
    default: { adoptSessionTokens: (...args: any[]) => mockAdoptSessionTokens(...args) },
}));

import refreshSession from '../../main/utilities/refreshSession';

const getState = () => ({ user: { settings: { rememberMe: true } } });

describe('refreshSession', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockAdoptSessionTokens.mockResolvedValue(undefined);
    });

    it('trades the stored refresh token for new tokens and adopts them', async () => {
        const tokens = { idToken: 'new-id', refreshToken: 'new-refresh' };
        const dispatch = jest.fn();
        mockGetItem.mockResolvedValue('old-refresh');
        mockRefreshToken.mockResolvedValue({ data: tokens });

        await refreshSession()(dispatch, getState);

        expect(mockGetItem).toHaveBeenCalledWith('therrRefreshToken');
        expect(mockRefreshToken).toHaveBeenCalledWith('old-refresh', true);
        expect(mockAdoptSessionTokens).toHaveBeenCalledWith(tokens, dispatch);
    });

    it('rejects without calling the server when there is no refresh token', async () => {
        mockGetItem.mockResolvedValue(null);

        await expect(refreshSession()(jest.fn(), getState)).rejects.toThrow('No refresh token available');
        expect(mockRefreshToken).not.toHaveBeenCalled();
    });
});
