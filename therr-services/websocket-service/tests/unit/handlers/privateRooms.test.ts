import { expect } from 'chai';
import sinon from 'sinon';
import { SocketServerActionTypes } from 'therr-js-utilities/constants';
import * as restRequestModule from '../../../src/utilities/restRequest';
import { joinRoom, leaveRoom } from '../../../src/handlers/rooms';
import getSocketRoomsList from '../../../src/utilities/get-socket-rooms-list';

const token = { id: 'viewer-id', userName: 'viewer' };
const config = { headers: { 'x-brand-variation': 'habits' } } as any;
const room = {
    roomId: 'forum-1', roomName: 'Walkers', userId: 'u', userName: 'u', userImgSrc: '',
};
const ROOM_KEY = 'habits:FORUM:forum-1';

const flush = () => new Promise((resolve) => { setImmediate(resolve); });

const buildSocket = () => {
    const rooms = new Set<string>();
    return {
        id: 'socket-1',
        connected: true,
        rooms,
        join: sinon.spy((key: string) => rooms.add(key)),
        leave: sinon.spy((key: string) => rooms.delete(key)),
        emit: sinon.spy(),
        broadcast: { to: sinon.stub().returns({ emit: sinon.spy() }) },
    } as any;
};

const refusal = (data?: any) => Object.assign(new Error('403'), { response: { status: 403, data } });

describe('joinRoom and private groups', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('names who joined and who left by the token, so that people who blocked them can leave it out (#3856)', async () => {
        sinon.stub(restRequestModule, 'default').resolves({ data: { id: 'announcement-1' } } as any);
        const socket = buildSocket();
        const broadcastEmit = sinon.spy();
        socket.broadcast.to.returns({ emit: broadcastEmit });

        joinRoom(config, socket, room, token);
        await flush();
        // The token can have expired by the time they leave
        leaveRoom(config, socket, room, undefined);

        expect(broadcastEmit.args.map(([, action]) => action.type))
            .to.deep.equal([SocketServerActionTypes.OTHER_JOINED_ROOM, SocketServerActionTypes.LEFT_ROOM]);
        expect(broadcastEmit.args.map(([, action]) => action.data.message.fromUserId)).to.deep.equal(['viewer-id', 'viewer-id']);
    });

    it('keeps someone who may not read the group out of the live room', async () => {
        sinon.stub(restRequestModule, 'default').rejects(refusal({ canRead: false }));
        const socket = buildSocket();

        joinRoom(config, socket, room, token);
        await flush();

        expect(socket.join.called).to.be.eq(false);
        // Still told the room changed, so their client stops showing the previous room
        expect(socket.emit.args[0][1].type).to.equal(SocketServerActionTypes.JOINED_ROOM);
    });

    it('lets a non-member read a public group along, and is never in the room before the answer', async () => {
        sinon.stub(restRequestModule, 'default').rejects(refusal({ canRead: true }));
        const socket = buildSocket();

        joinRoom(config, socket, room, token);
        expect(socket.join.called).to.be.eq(false);
        await flush();

        expect(socket.rooms.has(ROOM_KEY)).to.be.eq(true);
    });

    it('stays out when membership cannot be checked, and can try again', async () => {
        const rest = sinon.stub(restRequestModule, 'default');
        // A timeout is not retried by itself: that request may still succeed and announce the join
        rest.onFirstCall().rejects(Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }));
        rest.onSecondCall().resolves({ data: { id: 'msg-1' } } as any);
        const socket = buildSocket();

        joinRoom(config, socket, room, token);
        await flush();
        expect(socket.join.called).to.be.eq(false);

        joinRoom(config, socket, room, token);
        await flush();
        expect(socket.rooms.has(ROOM_KEY)).to.be.eq(true);
    });

    it('tries once more when the service fails, unless the user has left by then', async () => {
        const clock = sinon.useFakeTimers({ toFake: ['setTimeout'] });
        const rest = sinon.stub(restRequestModule, 'default');
        rest.onFirstCall().rejects(Object.assign(new Error('500'), { response: { status: 500 } }));
        rest.onSecondCall().resolves({ data: { id: 'msg-1' } } as any);
        rest.onThirdCall().rejects(new Error('ECONNREFUSED'));
        const socket = buildSocket();

        joinRoom(config, socket, room, token);
        await flush();
        await clock.tickAsync(1000);
        await flush();
        expect(socket.rooms.has(ROOM_KEY)).to.be.eq(true);
        expect(rest.args[0][1].timeout).to.be.greaterThan(0);

        const other = buildSocket();
        joinRoom(config, other, room, token);
        await flush();
        leaveRoom(config, other, room, token);
        await clock.tickAsync(1000);
        await flush();
        expect(rest.callCount).to.equal(3);
        expect(other.join.called).to.be.eq(false);
    });

    it('announces once when asked twice, and does not join after the user has left', async () => {
        const rest = sinon.stub(restRequestModule, 'default').resolves({ data: { id: 'msg-1' } } as any);
        const socket = buildSocket();

        joinRoom(config, socket, room, token);
        joinRoom(config, socket, room, token);
        leaveRoom(config, socket, room, token);
        await flush();

        expect(rest.calledOnce).to.be.eq(true);
        expect(socket.join.called).to.be.eq(false);
    });
});

describe('joinRoom after a dropped connection (#3692)', () => {
    const rejoin = { ...room, isRejoin: true };

    afterEach(() => {
        sinon.restore();
    });

    it('lets them back in without storing or announcing a join, and tells their client', async () => {
        const rest = sinon.stub(restRequestModule, 'default').resolves({ data: { results: [] } } as any);
        const socket = buildSocket();

        joinRoom(config, socket, rejoin, token);
        expect(socket.join.called).to.be.eq(false);
        await flush();

        expect(rest.args.map(([, request]) => request.method)).to.deep.equal(['get']);
        expect(rest.args[0][1].url).to.contain('/forums-messages/forum-1?');
        expect(socket.rooms.has(ROOM_KEY)).to.be.eq(true);
        expect(socket.broadcast.to.called).to.be.eq(false);
        expect(socket.emit.args).to.have.lengthOf(1);
        expect(socket.emit.args[0][1]).to.deep.equal({
            type: SocketServerActionTypes.JOINED_ROOM,
            data: { roomId: 'forum-1', isRejoin: true, userName: 'u' },
        });
    });

    it('keeps out someone who lost access while they were away', async () => {
        // The read route refuses without saying `canRead`
        sinon.stub(restRequestModule, 'default').rejects(refusal());
        const socket = buildSocket();

        joinRoom(config, socket, rejoin, token);
        await flush();

        expect(socket.join.called).to.be.eq(false);
        expect(socket.emit.args[0][1].data.isRejoin).to.be.eq(true);
    });

    it('keeps trying while messages-service restarts, timeouts included', async () => {
        const clock = sinon.useFakeTimers({ toFake: ['setTimeout'] });
        const rest = sinon.stub(restRequestModule, 'default');
        rest.onCall(0).rejects(Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }));
        rest.onCall(1).rejects(Object.assign(new Error('503'), { response: { status: 503 } }));
        rest.onCall(2).resolves({ data: { results: [] } } as any);
        const socket = buildSocket();

        joinRoom(config, socket, rejoin, token);
        await flush();
        await clock.tickAsync(1000);
        await flush();
        await clock.tickAsync(2000);
        await flush();

        expect(rest.callCount).to.equal(3);
        expect(socket.rooms.has(ROOM_KEY)).to.be.eq(true);
    });

    it('does not bring back someone who left before the answer', async () => {
        sinon.stub(restRequestModule, 'default').resolves({ data: { results: [] } } as any);
        const socket = buildSocket();

        joinRoom(config, socket, rejoin, token);
        leaveRoom(config, socket, room, token);
        socket.emit.resetHistory();
        await flush();

        expect(socket.join.called).to.be.eq(false);
        expect(socket.emit.called).to.be.eq(false);
    });
});

describe('getSocketRoomsList', () => {
    it('lists only the socket\'s own group rooms, without other sockets\' ids', async () => {
        const io: any = { in: () => ({ allSockets: () => Promise.resolve(new Set(['socket-1', 'socket-2'])) }) };
        const socket = buildSocket();
        socket.rooms.add('socket-1');
        socket.rooms.add(ROOM_KEY);

        expect(await getSocketRoomsList(io, socket)).to.deep.equal([{ roomKey: 'habits:forum-1', length: 2 }]);
    });
});
