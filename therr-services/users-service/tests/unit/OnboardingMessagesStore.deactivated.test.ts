import { expect } from 'chai';
import sinon from 'sinon';
import OnboardingMessagesStore from '../../src/store/OnboardingMessagesStore';

describe('OnboardingMessagesStore.getExpiringEmailSeats', () => {
    it('leaves out an invitee who deactivated their account, but not one whose column is null (#3845)', async () => {
        const read = { query: sinon.stub().resolves({ rows: [] }) };
        const now = new Date();

        await new OnboardingMessagesStore({ read, write: read } as any).getExpiringEmailSeats(now, now, now, 'd1', 10);

        expect(read.query.firstCall.args[0]).to.include('invitee."settingsIsAccountSoftDeleted" IS NOT TRUE');
    });
});
