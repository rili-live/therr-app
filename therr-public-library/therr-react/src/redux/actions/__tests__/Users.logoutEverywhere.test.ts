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

const nativeStorage = {
    getItem: jest.fn().mockResolvedValue('{}'),
    setItem: jest.fn().mockResolvedValue(undefined),
    multiRemove: jest.fn().mockResolvedValue(undefined),
};

const socketIO = {
    removeAllListeners: jest.fn(),
    disconnect: jest.fn(),
};

const createActions = () => new (UsersActions as any)(socketIO, nativeStorage);

const userDetails = { id: 'u1', userName: 'user1', idToken: 'token' };

/**
 * "Log out of all devices" (#3415) must not look like it worked when the request failed: an ordinary
 * logout signs out locally whatever the server answers, this one must not.
 */
describe('UsersActions.logoutEverywhere', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('asks the server to log out every device, then signs out locally without a second request', async () => {
        (UsersService.logout as jest.Mock).mockResolvedValue({});
        const dispatch = jest.fn();

        await createActions().logoutEverywhere(userDetails)(dispatch);

        expect(UsersService.logout).toHaveBeenCalledTimes(1);
        expect(UsersService.logout).toHaveBeenCalledWith({ userName: 'user1', scope: 'all' });
        expect(nativeStorage.multiRemove).toHaveBeenCalled();
        expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'CLIENT:LOGOUT' }));
    });

    it('rejects and leaves the session alone when the request fails', async () => {
        (UsersService.logout as jest.Mock).mockRejectedValue(new Error('Network Error'));
        const dispatch = jest.fn();

        await expect(createActions().logoutEverywhere(userDetails)(dispatch)).rejects.toThrow('Network Error');

        expect(nativeStorage.multiRemove).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalled();
        expect(socketIO.disconnect).not.toHaveBeenCalled();
    });

    it('leaves an ordinary logout per-device', async () => {
        (UsersService.logout as jest.Mock).mockResolvedValue({});

        await createActions().logout(userDetails)(jest.fn());

        expect(UsersService.logout).toHaveBeenCalledWith(userDetails);
    });
});
