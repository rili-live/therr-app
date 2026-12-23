jest.mock('therr-js-utilities/constants', () => ({
    SocketClientActionTypes: {
        LOGIN: 'CLIENT:LOGIN',
        REGISTER: 'CLIENT:REGISTER',
        RESET_USER_SETTINGS: 'CLIENT:RESET_USER_SETTINGS',
    },
}));

jest.mock('../../../services/UsersService', () => ({
    __esModule: true,
    default: {
        create: jest.fn(),
    },
}));

// eslint-disable-next-line import/first
import UsersService from '../../../services/UsersService';
// eslint-disable-next-line import/first
import UsersActions from '../Users';

const nativeStorage = {
    getItem: jest.fn().mockResolvedValue(null),
    setItem: jest.fn(),
};

const newUser = { id: 'u1', email: 'u1@test.com', accessLevels: [] };

describe('UsersActions.register', () => {
    const socketIO = {
        id: 'socket-1',
        io: { opts: { query: { brandVariation: 'habits', platform: 'mobile' } as any } },
        on: jest.fn(),
        connect: jest.fn(),
    };
    const createActions = () => new (UsersActions as any)(socketIO, nativeStorage);

    beforeEach(() => {
        jest.clearAllMocks();
        nativeStorage.getItem.mockResolvedValue(null);
    });

    it('signs the user in when the response carries a session', async () => {
        (UsersService.create as jest.Mock).mockResolvedValue({
            data: { ...newUser, idToken: 'id-token', refreshToken: 'refresh-token' },
        });

        const result = await createActions().register({ email: newUser.email, rememberMe: true })(jest.fn());

        expect(result).toEqual(expect.objectContaining({ id: 'u1', isSignedIn: true }));
        expect(socketIO.connect).toHaveBeenCalledTimes(1);
        expect(socketIO.io.opts.query).toEqual(expect.objectContaining({ token: 'id-token', brandVariation: 'habits' }));
        expect(nativeStorage.setItem).toHaveBeenCalledWith('therrRefreshToken', 'refresh-token');
        expect(nativeStorage.setItem).toHaveBeenCalledWith('therrUser', expect.stringContaining('"id":"u1"'));
    });

    it('leaves the user signed out when it does not', async () => {
        (UsersService.create as jest.Mock).mockResolvedValue({ data: newUser });

        const result = await createActions().register({ email: newUser.email })(jest.fn());

        expect(result).toEqual(expect.objectContaining({ id: 'u1', isSignedIn: false }));
        expect(socketIO.connect).not.toHaveBeenCalled();
        expect(nativeStorage.setItem).not.toHaveBeenCalled();
    });
});
