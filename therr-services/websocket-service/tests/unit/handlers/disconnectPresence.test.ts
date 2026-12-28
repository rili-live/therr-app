import { expect } from 'chai';
import sinon from 'sinon';
import { SocketServerActionTypes } from 'therr-js-utilities/constants';
import * as notifyConnectionsModule from '../../../src/utilities/notify-connections';
import redisSessions from '../../../src/store/redisSessions';
import { markAwayOnDisconnect } from '../../../src/handlers/auth';

const internalConfig = { headers: {} } as any;
const socket = {
    id: 'socket-old',
    data: { decodedToken: { id: 'user-1' }, verifiedUserId: 'user-1' },
    leave: () => undefined,
    nsp: { in: () => ({ fetchSockets: async () => [] }) },
} as any;

describe('markAwayOnDisconnect (#3690)', () => {
    let notify: sinon.SinonStub;
    let updateStatus: sinon.SinonStub;

    beforeEach(() => {
        notify = sinon.stub(notifyConnectionsModule, 'default').resolves();
        updateStatus = sinon.stub(redisSessions, 'updateStatus').resolves();
        sinon.stub(redisSessions, 'getUserById').resolves({ user: { id: 'user-1' }, socketId: 'socket-old' });
    });

    afterEach(() => {
        sinon.restore();
    });

    it('marks the person as away when the socket their session is on closes', async () => {
        const user = { id: 'user-1', socketId: 'socket-old', status: 'active' };
        sinon.stub(redisSessions, 'getUserBySocketId').resolves(user);

        await markAwayOnDisconnect(internalConfig, socket);

        expect(updateStatus.calledOnceWithExactly(user, 'away')).to.equal(true);
        expect(notify.calledOnce).to.equal(true);
        expect(notify.firstCall.args[2].status).to.equal('away');
        expect(notify.firstCall.args[3]).to.equal(SocketServerActionTypes.ACTIVE_CONNECTION_DISCONNECTED);
    });

    it('leaves them online when they are already back on a newer socket', async () => {
        sinon.stub(redisSessions, 'getUserBySocketId').resolves({ id: 'user-1', socketId: 'socket-new', status: 'active' });

        await markAwayOnDisconnect(internalConfig, socket);

        expect(updateStatus.called).to.equal(false);
        expect(notify.called).to.equal(false);
    });

    it('leaves them online when they come back while their other devices are looked up', async () => {
        const getUserBySocketId = sinon.stub(redisSessions, 'getUserBySocketId');
        getUserBySocketId.onFirstCall().resolves({ id: 'user-1', socketId: 'socket-old', status: 'active' });
        getUserBySocketId.onSecondCall().resolves({ id: 'user-1', socketId: 'socket-new', status: 'active' });

        await markAwayOnDisconnect(internalConfig, socket);

        expect(updateStatus.called).to.equal(false);
        expect(notify.called).to.equal(false);
    });

    it('does nothing for a socket that never had a session', async () => {
        sinon.stub(redisSessions, 'getUserBySocketId').resolves(null);

        await markAwayOnDisconnect(internalConfig, socket);

        expect(updateStatus.called).to.equal(false);
        expect(notify.called).to.equal(false);
    });

    it('does not reject when Redis fails', async () => {
        sinon.stub(redisSessions, 'getUserBySocketId').rejects(new Error('Connection is closed'));

        await markAwayOnDisconnect(internalConfig, socket);

        expect(notify.called).to.equal(false);
    });

    it('still tells the connections, and does not reject, when the status cannot be stored', async () => {
        sinon.stub(redisSessions, 'getUserBySocketId').resolves({ id: 'user-1', socketId: 'socket-old', status: 'active' });
        updateStatus.rejects(new Error('Connection is closed'));

        await markAwayOnDisconnect(internalConfig, socket);

        expect(notify.calledOnce).to.equal(true);
    });
});
