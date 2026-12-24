/**
 * @jest-environment node
 */
import { io } from 'socket.io-client';
import { Server } from 'socket.io';
import { SocketServerActionTypes } from 'therr-js-utilities/constants';
import subscribeToRoomRejoin from '../subscribeToRoomRejoin';

const ROOM = { roomId: 'group-1', roomName: 'Walkers' };

// A real server and client, because when `connect` fires is the library's choice.
describe('subscribeToRoomRejoin', () => {
    let server: any;
    let socket: any;
    let room: any;
    let joinForum: jest.Mock;
    let onRejoined: jest.Mock;
    let unsubscribe: () => void;

    beforeEach(() => {
        server = new Server(0, { transports: ['websocket'] } as any);
        socket = io(`http://localhost:${server.httpServer.address().port}`, {
            autoConnect: false,
            transports: ['websocket'],
            reconnectionDelay: 10,
        });
        room = undefined;
        joinForum = jest.fn((data) => socket.emit('action', data));
        onRejoined = jest.fn();
        unsubscribe = subscribeToRoomRejoin(socket, { getRoom: () => room, joinForum, onRejoined });
    });

    afterEach(async () => {
        socket.disconnect();
        await new Promise((resolve) => { server.close(resolve); });
    });

    /** Resolves with the server's side of the next connection, once the client knows of it too. */
    const nextConnection = async () => {
        const [connection] = await Promise.all([
            new Promise<any>((resolve) => { server.once('connection', resolve); }),
            new Promise<void>((resolve) => { socket.once('connect', () => resolve()); }),
        ]);
        return connection;
    };

    const open = () => {
        const connection = nextConnection();
        socket.connect();
        return connection;
    };

    it('asks for nothing until the screen has joined a room', async () => {
        await open();

        expect(joinForum).not.toHaveBeenCalled();
    });

    it('rejoins on the new connection after a drop, and loads once the server has let it in', async () => {
        const first = await open();
        room = ROOM;

        const second = nextConnection();
        first.conn.close();
        const connection = await second;
        const received = await new Promise((resolve) => { connection.once('action', resolve); });

        expect(received).toEqual({ ...ROOM, isRejoin: true });
        expect(onRejoined).not.toHaveBeenCalled();

        const answered = new Promise<void>((resolve) => { socket.on('done', () => resolve()); });
        // An ordinary join, and a rejoin of a room this screen no longer shows, are not for it
        connection.emit('action', { type: SocketServerActionTypes.JOINED_ROOM, data: { roomId: ROOM.roomId } });
        connection.emit('action', { type: SocketServerActionTypes.JOINED_ROOM, data: { roomId: 'other', isRejoin: true } });
        connection.emit('action', { type: SocketServerActionTypes.JOINED_ROOM, data: { roomId: ROOM.roomId, isRejoin: true } });
        connection.emit('done');
        await answered;

        expect(onRejoined).toHaveBeenCalledTimes(1);
    });

    it('rejoins when the socket is closed and opened by hand, as a refreshed token does', async () => {
        await open();
        room = ROOM;

        socket.disconnect();
        await open();

        expect(joinForum).toHaveBeenCalledTimes(1);
    });

    it('stops once unsubscribed', async () => {
        room = ROOM;
        unsubscribe();
        await open();

        expect(joinForum).not.toHaveBeenCalled();
        expect(socket.listeners('action')).toHaveLength(0);
    });
});
