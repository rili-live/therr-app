import { expect } from 'chai';
import sinon from 'sinon';
import jwt from 'jsonwebtoken';
import { SocketServerActionTypes, SOCKET_MIDDLEWARE_ACTION } from 'therr-js-utilities/constants';
import tokenRevocation, { isRevokedBy } from '../../../src/store/tokenRevocation';
import authenticate from '../../../src/utilities/authenticate';
import { startRevokedSocketSweep, sweepRevokedSockets } from '../../../src/utilities/revokedSocketSweep';

const TEST_JWT_SECRET = 'test-websocket-jwt-secret';

const signToken = (payload: any, options: jwt.SignOptions = {}, secret = TEST_JWT_SECRET) => jwt.sign(payload, secret, options);

const buildSocket = (token?: string) => ({
    id: 'socket-1',
    connected: true,
    handshake: { query: token ? { token } : {} },
    data: {} as any,
    emit: sinon.spy(),
    join: sinon.spy(),
    disconnect: sinon.spy(),
});

const emittedTypes = (socket) => socket.emit.args
    .filter(([event]) => event === SOCKET_MIDDLEWARE_ACTION)
    .map(([, action]) => action.type);

describe('Socket authentication', () => {
    let originalJwtSecret: string | undefined;
    let isRevoked: sinon.SinonStub;

    beforeEach(() => {
        originalJwtSecret = process.env.JWT_SECRET;
        process.env.JWT_SECRET = TEST_JWT_SECRET;
        isRevoked = sinon.stub(tokenRevocation, 'isRevoked').resolves(false);
    });

    afterEach(() => {
        if (originalJwtSecret === undefined) {
            delete process.env.JWT_SECRET;
        } else {
            process.env.JWT_SECRET = originalJwtSecret;
        }
        sinon.restore();
    });

    describe('verification', () => {
        it('resolves false, without emitting, when the handshake has no token', async () => {
            const socket = buildSocket();

            expect(await authenticate(socket)).to.be.eq(false);
            expect(socket.emit.called).to.be.eq(false);
        });

        it('resolves the decoded token and caches it on the socket', async () => {
            const socket = buildSocket(signToken({ id: 'user-1', jti: 'jti-1', tv: 1 }));

            const decoded = await authenticate(socket);

            expect(decoded.id).to.equal('user-1');
            expect(socket.data.decodedToken.id).to.equal('user-1');
        });

        it('puts the socket in the room of the token\'s user (#3824)', async () => {
            const socket = buildSocket(signToken({ id: 'user-1' }));

            await authenticate(socket);

            expect(socket.join.calledOnceWithExactly('USER:user-1')).to.equal(true);
        });

        it('joins no room when the token is refused, or the socket closed in the meantime', async () => {
            const refused = buildSocket(signToken({ id: 'user-1' }, {}, 'some-other-secret'));
            const closed = { ...buildSocket(signToken({ id: 'user-1' })), connected: false };

            await authenticate(refused);
            await authenticate(closed);

            expect(refused.join.called).to.equal(false);
            expect(closed.join.called).to.equal(false);
        });

        it('refuses a token signed with another secret and emits UNAUTHORIZED', async () => {
            const socket = buildSocket(signToken({ id: 'user-1' }, {}, 'some-other-secret'));

            expect(await authenticate(socket)).to.be.eq(false);
            expect(emittedTypes(socket)).to.deep.equal([SocketServerActionTypes.UNAUTHORIZED]);
            expect(socket.disconnect.called).to.be.eq(false);
        });

        it('refuses an expired token', async () => {
            const socket = buildSocket(signToken({ id: 'user-1', exp: Math.floor(Date.now() / 1000) - 10 }));

            expect(await authenticate(socket)).to.be.eq(false);
            expect(socket.data.decodedToken).to.be.eq(undefined);
        });

        it('remembers whose socket it is after the token expires (#3684)', async () => {
            const socket = buildSocket(signToken({ id: 'user-1' }));
            await authenticate(socket);

            socket.handshake.query.token = signToken({ id: 'user-1', exp: Math.floor(Date.now() / 1000) - 10 });
            await authenticate(socket, { skipCache: true });

            expect(socket.data.decodedToken).to.be.eq(undefined);
            expect(socket.data.verifiedUserId).to.equal('user-1');
        });
    });

    // #3379: a token revoked at the gateway (logout, password change, log out everywhere) used to
    // keep working over a socket until it expired.
    describe('revocation', () => {
        it('refuses a revoked token, emits UNAUTHORIZED and disconnects the socket', async () => {
            isRevoked.resolves(true);
            const socket = buildSocket(signToken({ id: 'user-1', jti: 'jti-1', tv: 1 }));

            expect(await authenticate(socket)).to.be.eq(false);
            expect(emittedTypes(socket)).to.deep.equal([SocketServerActionTypes.UNAUTHORIZED]);
            expect(socket.disconnect.calledOnceWith(true)).to.be.eq(true);
            expect(socket.data.decodedToken).to.be.eq(undefined);
        });

        it('checks revocation for a cached token too, since revocation happens after verification', async () => {
            const socket = buildSocket(signToken({ id: 'user-1', jti: 'jti-1', tv: 1 }));
            expect(await authenticate(socket)).to.not.be.eq(false);

            isRevoked.resolves(true);
            expect(await authenticate(socket)).to.be.eq(false);
            expect(socket.disconnect.calledOnce).to.be.eq(true);
        });

        it('accepts a revoked token when allowRevoked is set (LOGOUT after an HTTP logout)', async () => {
            isRevoked.resolves(true);
            const socket = buildSocket(signToken({ id: 'user-1', jti: 'jti-1' }));

            const decoded = await authenticate(socket, { allowRevoked: true });

            expect(decoded.id).to.equal('user-1');
            expect(isRevoked.called).to.be.eq(false);
            expect(socket.disconnect.called).to.be.eq(false);
        });

        it('still refuses a forged token when allowRevoked is set', async () => {
            const socket = buildSocket(signToken({ id: 'user-1' }, {}, 'some-other-secret'));

            expect(await authenticate(socket, { allowRevoked: true })).to.be.eq(false);
        });
    });

    describe('isRevokedBy (same rule as the gateway\'s isTokenRevoked)', () => {
        it('is revoked when the jti is blacklisted', () => {
            expect(isRevokedBy({ id: 'u', jti: 'j', tv: 2 }, '1', null)).to.be.eq(true);
        });

        it('is revoked when the token version is below the recorded minimum', () => {
            expect(isRevokedBy({ id: 'u', jti: 'j', tv: 1 }, null, '2')).to.be.eq(true);
        });

        it('treats a token with no version claim as version 0', () => {
            expect(isRevokedBy({ id: 'u', jti: 'j' }, null, '1')).to.be.eq(true);
        });

        it('is valid at the recorded minimum version, so the device that changed the password keeps working', () => {
            expect(isRevokedBy({ id: 'u', jti: 'j', tv: 2 }, null, '2')).to.be.eq(false);
        });

        it('is valid when neither key exists', () => {
            expect(isRevokedBy({ id: 'u', jti: 'j', tv: 1 }, null, null)).to.be.eq(false);
        });

        it('ignores a blacklist hit for a token with no jti', () => {
            expect(isRevokedBy({ id: 'u', tv: 1 }, '1', null)).to.be.eq(false);
        });
    });

    // A socket that only listens never sends an action, so `authenticate` never sees its token.
    describe('sweepRevokedSockets', () => {
        it('disconnects only the connected, authenticated sockets whose tokens are revoked', async () => {
            const revokedSocket = { ...buildSocket('t'), id: 'revoked', data: { decodedToken: { id: 'a', jti: 'ja' } } };
            const validSocket = { ...buildSocket('t'), id: 'valid', data: { decodedToken: { id: 'b', jti: 'jb' } } };
            const anonymousSocket = { ...buildSocket(), id: 'anonymous', data: {} };
            const findRevoked = sinon.stub(tokenRevocation, 'findRevoked').resolves([true, false]);

            const disconnected = await sweepRevokedSockets([revokedSocket, anonymousSocket, validSocket]);

            expect(disconnected).to.equal(1);
            expect(findRevoked.args[0][0]).to.deep.equal([{ id: 'a', jti: 'ja' }, { id: 'b', jti: 'jb' }]);
            expect(revokedSocket.disconnect.calledOnceWith(true)).to.be.eq(true);
            expect(emittedTypes(revokedSocket)).to.deep.equal([SocketServerActionTypes.UNAUTHORIZED]);
            expect(validSocket.disconnect.called).to.be.eq(false);
            expect(anonymousSocket.disconnect.called).to.be.eq(false);
        });

        it('makes no lookup when no socket has authenticated', async () => {
            const findRevoked = sinon.stub(tokenRevocation, 'findRevoked').resolves([]);

            expect(await sweepRevokedSockets([buildSocket()])).to.equal(0);
            expect(findRevoked.called).to.be.eq(false);
        });

        // The client queues no commands while it connects. Created by the first lookup, it failed
        // that lookup, so the first action on every new pod went unchecked.
        it('opens the revocation connection at startup, before any socket action', () => {
            const connect = sinon.stub(tokenRevocation, 'connect');
            const findRevoked = sinon.stub(tokenRevocation, 'findRevoked').resolves([]);

            const timer = startRevokedSocketSweep({ of: () => ({ sockets: new Map() }) }, 60 * 60 * 1000);
            clearInterval(timer);

            expect(connect.calledOnce).to.be.eq(true);
            expect(findRevoked.called).to.be.eq(false);
        });
    });
});
