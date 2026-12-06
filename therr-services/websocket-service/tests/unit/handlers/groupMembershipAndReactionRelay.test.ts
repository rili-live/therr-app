import { expect } from 'chai';
import sinon from 'sinon';
import { SocketServerActionTypes, SOCKET_MIDDLEWARE_ACTION } from 'therr-js-utilities/constants';
import * as restRequestModule from '../../../src/utilities/restRequest';
import redisHelper from '../../../src/utilities/redisHelper';
import { joinRoom } from '../../../src/handlers/rooms';
import { relayDirectMessageReaction } from '../../../src/handlers/messages';

const token = { id: 'reactor-id', userName: 'reactor' };
const habitsConfig = { headers: { 'x-brand-variation': 'habits' } } as any;

const flush = () => new Promise((resolve) => { setImmediate(resolve); });

const httpError = (status: number) => Object.assign(new Error(`Request failed with status code ${status}`), { response: { status } });

describe('joinRoom for a non-member (#3356)', () => {
    afterEach(() => {
        sinon.restore();
    });

    const buildSocket = () => {
        const broadcastEmit = sinon.spy();
        return {
            socket: {
                id: 'socket-1',
                rooms: new Set(),
                join: sinon.spy(),
                handshake: { query: { token: 'jwt' } },
                emit: sinon.spy(),
                broadcast: { to: sinon.stub().returns({ emit: broadcastEmit }) },
            } as any,
            broadcastEmit,
        };
    };

    it('joins the room to read, gets JOINED_ROOM without an announcement, and nothing is broadcast', async () => {
        sinon.stub(restRequestModule, 'default').rejects(httpError(403));
        const { socket, broadcastEmit } = buildSocket();

        joinRoom(habitsConfig, socket, {
            roomId: 'forum-1', roomName: 'Walkers', userId: 'u', userName: 'u', userImgSrc: '',
        }, token);
        await flush();

        expect(socket.join.calledWith('habits:FORUM:forum-1')).to.be.eq(true);
        expect(socket.emit.calledOnce).to.be.eq(true);
        const [type, action] = socket.emit.args[0];
        expect(type).to.equal(SOCKET_MIDDLEWARE_ACTION);
        expect(action.type).to.equal(SocketServerActionTypes.JOINED_ROOM);
        expect(action.data.roomId).to.equal('forum-1');
        expect(action.data).to.not.have.property('message');
        expect(broadcastEmit.called).to.be.eq(false);
    });

    it('a member still gets the announcement, echoed and broadcast', async () => {
        sinon.stub(restRequestModule, 'default').resolves({ data: { id: 'msg-1' } } as any);
        const { socket, broadcastEmit } = buildSocket();

        joinRoom(habitsConfig, socket, {
            roomId: 'forum-1', roomName: 'Walkers', userId: 'u', userName: 'u', userImgSrc: '',
        }, token);
        await flush();

        expect(socket.emit.args[0][1].data.message.id).to.equal('msg-1');
        expect(broadcastEmit.calledOnce).to.be.eq(true);
    });
});

describe('relayDirectMessageReaction (#3352)', () => {
    afterEach(() => {
        sinon.restore();
    });

    const stored = {
        directMessageId: 'dm-1',
        fromUserId: 'reactor-id',
        toUserId: 'recipient-id',
        reactions: [{ userId: 'reactor-id', emoji: '🔥' }],
    };

    const buildSocket = (remoteSockets: any[]) => {
        const inStub = sinon.stub().returns({ fetchSockets: sinon.stub().resolves(remoteSockets) });
        return {
            socket: {
                id: 'reactor-socket',
                handshake: { query: { token: 'jwt' } },
                emit: sinon.spy(),
                nsp: { in: inStub },
            } as any,
            inStub,
        };
    };

    const remote = (brandVariation?: string) => ({ handshake: { query: { brandVariation } }, emit: sinon.spy() });

    it('reads the stored reactions as the caller and sends them only to the other participant on the same brand', async () => {
        const rest = sinon.stub(restRequestModule, 'default').resolves({ data: stored } as any);
        sinon.stub(redisHelper, 'getUserById').resolves({ socketId: 'recipient-socket', user: {} });
        const sameBrand = remote('habits');
        const otherBrand = remote('therr');
        const { socket, inStub } = buildSocket([sameBrand, otherBrand]);

        // A client-supplied reactions list is ignored: only the id is used.
        await relayDirectMessageReaction(habitsConfig, socket, { directMessageId: 'dm-1', reactions: [{ userId: 'x', emoji: '💩' }] }, token);

        expect(rest.args[0][1].method).to.equal('get');
        expect(rest.args[0][1].url).to.match(/\/direct-messages\/dm-1\/reactions$/);
        expect(inStub.calledWith('recipient-socket')).to.be.eq(true);
        expect(otherBrand.emit.called).to.be.eq(false);
        const [type, action] = sameBrand.emit.args[0];
        expect(type).to.equal(SOCKET_MIDDLEWARE_ACTION);
        expect(action).to.deep.equal({
            type: SocketServerActionTypes.DIRECT_MESSAGE_REACTIONS_UPDATED,
            data: { contextUserId: 'reactor-id', directMessageId: 'dm-1', reactions: stored.reactions },
        });
    });

    it('relays to the sender when the recipient of the message is the one reacting', async () => {
        sinon.stub(restRequestModule, 'default').resolves({
            data: { ...stored, fromUserId: 'sender-id', toUserId: 'reactor-id' },
        } as any);
        const lookup = sinon.stub(redisHelper, 'getUserById').resolves(null);
        const { socket } = buildSocket([]);

        await relayDirectMessageReaction(habitsConfig, socket, { directMessageId: 'dm-1' }, token);

        expect(lookup.calledWith('sender-id')).to.be.eq(true);
    });

    it('sends nothing when the caller is not in the thread (404)', async () => {
        sinon.stub(restRequestModule, 'default').rejects(httpError(404));
        const lookup = sinon.stub(redisHelper, 'getUserById').resolves({ socketId: 's' });
        const { socket, inStub } = buildSocket([remote('habits')]);

        await relayDirectMessageReaction(habitsConfig, socket, { directMessageId: 'dm-1' }, token);

        expect(lookup.called).to.be.eq(false);
        expect(inStub.called).to.be.eq(false);
    });

    it('sends nothing when the other participant is offline', async () => {
        sinon.stub(restRequestModule, 'default').resolves({ data: stored } as any);
        sinon.stub(redisHelper, 'getUserById').resolves(null);
        const { socket, inStub } = buildSocket([]);

        await relayDirectMessageReaction(habitsConfig, socket, { directMessageId: 'dm-1' }, token);

        expect(inStub.called).to.be.eq(false);
    });

    it('does nothing without a message id', async () => {
        const rest = sinon.stub(restRequestModule, 'default').resolves({ data: stored } as any);
        const { socket } = buildSocket([]);

        await relayDirectMessageReaction(habitsConfig, socket, {}, token);

        expect(rest.called).to.be.eq(false);
    });
});
