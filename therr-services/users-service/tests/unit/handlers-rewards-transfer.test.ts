import { expect } from 'chai';
import sinon from 'sinon';
import { transferCoins } from '../../src/handlers/rewards';
import Store from '../../src/store';
import { TRANSFER_USER_NOT_FOUND } from '../../src/store/UsersStore';

describe('transferCoins', () => {
    afterEach(() => sinon.restore());

    // Express ignores the promise, so a rejection here would end the process (#3930).
    it('answers 500 instead of rejecting when the users cannot be read', async () => {
        sinon.stub(Store.users, 'getUsers').rejects(new Error('Connection terminated unexpectedly'));
        const transfer = sinon.stub(Store.users, 'transferTherrCoin');
        const res: any = { status: sinon.stub().returnsThis(), send: sinon.stub().returnsThis() };

        await transferCoins({
            headers: { 'x-localecode': 'en-us', 'x-brand-variation': 'therr' },
            body: { fromUserId: 'user-1', toUserId: 'user-2', amount: 1 },
        } as any, res);

        expect(res.status.args).to.deep.equal([[500]]);
        expect(transfer.called).to.equal(false);
    });

    const send = async () => {
        const res: any = { status: sinon.stub().returnsThis(), send: sinon.stub().returnsThis() };
        await transferCoins({
            headers: { 'x-localecode': 'en-us', 'x-brand-variation': 'therr' },
            body: { fromUserId: 'user-1', toUserId: 'user-2', amount: 1 },
        } as any, res);
        return res;
    };

    ['user-1', 'user-2'].forEach((id) => {
        it(`answers 404 and moves nothing when only ${id} exists (#3941)`, async () => {
            sinon.stub(Store.users, 'getUsers').resolves([{ id }]);
            const transfer = sinon.stub(Store.users, 'transferTherrCoin');

            expect((await send()).status.args).to.deep.equal([[404]]);
            expect(transfer.called).to.equal(false);
        });
    });

    it('answers 404 when an account is deleted between the read and the transfer', async () => {
        sinon.stub(Store.users, 'getUsers').resolves([{ id: 'user-1' }, { id: 'user-2' }]);
        sinon.stub(Store.users, 'transferTherrCoin').resolves({ transactionStatus: TRANSFER_USER_NOT_FOUND, user: {} } as any);

        const res = await send();
        expect(res.status.args).to.deep.equal([[404]]);
        expect(res.send.args[0][0].errorCode).to.equal('NotFound');
    });
});
