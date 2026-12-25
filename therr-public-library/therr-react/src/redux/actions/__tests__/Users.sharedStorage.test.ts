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

// #3708: a logout keeps localStorage.therrUserSettings, so an old `rememberMe: true` outlives the login it was for
describe('UsersActions.update and whether the login is remembered', () => {
    const newTokens = { idToken: 'id-new', refreshToken: 'refresh-new' };
    const readSettings = (storage: Storage) => JSON.parse(storage.getItem('therrUserSettings') || 'null');
    const storeSettings = (storage: Storage, settings: any) => storage.setItem('therrUserSettings', JSON.stringify(settings));
    const save = async (response = {}) => {
        (UsersService.update as jest.Mock).mockResolvedValue({ data: { id: 'user-1', settingsBio: 'New', ...response } });
        const dispatch = jest.fn();
        await new (UsersActions as any)({}).update('user-1', { settingsBio: 'New' })(dispatch);
        return dispatch.mock.calls[0][0].data.settings;
    };

    beforeEach(() => {
        jest.clearAllMocks();
        sessionStorage.clear();
        localStorage.clear();
    });

    describe('after a Google sign-in, which stores no rememberMe', () => {
        beforeEach(() => {
            signIn(sessionStorage, 'user-1');
            storeSettings(sessionStorage, { id: 'user-1' });
        });

        it.each([['a profile save', {}], ['a password change', newTokens]])('%s keeps the login out of localStorage', async (_name, response) => {
            const settings = await save(response);

            expect(readAll(localStorage)).toBe('{}');
            expect(readUser(sessionStorage).id).toBe('user-1');
            expect(settings.rememberMe).toBe(false);
        });

        it('ignores the rememberMe an earlier login left, and keeps those settings current', async () => {
            storeSettings(localStorage, { id: 'user-1', rememberMe: true, settingsBio: 'Old' });

            // Twice: the first save stores settings the second one reads
            await save();
            const settings = await save();

            expect(settings.rememberMe).toBe(false);
            expect(readSettings(sessionStorage).rememberMe).toBe(false);
            expect(localStorage.getItem('therrUser')).toBeNull();
            expect(readSettings(localStorage).settingsBio).toBe('New');
        });

        it('leaves the settings of whoever was remembered before', async () => {
            storeSettings(localStorage, { id: 'user-2', rememberMe: true });

            const settings = await save();

            expect(settings).toMatchObject({ id: 'user-1', rememberMe: false });
            expect(readSettings(localStorage)).toEqual({ id: 'user-2', rememberMe: true });
        });
    });

    it('a remembered login does not take over the settings someone else left', async () => {
        signIn(localStorage, 'user-1');
        signIn(sessionStorage, 'user-1');
        storeSettings(localStorage, { id: 'user-2', rememberMe: true, integrations: { facebook: 'user-2' } });

        const settings = await save();

        expect(settings.id).toBe('user-1');
        expect(settings.integrations).toBeUndefined();
        expect(readSettings(localStorage).id).toBe('user-1');
        expect(readSettings(localStorage).integrations).toBeUndefined();
    });

    it.each([[true], [false]])('getMe before a save keeps rememberMe: %s', async (rememberMe) => {
        (rememberMe ? [localStorage, sessionStorage] : [sessionStorage]).forEach((storage) => {
            signIn(storage, 'user-1');
            storeSettings(storage, { id: 'user-1', rememberMe, integrations: { facebook: 'token' } });
        });
        (UsersService.getMe as jest.Mock).mockResolvedValue({ data: { id: 'user-1' } });

        const remembered = readAll(localStorage);
        await new (UsersActions as any)({}).getMe()(jest.fn());
        // The answer has no integrations, which only a sign-in returns
        expect(readAll(localStorage)).toBe(remembered);
        const settings = await save();

        expect(settings.rememberMe).toBe(rememberMe);
        expect(!!localStorage.getItem('therrUser')).toBe(rememberMe);
    });

    it.each([['the tab that signed in', true], ['a tab with only the remembered login', false]])(
        'a remembered login stays remembered in %s',
        async (_name, hasOwnLogin) => {
            [localStorage, ...(hasOwnLogin ? [sessionStorage] : [])].forEach((storage) => {
                signIn(storage, 'user-1');
                storeSettings(storage, { id: 'user-1', rememberMe: true });
            });

            await save();
            const settings = await save();

            expect(settings.rememberMe).toBe(true);
            expect(readSettings(localStorage)).toMatchObject({ rememberMe: true, settingsBio: 'New' });
            expect(readUser(localStorage)).toMatchObject({ id: 'user-1', settingsBio: 'New' });
        },
    );
});
