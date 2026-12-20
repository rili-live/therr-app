/**
 * #3073: a store-review / QA account's pact invite must never reach a real person. Play review
 * exercises "invite a friend", and a reviewer who types a made-up phone number that belongs to
 * a stranger would otherwise send that stranger a paid SMS.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import { dispatchPactInvitation } from '../../src/utilities/dispatchPactInvitation';
import { emailOutbox, resetOutboxes, smsOutbox } from '../helpers/outboundStubs';

const baseArgs = {
    pactMemberId: 'member-1',
    partnerUserId: 'partner-1',
    fromUserName: 'reviewer',
    habitName: 'Read',
    brandVariation: 'habits',
    whiteLabelOrigin: '',
    locale: 'en-us',
};

// A partner who is not on Habits and has only a phone: the SMS branch.
const smsOnlyPartner = {
    id: 'partner-1',
    phoneNumber: '+15555550123',
    isUnclaimed: false,
    brandVariations: [],
};

describe('dispatchPactInvitation (test-account inviter)', () => {
    beforeEach(() => {
        resetOutboxes();
    });

    afterEach(() => {
        sinon.restore();
    });

    it('sends nothing and reports testAccount when a test account invites a real user', async () => {
        sinon.stub(Store.users, 'findUser').resolves([{ ...smsOnlyPartner, accessLevels: ['user.verified'] }] as any);
        const memberUpdate = sinon.stub(Store.pactMembers, 'update').resolves([] as any);

        const result = await dispatchPactInvitation({ ...baseArgs, isActorTestAccount: true });

        expect(result).to.deep.equal({ isOnBrand: false, undeliverableReason: 'testAccount' });
        expect(memberUpdate.called, 'no claim token is minted').to.equal(false);
        expect(smsOutbox, 'no SMS').to.have.lengthOf(0);
        expect(emailOutbox, 'no email').to.have.lengthOf(0);
    });

    it('asks for the partner\'s access levels so it can tell', async () => {
        const findUser = sinon.stub(Store.users, 'findUser').resolves([] as any);

        await dispatchPactInvitation({ ...baseArgs, isActorTestAccount: true });

        expect(findUser.firstCall.args[1]).to.include('accessLevels');
    });

    it('still invites another test account', async () => {
        sinon.stub(Store.users, 'findUser').resolves([{
            ...smsOnlyPartner,
            accessLevels: ['user.verified', 'user.test.account'],
            brandVariations: [{ brand: 'habits', isActive: true }],
        }] as any);

        const result = await dispatchPactInvitation({ ...baseArgs, isActorTestAccount: true });

        expect(result).to.deep.equal({ isOnBrand: true });
    });

    it('leaves an ordinary inviter untouched', async () => {
        sinon.stub(Store.users, 'findUser').resolves([{
            ...smsOnlyPartner,
            accessLevels: ['user.verified'],
            brandVariations: [{ brand: 'habits', isActive: true }],
        }] as any);

        const result = await dispatchPactInvitation(baseArgs);

        expect(result).to.deep.equal({ isOnBrand: true });
    });
});
