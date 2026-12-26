import { expect } from 'chai';
import sinon from 'sinon';
import { SocketClientActionTypes } from 'therr-js-utilities/constants';
import createActionHandler from '../../../src/utilities/createActionHandler';
import redisSessions from '../../../src/store/redisSessions';
import { createConnection, loadActiveConnections } from '../../../src/handlers';

describe('createActionHandler', () => {
    const socket: any = { id: 'socket-123' };

    afterEach(() => {
        sinon.restore();
    });

    it('passes a well-formed action to the handler', async () => {
        const handleAction = sinon.stub().resolves();
        const action = { type: SocketClientActionTypes.LOGIN, data: { userName: 'test' } };

        await createActionHandler(socket, handleAction)(action);

        expect(handleAction.calledOnceWithExactly(action, undefined)).to.be.equal(true);
    });

    it('ignores events that are not actions', async () => {
        const handleAction = sinon.stub().resolves();
        const onAction = createActionHandler(socket, handleAction);

        await Promise.all([undefined, null, '', 'text', 1, true, [], {}, { type: null }, { type: {} }].map((event) => onAction(event)));

        expect(handleAction.called).to.be.equal(false);
    });

    it('resolves when the handler throws or rejects', async () => {
        const action = { type: SocketClientActionTypes.LOGIN };

        await createActionHandler(socket, () => { throw new Error('sync'); })(action);
        await createActionHandler(socket, () => Promise.reject(new Error('async')))(action);
        await createActionHandler(socket, () => Promise.reject())(action);
    });

    // The wrapper can only catch what the handlers hand back to it
    it('receives session lookup failures from the connection handlers', async () => {
        const failure = new Error('session lookup failed');
        sinon.stub(redisSessions, 'getUserById').rejects(failure);
        sinon.stub(redisSessions, 'getUsersByIds').rejects(failure);

        const results = await Promise.allSettled([
            createConnection({} as any, socket, { connection: { acceptingUserId: 'user-2' }, user: {} }, {}),
            loadActiveConnections(socket, { userId: 'user-1', connections: [] }, {}),
        ]);

        expect(results.map((result) => result.status)).to.be.deep.equal(['rejected', 'rejected']);
    });
});
