import { expect } from 'chai';
import sinon from 'sinon';
import { Notifications, UserConnectionTypes } from 'therr-js-utilities/constants';
import * as restRequestModule from '../../../src/utilities/restRequest';
import redisSessions from '../../../src/store/redisSessions';
import { updateConnection } from '../../../src/handlers/userConnections';

/**
 * An unconnect PUTs `{ isConnectionBroken: true, otherUserId }` with no `requestStatus`
 * (see TherrMobile ViewUser 'remove-connection-request'). Knex omits undefined values from
 * the SET clause, so users-service leaves the column alone and returns the row still
 * holding `requestStatus: 'complete'`. Any check that reads the status without the broken
 * flag therefore treats a removal as an acceptance.
 */
const unconnectedRow = {
    id: 'connection-123',
    requestingUserId: 'requester-456',
    acceptingUserId: 'accepter-789',
    requestStatus: UserConnectionTypes.COMPLETE,
    isConnectionBroken: true,
};

const acceptedRow = {
    ...unconnectedRow,
    isConnectionBroken: false,
};

describe('websocket handlers/userConnections updateConnection', () => {
    let sandbox: sinon.SinonSandbox;
    let restRequestStub: sinon.SinonStub;

    const notificationCalls = () => restRequestStub.getCalls()
        .filter((call) => String(call.args[1]?.url || '').includes('/users/notifications'));

    const runUpdateFor = async (connectionRow: any, notification: any = { id: 'notification-1' }) => {
        restRequestStub.callsFake((_config: any, options: any) => {
            if (String(options?.url || '').includes('/users/connections')) {
                return Promise.resolve({ data: connectionRow });
            }

            return Promise.resolve({ data: notification });
        });

        const socket: any = {
            id: 'socket-abc',
            to: sandbox.stub().returns({ emit: sandbox.spy() }),
            emit: sandbox.spy(),
        };

        await updateConnection({} as any, socket, {
            connection: {
                isConnectionBroken: connectionRow.isConnectionBroken,
                otherUserId: connectionRow.requestingUserId,
            },
            user: { id: connectionRow.acceptingUserId, userName: 'accepter' },
        }, {});

        return socket;
    };

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        restRequestStub = sandbox.stub(restRequestModule, 'default');
        // Both parties offline — keeps these cases on the notification path, which is the
        // one that had no isConnectionBroken guard.
        sandbox.stub(redisSessions, 'getUserById').resolves({ socketId: null } as any);
    });

    afterEach(() => {
        sandbox.restore();
    });

    it('does not notify the other party that a request was accepted when the connection was removed', async () => {
        await runUpdateFor(unconnectedRow);

        expect(notificationCalls()).to.have.lengthOf(0);
    });

    it('still notifies the other party when a request is genuinely accepted', async () => {
        await runUpdateFor(acceptedRow);

        const calls = notificationCalls();

        expect(calls).to.have.lengthOf(1);
        expect(calls[0].args[1].data.type).to.equal(Notifications.Types.CONNECTION_REQUEST_ACCEPTED);
        expect(calls[0].args[1].data.userId).to.equal(acceptedRow.requestingUserId);
    });

    // users-service answers `{ message: '' }` when it drops a test account's notification (#3073).
    it('relays the notification to the requester only when one was created', async () => {
        const relayed = await runUpdateFor(acceptedRow);
        const dropped = await runUpdateFor(acceptedRow, { message: '' });

        expect(relayed.to.callCount).to.equal(1);
        expect(dropped.to.callCount).to.equal(0);
    });

    describe('when the client already saved the change over HTTP', () => {
        const relay = async (connection: any, savedRow: any) => {
            restRequestStub.callsFake((_config: any, options: any) => Promise.resolve({
                data: String(options?.url || '').includes('/users/connections') ? savedRow : { id: 'notification-1' },
            }));
            (redisSessions.getUserById as sinon.SinonStub).resolves({ socketId: 'other-socket' });
            const emit = sandbox.spy();
            const socket: any = { id: 'socket-abc', to: sandbox.stub().returns({ emit }), emit: sandbox.spy() };

            await updateConnection({} as any, socket, {
                connection: { ...connection, isSaved: true, otherUserId: 'requester-456' },
                user: { id: 'accepter-789', userName: 'accepter' },
            }, {});
            // The live events are sent from a lookup the handler does not wait for
            await new Promise((resolve) => { setTimeout(resolve, 0); });

            return { emit, socket };
        };

        it('does not save it again, and still notifies the requester', async () => {
            await relay({ requestStatus: UserConnectionTypes.COMPLETE }, acceptedRow);

            expect(restRequestStub.firstCall.args[1].data).to.deep.equal({ otherUserId: 'requester-456' });
            expect(notificationCalls()).to.have.lengthOf(1);
        });

        it('still tells the other person live that the connection was removed', async () => {
            const { emit } = await relay({ isConnectionBroken: true }, unconnectedRow);

            expect(emit.callCount).to.equal(1);
            expect(notificationCalls()).to.have.lengthOf(0);
        });

        // A disconnected socket holds the event until it reconnects.
        [
            { name: 'a removal, after they connected again', connection: { isConnectionBroken: true }, row: acceptedRow },
            {
                name: 'an accept, after the other person asked again',
                connection: { requestStatus: UserConnectionTypes.COMPLETE },
                row: { ...acceptedRow, requestStatus: UserConnectionTypes.PENDING },
            },
            { name: 'an accept, after a removal', connection: { requestStatus: UserConnectionTypes.COMPLETE }, row: unconnectedRow },
        ].forEach(({ name, connection, row }) => {
            it(`tells nobody about ${name}`, async () => {
                const { emit, socket } = await relay(connection, row);

                expect(emit.callCount).to.equal(0);
                expect(socket.emit.callCount).to.equal(0);
                expect(notificationCalls()).to.have.lengthOf(0);
            });
        });
    });
});
