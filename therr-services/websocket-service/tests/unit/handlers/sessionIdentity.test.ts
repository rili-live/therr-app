import { expect } from 'chai';
import sinon from 'sinon';
import { SocketServerActionTypes, SOCKET_MIDDLEWARE_ACTION } from 'therr-js-utilities/constants';
import jwt from 'jsonwebtoken';
import * as notifyConnectionsModule from '../../../src/utilities/notify-connections';
import redisSessions from '../../../src/store/redisSessions';
import tokenRevocation from '../../../src/store/tokenRevocation';
import { RedisHelper } from '../../../src/utilities/redisHelper';
import { login, logout } from '../../../src/handlers/auth';
import updateSession from '../../../src/handlers/sessions';

// A socket session is what routes other users' direct messages and presence updates to a socket.
// It used to be created for whatever user id the client's payload named, so a client could
// register its socket as someone else and be sent their messages.
const CONNECTION_IAT = 1_766_000_000;
const token = {
    id: 'caller-id', userName: 'caller', jti: 'jti-1', iat: CONNECTION_IAT,
};
const idTokenIssuedAt = (iat: number) => jwt.sign({ id: 'caller-id', iat }, 'any-secret');
const forged = {
    id: 'victim-id', userName: 'victim', firstName: 'Vic', lastName: 'Tim', idToken: 'x',
};

const flush = () => new Promise((resolve) => { setImmediate(resolve); });

const buildSocket = () => ({
    id: 'socket-1',
    handshake: { headers: { host: '10.0.0.1:7743' }, query: { token: 'jwt' } },
    emit: sinon.spy(),
}) as any;

const internalConfig = { headers: {} } as any;

describe('Socket session identity', () => {
    let notify: sinon.SinonStub;
    let getUserById: sinon.SinonStub;

    beforeEach(() => {
        notify = sinon.stub(notifyConnectionsModule, 'default').resolves();
        getUserById = sinon.stub(redisSessions, 'getUserById').resolves({ user: { id: 'caller-id' }, socketId: 'socket-1' });
    });

    afterEach(() => {
        sinon.restore();
    });

    it('login creates the session for the token user, never the payload\'s id', async () => {
        const createOrUpdate = sinon.stub(redisSessions, 'createOrUpdate').callsFake((args) => Promise.resolve(args));
        const socket = buildSocket();

        login(internalConfig, { appName: 'therrChat', socket, data: forged as any }, token);
        await flush();

        const session = createOrUpdate.args[0][0].data;
        expect(session.id).to.equal('caller-id');
        expect(session.userName).to.equal('caller');
        expect(session.socketId).to.equal('socket-1');
        // Connections are looked up and told about the token user, with the token's identity
        expect(notify.args[0][3]).to.equal(SocketServerActionTypes.ACTIVE_CONNECTION_LOGGED_IN);
        expect(notify.args[0][2].id).to.equal('caller-id');
        expect(notify.args[0][5]).to.equal(token);
    });

    it('login keeps the payload username when the token has none (SSO user before CreateProfile)', async () => {
        const createOrUpdate = sinon.stub(redisSessions, 'createOrUpdate').callsFake((args) => Promise.resolve(args));

        login(internalConfig, { appName: 'therrChat', socket: buildSocket(), data: { ...forged, userName: 'newname' } as any }, { id: 'caller-id' });
        await flush();

        expect(createOrUpdate.args[0][0].data.id).to.equal('caller-id');
        expect(createOrUpdate.args[0][0].data.userName).to.equal('newname');
    });

    it('update moves the token user\'s session, never the payload\'s', async () => {
        const update = sinon.stub(redisSessions, 'update').callsFake((args) => Promise.resolve(args));

        updateSession(internalConfig, {
            appName: 'therrChat',
            socket: buildSocket(),
            data: { details: forged as any, socketDetails: { session: { id: 'old-socket' } }, isAuthenticated: true },
        }, token);
        await flush();

        expect(update.args[0][0].data.id).to.equal('caller-id');
        expect(update.args[0][0].data.previousSocketId).to.equal('old-socket');
    });

    it('update tolerates a payload with no previous socket details', async () => {
        const update = sinon.stub(redisSessions, 'update').callsFake((args) => Promise.resolve(args));

        updateSession(internalConfig, {
            appName: 'therrChat',
            socket: buildSocket(),
            data: { details: forged as any, isAuthenticated: true } as any,
        }, token);
        await flush();

        expect(update.args[0][0].data.previousSocketId).to.be.eq(null);
    });

    it('logout without a valid token closes this socket\'s session but announces no one as logged out', async () => {
        const remove = sinon.stub(redisSessions, 'remove').resolves([]);
        const socket = buildSocket();

        logout(internalConfig, { socket, data: forged as any }, false);
        await flush();
        await flush();

        expect(notify.called).to.be.eq(false);
        expect(remove.calledOnceWith('socket-1')).to.be.eq(true);
        const types = socket.emit.args.filter(([event]) => event === SOCKET_MIDDLEWARE_ACTION).map(([, a]) => a.type);
        expect(types).to.include(SocketServerActionTypes.SESSION_CLOSED);
    });

    it('logout with a token announces the token user, never the payload\'s', async () => {
        sinon.stub(redisSessions, 'remove').resolves([]);

        logout(internalConfig, { socket: buildSocket(), data: { ...forged, id: 'caller-id' } as any }, token);
        await flush();

        expect(notify.args[0][2].id).to.equal('caller-id');
        expect(notify.args[0][2].userName).to.equal('caller');
        expect(notify.args[0][3]).to.equal(SocketServerActionTypes.ACTIVE_CONNECTION_LOGGED_OUT);
    });

    describe('logout and the device the session is on (#3812)', () => {
        const otherToken = { id: 'caller-id', jti: 'jti-2' };
        let isRevoked: sinon.SinonStub;

        beforeEach(() => {
            isRevoked = sinon.stub(tokenRevocation, 'isRevoked').resolves(false);
        });

        const sendLogout = async (otherSockets: any[] = [{ data: { decodedToken: otherToken } }]) => {
            const remove = sinon.stub(redisSessions, 'remove').resolves([]);
            const socket = buildSocket();
            const inRoom = sinon.stub();
            inRoom.withArgs('socket-2').returns({ fetchSockets: async () => otherSockets });
            socket.nsp = { in: inRoom };

            logout(internalConfig, { socket, data: { id: 'caller-id', idToken: idTokenIssuedAt(CONNECTION_IAT) } as any }, token);
            await flush();
            await flush();
            await flush();

            const types = socket.emit.args.map(([, action]) => action.type);
            return { remove, types };
        };

        it('announces nothing when the session is on another device, and still closes this one', async () => {
            getUserById.resolves({ user: { id: 'caller-id' }, socketId: 'socket-2' });

            const { remove, types } = await sendLogout();

            expect(getUserById.calledOnceWithExactly('caller-id')).to.equal(true);
            expect(notify.called).to.equal(false);
            expect(remove.calledOnceWithExactly('socket-1')).to.equal(true);
            expect(types).to.include(SocketServerActionTypes.SESSION_CLOSED);
            expect(types).to.include(SocketServerActionTypes.USER_LOGOUT_SUCCESS);
        });

        it('announces the logout and removes the other session when that device has disconnected', async () => {
            getUserById.resolves({ user: { id: 'caller-id' }, socketId: 'socket-2' });

            const { remove } = await sendLogout([]);

            expect(notify.calledOnce).to.equal(true);
            expect(remove.args).to.deep.equal([['socket-1'], ['socket-2']]);
        });

        it('announces the logout and removes the other session after "log out of all devices"', async () => {
            getUserById.resolves({ user: { id: 'caller-id' }, socketId: 'socket-2' });
            isRevoked.withArgs(otherToken).resolves(true);

            const { remove } = await sendLogout();

            expect(notify.calledOnce).to.equal(true);
            expect(remove.args).to.deep.equal([['socket-1'], ['socket-2']]);
        });

        it('announces the logout when the session has expired', async () => {
            getUserById.resolves(null);

            await sendLogout();

            expect(notify.calledOnce).to.equal(true);
        });

        it('announces the logout and closes the session when Redis cannot say where the session is', async () => {
            getUserById.rejects(new Error('Connection is closed'));

            const { remove, types } = await sendLogout();

            expect(notify.calledOnce).to.equal(true);
            expect(remove.calledOnceWithExactly('socket-1')).to.equal(true);
            expect(types).to.include(SocketServerActionTypes.SESSION_CLOSED);
        });
    });

    describe('RedisHelper.removeUser (#3812)', () => {
        const removeSocket = async (socketId: string, sessionSocketId: string) => {
            const pipeline = { del: sinon.stub(), exec: sinon.stub().resolves([]) };
            const get = sinon.stub();
            get.withArgs(`userSockets:${socketId}`).resolves('caller-id');
            get.withArgs('users:caller-id').resolves(JSON.stringify({ id: 'caller-id', socketId: sessionSocketId }));

            await new RedisHelper({ get, pipeline: () => pipeline } as any).removeUser(socketId);

            return pipeline.del.args.map(([key]) => key);
        };

        it('keeps the session when it is on another device', async () => {
            expect(await removeSocket('socket-1', 'socket-2')).to.deep.equal(['userSockets:socket-1']);
        });

        it('removes the session that is on this socket', async () => {
            expect(await removeSocket('socket-1', 'socket-1')).to.deep.equal(['users:caller-id', 'userSockets:socket-1']);
        });
    });

    describe('a logout held back by the client and sent on the next connection', () => {
        const sendLogout = async (data: any) => {
            const remove = sinon.stub(redisSessions, 'remove').resolves([]);
            const socket = buildSocket();

            logout(internalConfig, { socket, data }, token);
            await flush();
            await flush();

            return { remove, socket };
        };

        [
            ['of the previous account on this device (#3684)', { id: 'deleted-account', idToken: idTokenIssuedAt(CONNECTION_IAT) }],
            ['of the same person\'s earlier session (#3687)', { id: 'caller-id', idToken: idTokenIssuedAt(CONNECTION_IAT - 1) }],
            ['with no token, from a second logout (#3687)', { id: 'caller-id' }],
            ['with no user at all (#3687)', {}],
        ].forEach(([description, data]) => {
            it(`is ignored: ${description}`, async () => {
                const { remove, socket } = await sendLogout(data);

                expect(remove.called).to.be.eq(false);
                expect(notify.called).to.be.eq(false);
                expect(socket.emit.called).to.be.eq(false); // SESSION_CLOSED would make the app disconnect
            });
        });

        [
            ['the connection\'s own token', idTokenIssuedAt(CONNECTION_IAT)],
            ['a token refreshed since the socket connected', idTokenIssuedAt(CONNECTION_IAT + 60)],
            ['a token that cannot be read', 'x'],
        ].forEach(([description, idToken]) => {
            it(`is obeyed with ${description}`, async () => {
                const { remove } = await sendLogout({ id: 'caller-id', idToken });

                expect(remove.calledOnceWith('socket-1')).to.be.eq(true);
                expect(notify.args[0][3]).to.equal(SocketServerActionTypes.ACTIVE_CONNECTION_LOGGED_OUT);
            });
        });
    });

    describe('RedisHelper.updateUser', () => {
        const buildClient = (previousSocketOwner: string | null) => {
            const pipeline = {
                del: sinon.stub(),
                setex: sinon.stub(),
                exec: sinon.stub().resolves([]),
            };
            pipeline.del.returns(pipeline);
            pipeline.setex.returns(pipeline);
            const client = {
                get: sinon.stub().resolves(previousSocketOwner),
                pipeline: () => pipeline,
            };
            return { client, pipeline };
        };

        it('unlinks the previous socket when it belongs to the same user', async () => {
            const { client, pipeline } = buildClient('caller-id');

            await new RedisHelper(client as any).updateUser({
                app: 'therrChat', socketId: 'new', ip: '1', data: { id: 'caller-id', previousSocketId: 'old' },
            });

            expect(pipeline.del.calledOnceWith('userSockets:old')).to.be.eq(true);
        });

        it('leaves another user\'s socket mapping alone', async () => {
            const { client, pipeline } = buildClient('victim-id');

            await new RedisHelper(client as any).updateUser({
                app: 'therrChat', socketId: 'new', ip: '1', data: { id: 'caller-id', previousSocketId: 'victims-socket' },
            });

            expect(pipeline.del.called).to.be.eq(false);
            expect(pipeline.setex.calledWith('userSockets:new')).to.be.eq(true);
        });
    });
});
