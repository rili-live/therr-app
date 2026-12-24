import { expect } from 'chai';
import sinon from 'sinon';
import PactsStore from '../../src/store/PactsStore';

const buildStore = (rows: any[] = []) => {
    const mockConnection = {
        read: {
            query: sinon.stub().callsFake(() => Promise.resolve({ rows })),
        },
        write: {
            query: sinon.stub().callsFake(() => Promise.resolve({ rows })),
        },
    };

    return { store: new PactsStore(mockConnection as any), mockConnection };
};

describe('PactsStore.getPendingInvitesForUser', () => {
    // The invite card shows how often, when it starts and how many have joined before the
    // invitee answers (#3461). The list carries no member rows, so the count comes from SQL.
    it('selects the habit cadence (type, count, weekdays) and the joined-member count', async () => {
        const { store, mockConnection } = buildStore();

        await store.getPendingInvitesForUser('user-1');

        expect(mockConnection.read.query.callCount).to.be.equal(1);
        const queryString: string = mockConnection.read.query.args[0][0];
        expect(queryString).to.contain('"frequencyType" as "habitGoalFrequencyType"');
        expect(queryString).to.contain('"frequencyCount" as "habitGoalFrequencyCount"');
        expect(queryString).to.contain('"targetDaysOfWeek" as "habitGoalTargetDaysOfWeek"');
        expect(queryString).to.contain('as "activeMemberCount"');
        // Joined members only: a pending invitee (the viewer included) has not joined yet.
        expect(queryString).to.contain('joined."status" = \'active\'');
        expect(queryString).not.to.contain('joined."status" IN');
    });

    it('still scopes to the viewer\'s pending invites', async () => {
        const { store, mockConnection } = buildStore();

        await store.getPendingInvitesForUser('user-1');

        const queryString: string = mockConnection.read.query.args[0][0];
        expect(queryString).to.contain('"partnerUserId" = \'user-1\'');
        expect(queryString).to.contain('"role" = \'partner\'');
    });

    it('drops an invite the viewer has declined, though the pact still names them as partner', async () => {
        const { store, mockConnection } = buildStore();

        await store.getPendingInvitesForUser('user-1');

        const queryString: string = mockConnection.read.query.args[0][0];
        expect(queryString).to.match(/"partnerUserId" = 'user-1' and [^()]*"status" = 'pending' and \([^()]*"id" is null or [^()]*"status" = 'pending'\)/);
    });
});
