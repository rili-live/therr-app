import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels, BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { notifyChallengeHandedOver, notifyPactHandedOver } from '../../src/handlers/helpers/handoverNotifications';

/** Who hears about a pact or challenge that passed on because its host left (#3730). */

const NOW = new Date('2026-12-26T08:00:00Z');
const pact = {
    id: 'pact-1', habitGoalId: 'goal-1', creatorUserId: 'host', status: 'active', handedOverAt: new Date('2026-12-26T10:00:00Z'),
};
const challenge = {
    id: 'challenge-1', habitGoalId: 'goal-1', title: null, joinToken: 'AbCdEf123456', creatorUserId: 'host', isRunning: true,
};

describe('handover notifications', () => {
    let enqueue: sinon.SinonStub;
    let getByPactId: sinon.SinonStub;

    beforeEach(() => {
        enqueue = sinon.stub(Store.notificationQueue, 'enqueue').resolves({ id: 'queued' } as any);
        getByPactId = sinon.stub(Store.pactMembers, 'getByPactId').resolves([]);
        sinon.stub(Store.habitGoals, 'getById').resolves({ name: 'Read' } as any);
        sinon.stub(Store.users, 'findUser').resolves([{ firstName: 'Kim' }] as any);
        sinon.stub(Store.users, 'findUsers').resolves([
            { id: 'host', settingsLocale: 'es', accessLevels: [] }, { id: 'partner', settingsLocale: null, accessLevels: [AccessLevels.TEST_ACCOUNT] },
        ] as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('tells the new host and the partners once each, in Friends with Habits whichever app the account was deleted from', async () => {
        getByPactId.resolves([
            { userId: 'former', status: 'active' }, // a lagging read replica can still list them
            { userId: 'host', status: 'active' },
            { userId: 'partner', status: 'active' },
            { userId: 'gone', status: 'left' },
            { userId: 'invited', status: 'pending' },
        ]);

        await notifyPactHandedOver(pact, 'former', false, NOW);

        expect(enqueue.args.map(([brand]) => brand)).to.deep.equal([BrandVariations.HABITS, BrandVariations.HABITS]);
        expect(enqueue.args.map(([, row]) => [row.userId, row.dedupeKey, row.payload])).to.deep.equal([
            ['host', 'pact-handed-over-host:pact-1:2026-12-26T10:00:00.000Z', {
                pactId: 'pact-1', habitName: 'Read', fromUser: { id: 'host', userName: 'Kim' }, pactJoinApprovedReason: 'hostLeft', locale: 'es',
            }],
            ['partner', 'pact-handed-over-partner:pact-1:2026-12-26T10:00:00.000Z', {
                pactId: 'pact-1',
                habitName: 'Read',
                fromUser: { id: 'host', userName: 'Kim' },
                pactJoinApprovedReason: 'handoffPartner',
                locale: 'en-us',
            }],
        ]);
    });

    it('still tells people when the row does not say when it was handed over, as on account deletion', async () => {
        const { handedOverAt, ...deletedAccountsPact } = pact;
        await notifyPactHandedOver(deletedAccountsPact, 'former', false, NOW);

        expect(enqueue.args.map(([, row]) => row.dedupeKey)).to.deep.equal(['pact-handed-over-host:pact-1:2026-12-26T08:00:00.000Z']);
    });

    it('names the former host to whoever they chose, and the new host to everyone else, when the host stayed (#3871)', async () => {
        getByPactId.resolves([
            { userId: 'former', status: 'active' }, { userId: 'host', status: 'active' }, { userId: 'partner', status: 'active' },
        ]);

        await notifyPactHandedOver(pact, 'former', false, NOW, { isHostStaying: true });

        expect(enqueue.args.map(([, { userId, payload }]) => [userId, payload.pactJoinApprovedReason, payload.fromUser.id])).to.deep.equal([
            ['host', 'hostPassed', 'former'],
            ['partner', 'handoffPartner', 'host'],
        ]);
    });

    it('tells someone left on their own that their partner left', async () => {
        getByPactId.resolves([{ userId: 'host', status: 'active' }]);

        await notifyPactHandedOver(pact, 'former', false, NOW);

        expect(enqueue.args.map(([, row]) => row.payload.pactJoinApprovedReason)).to.deep.equal(['partnerLeft']);
    });

    it('tells the new host of a challenge, naming the habit when it has no title', async () => {
        await notifyChallengeHandedOver(challenge, 'former', false, NOW);

        expect(enqueue.calledOnce).to.equal(true);
        expect(enqueue.firstCall.args[1]).to.deep.include({
            userId: 'host',
            dedupeKey: 'challenge-handed-over:challenge-1:former:2026-12-26',
            payload: {
                habitName: 'Read', joinToken: 'AbCdEf123456', challengeJoinedReason: 'handoffHost', locale: 'es',
            },
        });
    });

    it('does not let a test account reach a real person', async () => {
        getByPactId.resolves([{ userId: 'host', status: 'active' }, { userId: 'partner', status: 'active' }]);

        await notifyPactHandedOver(pact, 'former', true, NOW);
        await notifyChallengeHandedOver(challenge, 'former', true, NOW);

        expect(enqueue.args.map(([, row]) => row.userId)).to.deep.equal(['partner']);
    });

    it('says nothing about what is already over', async () => {
        await notifyPactHandedOver({ ...pact, status: 'completed' }, 'former', false, NOW);
        await notifyChallengeHandedOver({ ...challenge, isRunning: false }, 'former', false, NOW);

        expect(enqueue.called).to.equal(false);
    });

    it('never throws, because the handover is already saved', async () => {
        getByPactId.rejects(new Error('timeout'));

        await notifyPactHandedOver(pact, 'former', false, NOW);

        expect(enqueue.called).to.equal(false);
    });
});
