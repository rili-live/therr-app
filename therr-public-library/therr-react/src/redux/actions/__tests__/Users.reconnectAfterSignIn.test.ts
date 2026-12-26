/**
 * @jest-environment node
 */
jest.mock('../../../services/UsersService', () => ({
    __esModule: true,
    default: {
        create: jest.fn(),
        logout: jest.fn().mockResolvedValue({}),
    },
}));

// eslint-disable-next-line import/first
import { io } from 'socket.io-client';
// eslint-disable-next-line import/first
import { Server } from 'socket.io';
// eslint-disable-next-line import/first
import { SocketClientActionTypes } from 'therr-js-utilities/constants';
// eslint-disable-next-line import/first
import UsersService from '../../../services/UsersService';
// eslint-disable-next-line import/first
import { UserActionTypes } from '../../../types/redux/user';
// eslint-disable-next-line import/first
import UsersActions from '../Users';

const nativeStorage = {
    getItem: jest.fn().mockResolvedValue(null),
    setItem: jest.fn().mockResolvedValue(undefined),
    multiRemove: jest.fn().mockResolvedValue(undefined),
};

const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
    expect(check()).toBe(true);
};

describe('a connection that drops after signing in (#3690)', () => {
    let server: any;
    let socket: any;

    afterEach(async () => {
        socket?.disconnect();
        await new Promise((resolve) => { server.close(resolve); });
    });

    const signIn = async (dispatch: jest.Mock) => {
        (UsersService.create as jest.Mock).mockResolvedValue({ data: { id: 'u1', accessLevels: [], idToken: 'sign-in-token' } });
        await new (UsersActions as any)(socket, nativeStorage).register({})(dispatch);
    };
    const countOf = (dispatch: jest.Mock, type: string) => dispatch.mock.calls.filter(([action]) => action.type === type).length;

    it('does not sign the person in again, which would bring back the token from the sign-in', async () => {
        const connections: any[] = [];
        server = new Server(0, { transports: ['websocket'] } as any);
        server.on('connection', (connection: any) => connections.push(connection));
        socket = io(`http://localhost:${server.httpServer.address().port}`, {
            autoConnect: false, transports: ['websocket'], reconnectionDelay: 10,
        });
        const dispatch = jest.fn();

        await signIn(dispatch);
        await waitFor(() => countOf(dispatch, UserActionTypes.LOGIN) === 1);
        connections[0].conn.close();
        await waitFor(() => connections.length === 2 && socket.connected);
        await new Promise((resolve) => { setTimeout(resolve, 50); });

        expect(countOf(dispatch, UserActionTypes.LOGIN)).toBe(1);
        expect(countOf(dispatch, SocketClientActionTypes.LOGIN)).toBe(1);
    });

    it('signs the person in once when the first attempts to connect fail', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        server = new Server(0, { transports: ['websocket'] } as any);
        const { port } = server.httpServer.address();
        await new Promise((resolve) => { server.close(resolve); });
        socket = io(`http://localhost:${port}`, {
            autoConnect: false, transports: ['websocket'], reconnectionDelay: 50, reconnectionDelayMax: 50,
        });
        const dispatch = jest.fn();

        await signIn(dispatch);
        await waitFor(() => countOf(dispatch, UserActionTypes.LOGIN) === 1);
        server = new Server(port, { transports: ['websocket'] } as any);
        await waitFor(() => socket.connected);
        await new Promise((resolve) => { setTimeout(resolve, 50); });

        expect(countOf(dispatch, UserActionTypes.LOGIN)).toBe(1);
        // Sent while the socket was closed, so socket.io-client delivers it once it opens
        expect(countOf(dispatch, SocketClientActionTypes.LOGIN)).toBe(1);
    });

    it('never signs in someone who logged out before their connection opened', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        server = new Server(0, { transports: ['websocket'] } as any);
        socket = io(`http://localhost:${server.httpServer.address().port}`, {
            autoConnect: false, transports: ['websocket'], reconnectionDelay: 10, reconnectionDelayMax: 10,
        });
        const actions = new (UsersActions as any)(socket, nativeStorage);
        const dispatch = jest.fn();
        const signInAs = (id: string) => {
            (UsersService.create as jest.Mock).mockResolvedValue({ data: { id, accessLevels: [], idToken: `token-${id}` } });
            return actions.register({})(dispatch);
        };
        const signedIn = () => dispatch.mock.calls
            .filter(([action]) => action.type === UserActionTypes.LOGIN).map(([action]) => action.data.id);

        await signInAs('a');
        await actions.logout({ id: 'a', idToken: 'token-a' })(dispatch);
        await signInAs('b');
        await waitFor(() => signedIn().length === 1);

        // B's connection drops and the retries fail
        let failedRetries = 0;
        socket.on('connect_error', () => { failedRetries += 1; });
        await new Promise((resolve) => { server.close(resolve); });
        await waitFor(() => failedRetries > 1);

        expect(signedIn()).toEqual(['b']);
    });
});
