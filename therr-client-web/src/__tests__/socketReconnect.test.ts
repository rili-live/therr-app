/**
 * @jest-environment jsdom
 */
import { SOCKET_MIDDLEWARE_ACTION, SocketClientActionTypes } from 'therr-js-utilities/constants';
import { reconnectSocketWithToken, socketIO } from '../socket-io-middleware';

jest.mock('socket.io-client', () => ({
    __esModule: true,
    default: () => {
        const { EventEmitter } = jest.requireActual('events');
        const socket: any = new EventEmitter();
        socket.io = { opts: { query: { token: 'expired' } } };
        socket.connected = false;
        socket.emit = jest.fn();
        socket.connect = jest.fn();
        socket.disconnect = jest.fn();
        return socket;
    },
}));
jest.mock('../../../global-config', () => ({ test: { baseSocketUrl: 'https://ws.example.com', socket: { clientPath: '/socketio' } } }));

const socket = socketIO as any;
const announceConnected = () => socket.listeners('connect').forEach((listener: any) => listener());

describe('reconnectSocketWithToken', () => {
    beforeEach(() => jest.clearAllMocks());

    it('closes the old connection, opens one with the new token and registers the session on it (#3695)', () => {
        const user = { details: { id: 'me', userName: 'me', idToken: 'new' }, settings: { locale: 'es' } };
        socket.connect.mockImplementation(() => expect(socket.io.opts.query.token).toBe('new'));

        reconnectSocketWithToken(user);

        expect(socket.disconnect.mock.invocationCallOrder[0]).toBeLessThan(socket.connect.mock.invocationCallOrder[0]);
        expect(socket.emit).not.toHaveBeenCalled();
        announceConnected();
        expect(socket.emit).toHaveBeenCalledWith(SOCKET_MIDDLEWARE_ACTION, { type: SocketClientActionTypes.UPDATE_SESSION, data: user });
    });

    it('leaves the socket alone when nobody is signed in', () => {
        reconnectSocketWithToken({ details: { id: 'me' }, settings: {} });

        expect(socket.disconnect).not.toHaveBeenCalled();
        expect(socket.connect).not.toHaveBeenCalled();
    });
});
