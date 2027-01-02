import { expect } from 'chai';
import sinon from 'sinon';
import { Notifications, SOCKET_MIDDLEWARE_ACTION } from 'therr-js-utilities/constants';
import * as restRequestModule from '../../../src/utilities/restRequest';
import redisHelper from '../../../src/utilities/redisHelper';
import { sendDirectMessage, sendForumMessage } from '../../../src/handlers/messages';

// #3349: the socket path takes the sender from the decoded token. A client that puts another
// user's id and name in its action payload is still stored, echoed and notified as itself.
const token = { id: 'caller-id', userName: 'caller' };
const forged = { userId: 'victim-id', userName: 'victim' };

const flush = () => new Promise((resolve) => { setImmediate(resolve); });

const buildSocket = () => {
    const broadcastEmit = sinon.spy();
    const recipientEmit = sinon.spy();
    return {
        socket: {
            id: 'socket-1',
            handshake: { query: { token: 'jwt' } },
            emit: sinon.spy(),
            broadcast: { to: sinon.stub().returns({ emit: broadcastEmit }) },
            nsp: { in: sinon.stub().returns({ fetchSockets: sinon.stub().resolves([{ handshake: { query: {} }, emit: recipientEmit }]) }) },
        } as any,
        broadcastEmit,
        recipientEmit,
    };
};

const internalConfig = { headers: { 'x-brand-variation': 'therr' } } as any;

describe('Socket message sender identity (#3349)', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('sendDirectMessage sends the token user, never the payload\'s userId, and echoes the token user to the recipient', async () => {
        const rest = sinon.stub(restRequestModule, 'default').resolves({ data: { id: 'dm-1', createdAt: new Date().toISOString() } } as any);
        sinon.stub(redisHelper, 'getUserById').resolves({ socketId: 'recipient-socket', user: {} });
        const { socket, recipientEmit } = buildSocket();

        await sendDirectMessage(internalConfig, socket, {
            ...forged, message: 'hi', to: { id: 'recipient-id', socketId: 'recipient-socket' },
        }, token);

        expect(rest.args[0][1].data).to.not.have.property('fromUserId');
        const [type, action] = recipientEmit.args[0];
        expect(type).to.equal(SOCKET_MIDDLEWARE_ACTION);
        expect(action.data.contextUserId).to.equal('caller-id');
        expect(action.data.message.fromUserId).to.equal('caller-id');
        expect(action.data.message.fromUserName).to.equal('caller');
    });

    it('sendDirectMessage names the token user in the offline recipient\'s notification', async () => {
        const rest = sinon.stub(restRequestModule, 'default').resolves({ data: { id: 'dm-1' } } as any);
        const throttle = sinon.stub(redisHelper, 'throttleDmNotifications').resolves(true);
        sinon.stub(redisHelper, 'getUserById').resolves(null);
        const { socket } = buildSocket();

        await sendDirectMessage(internalConfig, socket, {
            ...forged, message: 'hi', to: { id: 'recipient-id', socketId: null },
        }, token);
        await flush();

        expect(throttle.calledOnceWith('recipient-id', 'caller-id')).to.be.eq(true);
        const notification = rest.args[1][1].data;
        expect(notification.type).to.equal(Notifications.Types.NEW_DM_RECEIVED);
        expect(notification.messageParams).to.deep.equal({ userId: 'caller-id', userName: 'caller' });
        expect(notification.fromUserName).to.equal('caller');
    });

    it('sendForumMessage sends the token user, never the payload\'s userId, and broadcasts the token user\'s name', async () => {
        const rest = sinon.stub(restRequestModule, 'default').resolves({ data: { id: 'fm-1' } } as any);
        const { socket, broadcastEmit } = buildSocket();

        sendForumMessage(internalConfig, socket, {
            ...forged, message: 'hello group', roomId: 'forum-1', roomName: 'Group',
        }, token);
        await flush();

        expect(rest.args[0][1].data).to.not.have.property('fromUserId');
        expect(broadcastEmit.args[0][1].data.message.fromUserName).to.equal('caller');
        expect(broadcastEmit.args[0][1].data.message.fromUserId).to.equal('caller-id'); // #3856
        expect(rest.args[1][1].data.excludedMembers).to.deep.equal(['caller-id']);
    });

    it('sendForumMessage sends the stored message id to the sender and the room, so a loaded page can be matched to it', async () => {
        sinon.stub(restRequestModule, 'default').resolves({ data: { id: 'fm-1' } } as any);
        const { socket, broadcastEmit } = buildSocket();

        sendForumMessage(internalConfig, socket, {
            ...forged, message: 'hello group', roomId: 'forum-1', roomName: 'Group',
        }, token);
        await flush();

        [socket.emit.args[0][1], broadcastEmit.args[0][1]].forEach((action) => {
            expect(action.data.message.id).to.equal('fm-1');
            expect(action.data.message.key).to.equal('fm-1');
        });
    });
});
