/**
 * @jest-environment jsdom
 */
jest.mock('../../../services/UsersService', () => ({
    __esModule: true,
    default: {
        update: jest.fn(),
        changePassword: jest.fn(),
        getMe: jest.fn(),
        logout: jest.fn().mockResolvedValue({}),
    },
}));

// eslint-disable-next-line import/first
import { SocketClientActionTypes } from 'therr-js-utilities/constants';
// eslint-disable-next-line import/first
import UsersService from '../../../services/UsersService';
// eslint-disable-next-line import/first
import UsersActions from '../Users';

const signIn = (storage: Storage, id: string, token = id) => {
    storage.setItem('therrUser', JSON.stringify({ id, userName: `name-${id}`, idToken: `id-${token}` }));
    storage.setItem('therrRefreshToken', `refresh-${token}`);
};
const readUser = (storage: Storage) => JSON.parse(storage.getItem('therrUser') || 'null');
const readAll = (storage: Storage) => JSON.stringify({ ...storage });

// On the web, localStorage is shared: this tab may show user-1 while user-2 signed in from another one (#3706)
describe('UsersActions in a browser tab that has only the remembered login', () => {
    let socket: any;
    let dispatch: jest.Mock;
    const shown = { id: 'user-1', userName: 'name-user-1', idToken: 'id-shown' };
    const getState = () => ({ user: { details: shown } });
    const createActions = () => new (UsersActions as any)(socket);

    beforeEach(() => {
        jest.clearAllMocks();
        sessionStorage.clear();
        localStorage.clear();
        dispatch = jest.fn();
        socket = {
            id: 'socket-1',
            io: { opts: { query: {} } },
            disconnect: jest.fn(),
            connect: jest.fn(),
            removeAllListeners: jest.fn(),
            once: jest.fn((_event: string, listener: () => void) => listener()),
        };
        (UsersService.changePassword as jest.Mock).mockResolvedValue({ data: { idToken: 'id-new', refreshToken: 'refresh-new' } });
    });

    const findSession = () => dispatch.mock.calls.find(([{ type }]) => type === SocketClientActionTypes.UPDATE_SESSION)[0].data;

    it('changePassword: the stored user and the socket session keep their id', async () => {
        signIn(localStorage, 'user-1');

        await createActions().changePassword({})(dispatch, getState);

        const expected = { id: 'user-1', userName: 'name-user-1', idToken: 'id-new' };
        expect(readUser(sessionStorage)).toEqual(expected);
        expect(readUser(localStorage)).toEqual(expected);
        expect(findSession().details).toEqual(expected);
        expect(localStorage.getItem('therrRefreshToken')).toBe('refresh-new');
        expect(sessionStorage.getItem('therrRefreshToken')).toBe('refresh-new');
    });

    it.each([['no login of its own', false], ['its own login', true]])(
        'changePassword: leaves another person\'s remembered login alone, in a tab with %s',
        async (_name, hasOwnLogin) => {
            if (hasOwnLogin) {
                signIn(sessionStorage, 'user-1');
            }
            signIn(localStorage, 'user-2');
            const remembered = readAll(localStorage);

            await createActions().changePassword({})(dispatch, getState);

            expect(readAll(localStorage)).toBe(remembered);
            expect(readUser(sessionStorage)).toMatchObject({ id: 'user-1', idToken: 'id-new' });
            expect(findSession().details.id).toBe('user-1');
        },
    );

    it('update: neither takes the other person\'s token nor replaces their login', async () => {
        signIn(localStorage, 'user-2');
        const remembered = readAll(localStorage);
        (UsersService.update as jest.Mock).mockResolvedValue({ data: { id: 'user-1', firstName: 'New' } });

        await createActions().update('user-1', { firstName: 'New' })(dispatch);

        expect(readAll(localStorage)).toBe(remembered);
        expect(readUser(sessionStorage)).toEqual({ id: 'user-1', firstName: 'New' });
    });

    it('update: a password change keeps its new tokens to this tab', async () => {
        signIn(localStorage, 'user-2');
        const remembered = readAll(localStorage);
        (UsersService.update as jest.Mock).mockResolvedValue({ data: { id: 'user-1', idToken: 'id-new', refreshToken: 'refresh-new' } });

        await createActions().update('user-1', { password: 'b' })(dispatch);

        expect(readAll(localStorage)).toBe(remembered);
        expect(sessionStorage.getItem('therrRefreshToken')).toBe('refresh-new');
    });

    it('update: still saves to the remembered login of the same person', async () => {
        signIn(localStorage, 'user-1');
        (UsersService.update as jest.Mock).mockResolvedValue({ data: { id: 'user-1', firstName: 'New' } });

        await createActions().update('user-1', { firstName: 'New' })(dispatch);

        expect(readUser(localStorage)).toMatchObject({ id: 'user-1', firstName: 'New', idToken: 'id-user-1' });
    });

    it('getMe: does not put the other person\'s token on the page', async () => {
        signIn(localStorage, 'user-2');
        (UsersService.getMe as jest.Mock).mockResolvedValue({ data: { id: 'user-1' } });

        await createActions().getMe()(dispatch);

        const [{ data }] = dispatch.mock.calls[0];
        expect(data.details.id).toBe('user-1');
        expect(data.details.idToken).toBeUndefined();
    });

    describe('when user-2 left their details in this tab', () => {
        beforeEach(() => {
            signIn(localStorage, 'user-1');
            sessionStorage.setItem('therrUser', JSON.stringify({ id: 'user-2', idToken: 'id-user-2' }));
            sessionStorage.setItem('therrUserSettings', JSON.stringify({ id: 'user-2', rememberMe: false }));
        });

        it('changePassword: stores the new tokens as user-1, in both places', async () => {
            await createActions().changePassword({})(dispatch, getState);

            [sessionStorage, localStorage].forEach((storage) => {
                expect(readUser(storage)).toMatchObject({ id: 'user-1', idToken: 'id-new' });
                expect(storage.getItem('therrRefreshToken')).toBe('refresh-new');
            });
            expect(findSession().details.id).toBe('user-1');
        });

        it('update: keeps the token and settings of user-1', async () => {
            (UsersService.update as jest.Mock).mockResolvedValue({ data: { id: 'user-1' } });

            await createActions().update('user-1', { firstName: 'New' })(dispatch);

            expect(readUser(localStorage).idToken).toBe('id-user-1');
            expect(readUser(sessionStorage).idToken).toBe('id-user-1');
            expect(JSON.parse(localStorage.getItem('therrUserSettings') as string).id).not.toBe('user-2');
        });

        it('getMe: keeps the token of user-1', async () => {
            (UsersService.getMe as jest.Mock).mockResolvedValue({ data: { id: 'user-1' } });

            await createActions().getMe()(dispatch);

            expect(dispatch.mock.calls[0][0].data.details.idToken).toBe('id-user-1');
        });
    });

    it('logout: ends this tab\'s login and leaves the other person\'s', async () => {
        signIn(sessionStorage, 'user-1');
        signIn(localStorage, 'user-2');
        const remembered = readAll(localStorage);

        await createActions().logout()(dispatch);

        expect(readUser(sessionStorage)).toBeNull();
        expect(readAll(localStorage)).toBe(remembered);
    });

    it('logout: forgets the remembered login of the same person', async () => {
        signIn(sessionStorage, 'user-1');
        signIn(localStorage, 'user-1');

        await createActions().logout()(dispatch);

        expect(localStorage.getItem('therrUser')).toBeNull();
        expect(localStorage.getItem('therrRefreshToken')).toBeNull();
    });
});
