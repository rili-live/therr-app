import { expect } from 'chai';
import * as sinon from 'sinon';
import { getUserByPhoneNumber } from '../../src/handlers/users';
import Store from '../../src/store';

describe('getUserByPhoneNumber when the database fails (#3955)', () => {
    afterEach(() => sinon.restore());

    const lookUp = async () => {
        const res: any = {};
        res.status = sinon.stub().returns(res);
        res.send = sinon.stub().returns(res);
        await getUserByPhoneNumber({ headers: { 'x-userid': 'user-1' }, params: { phoneNumber: '+13175551234' } }, res);
        return res.status.args[0][0];
    };

    it('answers 500 instead of leaving the gateway waiting, whichever read fails', async () => {
        const getUser = sinon.stub(Store.users, 'getUserById').rejects(new Error('connection terminated'));
        expect(await lookUp()).to.equal(500);

        getUser.resolves([{ id: 'user-1' }]);
        sinon.stub(Store.users, 'getAllByPhoneNumber').rejects(new Error('connection terminated'));
        expect(await lookUp()).to.equal(500);
    });
});
