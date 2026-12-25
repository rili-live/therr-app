import { expect } from 'chai';
import sinon from 'sinon';
import * as achievements from '../../src/handlers/helpers/achievements';
import { rewardReferralInviter } from '../../src/handlers/helpers/usernameReferral';
import Store from '../../src/store';

describe('rewardReferralInviter', () => {
    afterEach(() => {
        sinon.restore();
    });

    // Registration is a public route, so the gateway sends an empty `x-userid`
    it('credits the inviter when the request carries an empty x-userid', () => {
        const award = sinon.stub(achievements, 'createOrUpdateAchievement').resolves({} as any);
        const updateUser = sinon.stub(Store.users, 'updateUser').resolves([] as any);

        rewardReferralInviter({ 'x-userid': '', 'x-brand-variation': 'therr' }, 'inviter-1');

        expect(award.callCount).to.equal(1);
        expect(award.args[0][0]['x-userid']).to.equal('inviter-1');
        expect(award.args[0][0]['x-brand-variation']).to.equal('therr');
        expect(updateUser.args[0][1]).to.deep.equal({ id: 'inviter-1' });
    });
});
