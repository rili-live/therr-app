import { expect } from 'chai';
import sinon from 'sinon';
import { transferCoins } from '../../src/handlers/rewards';
import Store from '../../src/store';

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
});
