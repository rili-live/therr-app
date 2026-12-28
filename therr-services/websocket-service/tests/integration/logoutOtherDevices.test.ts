/**
 * Integration Tests - logging out with a second device connected (#3824)
 *
 * A real in-memory socket.io server and clients, with the service's own `authenticate`, `login` and
 * `logout`, and the same disconnect listener. The Redis session store is replaced by a Map, so a session can be made to expire.
 */
import { expect } from 'chai';
import http from 'http';
import { AddressInfo } from 'net';
import jwt from 'jsonwebtoken';
import sinon from 'sinon';
import { Server } from 'socket.io';
import { io as ioClient, Socket as ClientSocket } from 'socket.io-client';
import { SocketClientActionTypes, SocketServerActionTypes, SOCKET_MIDDLEWARE_ACTION } from 'therr-js-utilities/constants';
import { login, logout, markAwayOnDisconnect } from '../../src/handlers/auth';
import redisSessions from '../../src/store/redisSessions';
import tokenRevocation from '../../src/store/tokenRevocation';
import authenticate from '../../src/utilities/authenticate';
import * as notifyConnectionsModule from '../../src/utilities/notify-connections';

const USER_ID = 'two-device-user';
const SECRET = 'test-websocket-jwt-secret';
const internalConfig = { headers: {} } as any;

const waitForAction = (client: ClientSocket, type: string) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No ${type}`)), 1500);
    client.on(SOCKET_MIDDLEWARE_ACTION, (action) => {
        if (action.type === type) {
            clearTimeout(timer);
            resolve();
        }
    });
});

const settle = () => new Promise((resolve) => { setTimeout(resolve, 100); });

describe('Logging out with a second device connected (#3824)', () => {
    let httpServer: http.Server;
    let io: Server;
    let originalSecret: string | undefined;
    let notify: sinon.SinonStub;
    let sessions: Map<string, any>;
    let clients: ClientSocket[];

    const signIn = async (jti: string) => {
        const idToken = jwt.sign({ id: USER_ID, userName: 'twodevices', jti }, SECRET);
        const client = ioClient(`http://localhost:${(httpServer.address() as AddressInfo).port}`, {
            query: { token: idToken },
            transports: ['websocket'],
            forceNew: true,
        });
        clients.push(client);
        const sessionCreated = waitForAction(client, SocketServerActionTypes.SESSION_CREATED);
        client.emit(SOCKET_MIDDLEWARE_ACTION, { type: SocketClientActionTypes.LOGIN, data: { id: USER_ID, idToken } });
        await sessionCreated;

        return {
            client,
            // What the clients do: send LOGOUT and close the socket without waiting for the answer
            signOutAndClose: async () => {
                client.emit(SOCKET_MIDDLEWARE_ACTION, { type: SocketClientActionTypes.LOGOUT, data: { id: USER_ID, idToken } });
                client.disconnect();
                await settle();
            },
            close: async () => {
                client.disconnect();
                await settle();
            },
            signOut: async () => {
                const sessionClosed = waitForAction(client, SocketServerActionTypes.SESSION_CLOSED);
                client.emit(SOCKET_MIDDLEWARE_ACTION, { type: SocketClientActionTypes.LOGOUT, data: { id: USER_ID, idToken } });
                await sessionClosed;
            },
        };
    };

    const announced = (type: string) => notify.args.filter((args) => args[3] === type).length;
    const announcedLogouts = () => announced(SocketServerActionTypes.ACTIVE_CONNECTION_LOGGED_OUT);
    const announcedAway = () => announced(SocketServerActionTypes.ACTIVE_CONNECTION_DISCONNECTED);

    beforeEach((done) => {
        originalSecret = process.env.JWT_SECRET;
        process.env.JWT_SECRET = SECRET;
        sessions = new Map();
        clients = [];

        const store = async ({ socketId, data }: any) => { sessions.set(data.id, { user: data, socketId }); };
        sinon.stub(redisSessions, 'createOrUpdate').callsFake(store);
        sinon.stub(redisSessions, 'update').callsFake(store);
        sinon.stub(redisSessions, 'getUserById').callsFake(async (id) => sessions.get(id) || null);
        sinon.stub(redisSessions, 'getUserBySocketId').callsFake(async (socketId) => {
            const session = sessions.get(USER_ID);
            return session?.socketId === socketId ? session.user : null;
        });
        sinon.stub(redisSessions, 'updateStatus').callsFake(async (user, status) => {
            sessions.set(user.id, { user: { ...user, status }, socketId: user.socketId });
        });
        sinon.stub(redisSessions, 'remove').callsFake(async (socketId) => {
            if (sessions.get(USER_ID)?.socketId === socketId) sessions.delete(USER_ID);
            return [];
        });
        sinon.stub(tokenRevocation, 'isRevoked').resolves(false);
        sinon.stub(tokenRevocation, 'findRevoked').callsFake(async (tokens) => tokens.map(() => false));
        notify = sinon.stub(notifyConnectionsModule, 'default').resolves();

        httpServer = http.createServer();
        io = new Server(httpServer);
        io.on('connection', (socket) => {
            socket.on(SOCKET_MIDDLEWARE_ACTION, async ({ type, data }) => {
                const isLogin = type === SocketClientActionTypes.LOGIN;
                const decodedToken = await authenticate(socket, { skipCache: isLogin, allowRevoked: !isLogin });
                (isLogin ? login : logout)(internalConfig, { appName: 'therrChat', socket, data }, decodedToken);
            });
            socket.on('disconnecting', () => { markAwayOnDisconnect(internalConfig, socket); });
        });
        httpServer.listen(done);
    });

    afterEach((done) => {
        clients.forEach((client) => client.disconnect());
        sinon.restore();
        if (originalSecret === undefined) {
            delete process.env.JWT_SECRET;
        } else {
            process.env.JWT_SECRET = originalSecret;
        }
        io.close(() => done());
    });

    it('announces nothing when the other device has been connected longer than its session lasts', async () => {
        const phone = await signIn('phone');
        const browser = await signIn('browser');
        sessions.clear(); // 30 minutes later

        await phone.signOut();

        expect(announcedLogouts()).to.equal(0);
        expect(sessions.get(USER_ID).socketId).to.equal(browser.client.id);

        await browser.signOut();

        expect(announcedLogouts()).to.equal(1);
        expect(sessions.size).to.equal(0);
    });

    it('moves the session to the other device when it is on the one that logs out', async () => {
        const phone = await signIn('phone');
        const browser = await signIn('browser');
        expect(sessions.get(USER_ID).socketId).to.equal(browser.client.id);

        await browser.signOut();

        expect(announcedLogouts()).to.equal(0);
        expect(sessions.get(USER_ID).socketId).to.equal(phone.client.id);
    });

    it('announces nothing when the client closes the socket right after the logout', async () => {
        const phone = await signIn('phone');
        const browser = await signIn('browser');
        const phoneSocketId = phone.client.id;

        await browser.signOutAndClose();

        expect(notify.args.map((args) => args[3])).to.not.include(SocketServerActionTypes.ACTIVE_CONNECTION_DISCONNECTED);
        expect(announcedLogouts()).to.equal(0);
        expect(sessions.get(USER_ID).socketId).to.equal(phoneSocketId);
        expect(sessions.get(USER_ID).user.status).to.equal('active');
    });

    it('moves the session when the socket only closes, as at a logout from the app\'s header menu', async () => {
        const browser = await signIn('browser');
        const phone = await signIn('phone');

        await phone.close();

        expect(announcedAway()).to.equal(0);
        expect(sessions.get(USER_ID).socketId).to.equal(browser.client.id);
        expect(sessions.get(USER_ID).user.isHandedOver).to.equal(true);

        await browser.close();

        expect(announcedAway()).to.equal(1);
        expect(sessions.get(USER_ID).user.status).to.equal('away');
    });

    it('marks the person as away once when both devices close together', async () => {
        const phone = await signIn('phone');
        const browser = await signIn('browser');

        phone.client.disconnect();
        await browser.close();

        expect(announcedAway()).to.equal(1);
        expect(sessions.get(USER_ID).user.status).to.equal('away');
    });

    it('marks the person as away when the other device closes while it is being given the session', async () => {
        const browser = await signIn('browser');
        const phone = await signIn('phone');
        (tokenRevocation.findRevoked as sinon.SinonStub).onFirstCall().callsFake(async (tokens) => {
            await browser.close();
            return tokens.map(() => false);
        });

        await phone.close();
        await settle();

        expect(announcedAway()).to.equal(1);
        expect(sessions.get(USER_ID).user.status).to.equal('away');
    });
});
