import { expect } from 'chai';
import sinon from 'sinon';
import { Notifications, SocketServerActionTypes, SOCKET_MIDDLEWARE_ACTION } from 'therr-js-utilities/constants';
import * as restRequestModule from '../../../src/utilities/restRequest';
import redisHelper from '../../../src/utilities/redisHelper';
import { sendDirectMessage } from '../../../src/handlers/messages';

// Whether the recipient is online is decided from the server's own session and open sockets. The
// `to.socketId` in the payload is the sender's last known value, so it is often missing or stale.
const token = { id: 'sender-id', userName: 'sender' };
const habitsConfig = { headers: { 'x-brand-variation': 'habits' } } as any;

const flush = () => new Promise((resolve) => { setImmediate(resolve); });

const remote = (brandVariation: string, userId = 'recipient-id') => ({
    handshake: { query: { brandVariation } },
    data: { decodedToken: { id: userId } },
    emit: sinon.spy(),
});

const buildSocket = (openSockets: { [socketId: string]: any }) => ({
    id: 'sender-socket',
    handshake: { query: { token: 'jwt' } },
    emit: sinon.spy(),
    nsp: {
        in: sinon.stub().callsFake((socketId: string) => ({
            fetchSockets: () => Promise.resolve(openSockets[socketId] ? [openSockets[socketId]] : []),
        })),
    },
} as any);

describe('sendDirectMessage delivery', () => {
    let rest: sinon.SinonStub;

    const send = async (socket: any, socketId?: any) => {
        await sendDirectMessage(habitsConfig, socket, { message: 'hi', to: { id: 'recipient-id', socketId } }, token);
        await flush();
    };
    const storedMessage = () => rest.args[0][1].data;
    const notifications = () => rest.args.slice(1).map(([, config]) => config.data);

    beforeEach(() => {
        rest = sinon.stub(restRequestModule, 'default').resolves({ data: { id: 'dm-1', createdAt: '2026-12-22T12:00:00.000Z' } } as any);
        sinon.stub(redisHelper, 'throttleDmNotifications').resolves(true);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('notifies a recipient whose app has closed, although the sender still holds their old socket id', async () => {
        sinon.stub(redisHelper, 'getUserById').resolves({ socketId: 'closed-socket', user: {} });

        await send(buildSocket({}), 'closed-socket');

        expect(storedMessage().isUnread).to.be.eq(true);
        expect(notifications()).to.have.lengthOf(1);
        expect(notifications()[0].type).to.equal(Notifications.Types.NEW_DM_RECEIVED);
        expect(notifications()[0].shouldSendPushNotification).to.be.eq(true);
    });

    it('shows both people the text as stored, not as typed', async () => {
        rest.resolves({ data: { id: 'dm-1', message: '**' } } as any);
        sinon.stub(redisHelper, 'getUserById').resolves({ socketId: 'open-socket', user: {} });
        const recipient = remote('habits');
        const socket = buildSocket({ 'open-socket': recipient });

        await send(socket);

        expect(recipient.emit.args[0][1].data.message.text).to.equal('**');
        expect(socket.emit.args[0][1].data.message.text).to.equal('**');
    });

    it('delivers live, and still notifies, when the sender\'s app did not know the recipient was online', async () => {
        sinon.stub(redisHelper, 'getUserById').resolves({ socketId: 'open-socket', user: {} });
        const recipient = remote('habits');

        await send(buildSocket({ 'open-socket': recipient }));

        const [type, action] = recipient.emit.args[0];
        expect(type).to.equal(SOCKET_MIDDLEWARE_ACTION);
        expect(action.type).to.equal(SocketServerActionTypes.SEND_DIRECT_MESSAGE);
        expect(action.data.contextUserId).to.equal('sender-id');
        expect(action.data.message.text).to.equal('hi');
        expect(storedMessage().isUnread).to.be.eq(true);
        expect(notifications()).to.have.lengthOf(1);
    });

    it('delivers live once, without a notification, when both sides agree the recipient is online', async () => {
        sinon.stub(redisHelper, 'getUserById').resolves({ socketId: 'new-socket', user: {} });
        const recipient = remote('habits');

        await send(buildSocket({ 'new-socket': recipient }), 'old-socket');

        expect(recipient.emit.calledOnce).to.be.eq(true);
        expect(storedMessage().isUnread).to.be.eq(false);
        expect(notifications()).to.have.lengthOf(0);
    });

    it('delivers live, and still notifies, when the session only moved there because the phone app closed', async () => {
        sinon.stub(redisHelper, 'getUserById').resolves({ socketId: 'browser-socket', user: { isHandedOver: true } });
        const recipient = remote('habits');

        await send(buildSocket({ 'browser-socket': recipient }), 'closed-phone-socket');

        expect(recipient.emit.calledOnce).to.be.eq(true);
        expect(storedMessage().isUnread).to.be.eq(true);
        expect(notifications()).to.have.lengthOf(1);
        expect(notifications()[0].shouldSendPushNotification).to.be.eq(true);
    });

    it('falls back to the sender\'s socket id when the session expired but that socket is still open', async () => {
        sinon.stub(redisHelper, 'getUserById').resolves(null);
        const recipient = remote('habits');

        await send(buildSocket({ 'open-socket': recipient }), 'open-socket');

        expect(recipient.emit.calledOnce).to.be.eq(true);
        expect(notifications()).to.have.lengthOf(0);
    });

    it('never delivers to a socket that did not authenticate as the recipient', async () => {
        sinon.stub(redisHelper, 'getUserById').resolves(null);
        const stranger = remote('habits', 'someone-else');

        await send(buildSocket({ 'stranger-socket': stranger }), 'stranger-socket');

        expect(stranger.emit.called).to.be.eq(false);
        expect(notifications()).to.have.lengthOf(1);
    });

    it('notifies instead of delivering when the recipient is only online in another brand\'s app', async () => {
        sinon.stub(redisHelper, 'getUserById').resolves({ socketId: 'therr-socket', user: {} });
        const recipient = remote('therr');

        await send(buildSocket({ 'therr-socket': recipient }), 'therr-socket');

        expect(recipient.emit.called).to.be.eq(false);
        expect(notifications()).to.have.lengthOf(1);
    });

    it('still stores and notifies when the session lookup fails', async () => {
        sinon.stub(redisHelper, 'getUserById').rejects(new Error('redis down'));
        const socket = buildSocket({});

        await send(socket, 'open-socket');

        expect(storedMessage().message).to.equal('hi');
        expect(socket.emit.args[0][1].data.message.id).to.equal('dm-1');
        expect(notifications()).to.have.lengthOf(1);
    });
});
