/**
 * #3850: a deactivated account gets no pact invitation, renewal or nudge. All of them pick their
 * channel in `dispatchPactInvitation`.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import { dispatchPactInvitation } from '../../src/utilities/dispatchPactInvitation';
import { classifyDispatchResult } from '../../src/utilities/pactNudgeOutcome';
import { emailOutbox, resetOutboxes, smsOutbox } from '../helpers/outboundStubs';

const args = {
    pactMemberId: 'member-1',
    partnerUserId: 'partner-1',
    fromUserName: 'sam',
    habitName: 'Read',
    brandVariation: 'habits',
    whiteLabelOrigin: '',
    locale: 'en-us',
};

const onHabits = { brandVariations: [{ brand: 'habits', isActive: true }] };
const emailOnly = { email: 'p@example.com', brandVariations: [] };
const smsOnly = { phoneNumber: '+13175550123', brandVariations: [] };

describe('dispatchPactInvitation (deactivated partner)', () => {
    beforeEach(() => {
        resetOutboxes();
    });

    afterEach(() => {
        sinon.restore();
    });

    Object.entries({ push: onHabits, 'e-mail': emailOnly, 'text message': smsOnly }).forEach(([channel, partner]) => {
        it(`sends nothing to a partner reached by ${channel}`, async () => {
            const findUser = sinon.stub(Store.users, 'findUser')
                .resolves([{
                    id: 'partner-1', isUnclaimed: false, settingsIsAccountSoftDeleted: true, ...partner,
                }] as any);
            const memberUpdate = sinon.stub(Store.pactMembers, 'update').resolves([] as any);

            const result = await dispatchPactInvitation(args);

            expect(findUser.firstCall.args[1]).to.include('settingsIsAccountSoftDeleted');
            expect(result).to.deep.equal({ isOnBrand: false, undeliverableReason: 'accountDeactivated' });
            expect(memberUpdate.called, 'no claim token is minted').to.equal(false);
            expect(smsOutbox).to.have.lengthOf(0);
            expect(emailOutbox).to.have.lengthOf(0);
        });
    });

    it('reports the nudge as not sent, so the cooldown does not start', () => {
        expect(classifyDispatchResult('partner-1', { isOnBrand: false, undeliverableReason: 'accountDeactivated' }))
            .to.deep.equal({ partnerId: 'partner-1', nudged: false, reason: 'undeliverable' });
    });

    it('still invites an account where the column is null', async () => {
        sinon.stub(Store.users, 'findUser')
            .resolves([{
                id: 'partner-1', isUnclaimed: false, settingsIsAccountSoftDeleted: null, ...onHabits,
            }] as any);

        expect(await dispatchPactInvitation(args)).to.deep.equal({ isOnBrand: true });
    });
});
