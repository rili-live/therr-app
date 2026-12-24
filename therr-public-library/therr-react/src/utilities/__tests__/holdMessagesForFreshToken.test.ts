/**
 * @jest-environment node
 */
import jwt from 'jsonwebtoken';
import { applyMiddleware, legacy_createStore as createStore } from 'redux';
import { io } from 'socket.io-client';
import { Server } from 'socket.io';
import { SOCKET_MIDDLEWARE_ACTION, SocketClientActionTypes } from 'therr-js-utilities/constants';
import holdMessagesForFreshToken from '../holdMessagesForFreshToken';

// Not imported: its types bring in those of socket.io-client v1, which replace the real ones in the whole package
const createSocketIoMiddleware = require('redux-socket.io').default; // eslint-disable-line @typescript-eslint/no-var-requires

const SECRET = 'test';
// The server's clock stays right when a test moves the device's
const serverNow = Date.now;
const buildToken = (secondsLeft: number, jti: string, id = 'me') => jwt.sign({
    id, userName: 'Zoë ~ÿ', jti, exp: Math.floor(Date.now() / 1000) + secondsLeft,
}, SECRET);
const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const waitFor = async (isDone: () => boolean) => {
    for (let i = 0; i < 200 && !isDone(); i += 1) {
        await sleep(10); // eslint-disable-line no-await-in-loop
    }
    expect(isDone()).toBe(true);
};

const say = (message: string, type = SocketClientActionTypes.SEND_MESSAGE) => ({ type, data: { message } });

// A real server and client. The server refuses an expired token the way websocket-service does.
describe('holdMessagesForFreshToken', () => {
    let server: any;
    let socket: any;
    let store: any;
    let hold: ReturnType<typeof holdMessagesForFreshToken>;
    let received: string[];
    let refused: string[];
    let refresh: jest.Mock;

    const reopenWith = (token: string) => {
        socket.disconnect();
        socket.io.opts.query = { token };
        socket.connect();
    };

    const connectWith = async (token: string) => {
        socket.io.opts.query = { token };
        socket.connect();
        await waitFor(() => socket.connected);
    };

    /** As a lost network does: the client reconnects by itself. */
    const dropConnection = async () => {
        socket.io.engine.close();
        await waitFor(() => !socket.connected);
    };

    beforeEach(() => {
        received = [];
        refused = [];
        server = new Server(0, { transports: ['websocket'] } as any);
        server.on('connection', (connection: any) => connection.on(SOCKET_MIDDLEWARE_ACTION, (action: any) => {
            const text = action.data?.message || action.type;
            try {
                jwt.verify(connection.handshake.query.token, SECRET, { clockTimestamp: Math.floor(serverNow() / 1000) });
                received.push(text);
            } catch (err) {
                refused.push(text);
            }
        }));
        socket = io(`http://localhost:${server.httpServer.address().port}`, {
            autoConnect: false,
            transports: ['websocket'],
            reconnectionDelay: 50,
        });
        hold = holdMessagesForFreshToken(socket);
        refresh = jest.fn();
        hold.setRefreshToken(refresh);
        store = createStore((state = {}) => state, applyMiddleware(createSocketIoMiddleware(socket, 'CLIENT:', {
            eventName: SOCKET_MIDDLEWARE_ACTION,
            execute: hold.execute,
        })));
    });

    afterEach(async () => {
        socket.disconnect();
        await new Promise((resolve) => { server.close(resolve); });
    });

    it('sends a message straight away while the token is valid', async () => {
        await connectWith(buildToken(3600, 'valid'));

        store.dispatch(say('hello'));

        await waitFor(() => received.length === 1);
        expect(refresh).not.toHaveBeenCalled();
    });

    it('delivers messages written on an expired token once, in order, on the new connection', async () => {
        await connectWith(buildToken(-10, 'old'));

        store.dispatch(say('first'));
        store.dispatch(say('second', SocketClientActionTypes.SEND_DIRECT_MESSAGE));
        expect(refresh).toHaveBeenCalled();
        // The token is new, the socket is still opening
        reopenWith(buildToken(3600, 'new'));
        store.dispatch(say('third'));

        await waitFor(() => received.length === 3);
        await sleep(50);
        expect(received).toEqual(['first', 'second', 'third']);
        expect(refused).toEqual([]);

        reopenWith(buildToken(3600, 'newer'));
        await waitFor(() => socket.connected);
        await sleep(50);
        expect(received).toHaveLength(3);
    });

    it('holds only chat messages', async () => {
        await connectWith(buildToken(-10, 'old'));

        store.dispatch({ type: SocketClientActionTypes.UPDATE_NOTIFICATION });

        await waitFor(() => refused.length === 1);
        expect(refresh).not.toHaveBeenCalled();
    });

    it('asks again when the connection comes back before the refresh succeeded', async () => {
        await connectWith(buildToken(-10, 'old'));
        store.dispatch(say('offline'));
        refresh.mockClear();

        socket.disconnect();
        socket.connect();
        await waitFor(() => refresh.mock.calls.length === 1);
        expect(received).toEqual([]);

        reopenWith(buildToken(3600, 'new'));
        await waitFor(() => received.length === 1);
        expect(refused).toEqual([]);
    });

    it('never sends a held message after a logout', async () => {
        await connectWith(buildToken(-10, 'old'));
        store.dispatch(say('private'));

        store.dispatch({ type: SocketClientActionTypes.LOGOUT });
        reopenWith(buildToken(3600, 'someone-else'));
        store.dispatch(say('from the next person'));

        await waitFor(() => received.length === 1);
        await sleep(50);
        expect(received).toEqual(['from the next person']);
    });

    it('drops held messages when the new token belongs to someone else', async () => {
        await connectWith(buildToken(-10, 'old'));
        store.dispatch(say('from me'));

        reopenWith(buildToken(3600, 'new', 'someone-else'));
        await waitFor(() => socket.connected);
        store.dispatch(say('from them'));

        await waitFor(() => received.length === 1);
        await sleep(50);
        expect(received).toEqual(['from them']);
    });

    it('refreshes before sending what was written offline, when the token expired meanwhile', async () => {
        const now = Date.now();
        await connectWith(buildToken(600, 'old'));
        await dropConnection();
        store.dispatch(say('offline'));
        expect(refresh).not.toHaveBeenCalled();
        const clock = jest.spyOn(Date, 'now').mockImplementation(() => now + (900 * 1000));

        try {
            await waitFor(() => refresh.mock.calls.length === 1);
            expect(received).toEqual([]);
            reopenWith(buildToken(3600, 'new'));
            await waitFor(() => received.length === 1);
        } finally {
            clock.mockRestore();
        }
    });

    it('sends what was written offline once the connection is back', async () => {
        await connectWith(buildToken(3600, 'valid'));
        await dropConnection();
        store.dispatch(say('offline'));

        await waitFor(() => received.length === 1);
        expect(refresh).not.toHaveBeenCalled();
    });

    it('asks for a token when the server closed the socket, although the token has not expired', async () => {
        await connectWith(buildToken(3600, 'revoked'));
        socket.disconnect();

        store.dispatch(say('hello'));
        expect(refresh).toHaveBeenCalledTimes(1);

        reopenWith(buildToken(3600, 'new'));
        await waitFor(() => received.length === 1);
    });

    it('keeps asking for a token while a message waits, and stops once it is sent', async () => {
        const start = jest.spyOn(global, 'setInterval');
        const stop = jest.spyOn(global, 'clearInterval');
        await connectWith(buildToken(-10, 'old'));
        start.mockClear();
        store.dispatch(say('waiting'));
        const index = start.mock.calls.findIndex(([, ms]) => ms === 60 * 1000);
        refresh.mockClear();

        (start.mock.calls[index][0] as () => void)();
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(hold.isHolding()).toBe(true);

        reopenWith(buildToken(3600, 'new'));
        await waitFor(() => received.length === 1);
        expect(hold.isHolding()).toBe(false);
        expect(stop).toHaveBeenCalledWith(start.mock.results[index].value);
        start.mockRestore();
        stop.mockRestore();
    });

    it('stops holding when the clock on the device makes new tokens look expired', async () => {
        await connectWith(buildToken(3600, 'old'));
        const now = Date.now();
        const clock = jest.spyOn(Date, 'now').mockReturnValue(now + (24 * 60 * 60 * 1000));

        try {
            store.dispatch(say('first'));
            // Valid for the server, whose clock is right
            reopenWith(jwt.sign({ id: 'me', exp: Math.floor(now / 1000) + 3600 }, SECRET, { noTimestamp: true }));
            await waitFor(() => socket.connected);
            refresh.mockClear();
            store.dispatch(say('second'));
        } finally {
            clock.mockRestore();
        }

        expect(refresh).not.toHaveBeenCalled();
        await waitFor(() => received.length === 2);
        expect(received).toEqual(['first', 'second']);
    });

    it('leaves the decision to the server when nobody can refresh the token', async () => {
        const plainHold = holdMessagesForFreshToken(socket);
        const emit = jest.fn();
        socket.io.opts.query = { token: buildToken(-10, 'old') };

        plainHold.execute(say('hello'), emit, jest.fn());

        expect(emit).toHaveBeenCalledTimes(1);
    });
});
