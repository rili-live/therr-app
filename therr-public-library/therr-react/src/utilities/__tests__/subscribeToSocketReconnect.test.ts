/**
 * @jest-environment node
 */
import { io } from 'socket.io-client';
import { Server } from 'socket.io';
import subscribeToSocketReconnect from '../subscribeToSocketReconnect';

// A real server and client: which object emits `reconnect` is the library's choice, so a mock proves nothing.
describe('subscribeToSocketReconnect', () => {
    let server: any;
    let socket: any;

    beforeEach(() => {
        server = new Server(0, { transports: ['websocket'] } as any);
        socket = io(`http://localhost:${server.httpServer.address().port}`, {
            autoConnect: false,
            transports: ['websocket'],
            reconnectionDelay: 10,
        });
    });

    afterEach(async () => {
        socket.disconnect();
        await new Promise((resolve) => { server.close(resolve); });
    });

    /** Resolves with the server's side of the next connection. */
    const nextConnection = () => new Promise<any>((resolve) => { server.once('connection', resolve); });

    it('runs both handlers when a dropped connection comes back, and what they send arrives on it', async () => {
        const calls: string[] = [];
        subscribeToSocketReconnect(socket, {
            onAttempt: () => {
                calls.push('attempt');
                socket.io.opts.query = { token: 'refreshed' };
            },
            onReconnect: () => {
                calls.push('reconnect');
                socket.emit('action', 'UPDATE_SESSION');
            },
        });

        const first = nextConnection();
        socket.connect();
        const firstConnection = await first;
        expect(calls).toEqual([]);

        const second = nextConnection();
        firstConnection.conn.close();
        const secondConnection = await second;
        const received = await new Promise((resolve) => { secondConnection.once('action', resolve); });

        expect(calls).toEqual(['attempt', 'reconnect']);
        expect(received).toBe('UPDATE_SESSION');
        expect(secondConnection.handshake.query.token).toBe('refreshed');
    });

    it('stops listening once unsubscribed', () => {
        const unsubscribe = subscribeToSocketReconnect(socket, { onAttempt: jest.fn(), onReconnect: jest.fn() });
        const countBefore = socket.io.listeners('reconnect').length;

        unsubscribe();

        expect(countBefore).toBe(1);
        expect(socket.io.listeners('reconnect')).toHaveLength(0);
        expect(socket.io.listeners('reconnect_attempt')).toHaveLength(0);
    });
});
