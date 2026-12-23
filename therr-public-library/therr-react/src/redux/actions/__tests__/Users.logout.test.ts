jest.mock('therr-js-utilities/constants', () => ({
    SocketClientActionTypes: {
        LOGOUT: 'CLIENT:LOGOUT',
    },
}));

jest.mock('../../../services/UsersService', () => ({
    __esModule: true,
    default: {
        logout: jest.fn(),
    },
}));

// eslint-disable-next-line import/first
import UsersService from '../../../services/UsersService';
// eslint-disable-next-line import/first
import UsersActions from '../Users';

const storedUser = { id: 'u1', userName: 'user1', idToken: 'token-1' };

const nativeStorage = {
    getItem: jest.fn(),
    setItem: jest.fn(),
    multiRemove: jest.fn(),
};

const socketIO = {
    removeAllListeners: jest.fn(),
    disconnect: jest.fn(),
};

const createActions = () => new (UsersActions as any)(socketIO, nativeStorage);

describe('UsersActions.logout', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        nativeStorage.getItem.mockImplementation(async (key: string) => (key === 'therrUser' ? JSON.stringify(storedUser) : '{}'));
    });

    describe('ordinary (this device)', () => {
        it('sends no scope and signs out locally', async () => {
            (UsersService.logout as jest.Mock).mockResolvedValue({});
            const dispatch = jest.fn();

            await createActions().logout()(dispatch);

            expect(UsersService.logout).toHaveBeenCalledTimes(1);
            expect((UsersService.logout as jest.Mock).mock.calls[0][0].scope).toBeUndefined();
            expect(nativeStorage.multiRemove).toHaveBeenCalled();
            expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'CLIENT:LOGOUT' }));
        });

        it('still signs out locally when the request fails', async () => {
            (UsersService.logout as jest.Mock).mockRejectedValue(new Error('network'));
            const dispatch = jest.fn();
            jest.spyOn(console, 'log').mockImplementation(() => undefined);

            await createActions().logout()(dispatch);

            expect(nativeStorage.multiRemove).toHaveBeenCalled();
            expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'CLIENT:LOGOUT' }));
        });
    });

    describe("scope 'all' (every device)", () => {
        it('sends scope=all once, before clearing storage, then signs out locally', async () => {
            (UsersService.logout as jest.Mock).mockImplementation(async () => {
                expect(nativeStorage.multiRemove).not.toHaveBeenCalled();
                return {};
            });
            const dispatch = jest.fn();

            await createActions().logout(undefined, { scope: 'all' })(dispatch);

            expect(UsersService.logout).toHaveBeenCalledTimes(1);
            expect(UsersService.logout).toHaveBeenCalledWith({ userName: 'user1', scope: 'all' });
            expect(nativeStorage.multiRemove).toHaveBeenCalled();
            expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'CLIENT:LOGOUT' }));
        });

        it('works for an SSO sign-up that has no username yet (#3378)', async () => {
            nativeStorage.getItem.mockImplementation(async (key: string) => (
                key === 'therrUser' ? JSON.stringify({ id: 'u2', userName: null, idToken: 'token-2' }) : '{}'
            ));
            (UsersService.logout as jest.Mock).mockResolvedValue({});

            await createActions().logout(undefined, { scope: 'all' })(jest.fn());

            expect(UsersService.logout).toHaveBeenCalledWith({ userName: null, scope: 'all' });
        });

        it('rejects without sending anything when nobody is signed in', async () => {
            nativeStorage.getItem.mockResolvedValue('{}');

            await expect(createActions().logout(undefined, { scope: 'all' })(jest.fn())).rejects.toThrow('signed-in user');

            expect(UsersService.logout).not.toHaveBeenCalled();
        });

        it('rejects and stays signed in when the request fails', async () => {
            (UsersService.logout as jest.Mock).mockRejectedValue(new Error('network'));
            const dispatch = jest.fn();

            await expect(createActions().logout(undefined, { scope: 'all' })(dispatch)).rejects.toThrow('network');

            expect(nativeStorage.multiRemove).not.toHaveBeenCalled();
            expect(dispatch).not.toHaveBeenCalled();
            expect(socketIO.disconnect).not.toHaveBeenCalled();
        });
    });
});
