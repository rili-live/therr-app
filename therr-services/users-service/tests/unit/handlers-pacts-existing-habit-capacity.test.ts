import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations, HABITS_FREE_HABIT_LIMIT, HABITS_FREE_HABIT_STARTS_PER_WINDOW } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as dispatchModule from '../../src/utilities/dispatchPactInvitation';
import * as pactMembershipModule from '../../src/handlers/helpers/pactMembership';
import * as pushModule from '../../src/utilities/sendEmailAndOrPushNotification';
import { acceptPact, bulkInvitePact, createPact } from '../../src/handlers/pacts';

/**
 * The free-tier cap counts habits, not pacts. A pact on a habit the user already tracks takes no
 * slot, so a free account at the cap can still invite a friend to it.
 */

const CREATOR = 'aaaaaaaa-0000-4000-8000-00000000000a';
const FRIEND = 'bbbbbbbb-0000-4000-8000-00000000000b';
const PACT_ID = 'eeeeeeee-0000-4000-8000-00000000000e';
const GOAL_ID = 'dddddddd-0000-4000-8000-00000000000d';

const call = async (handler: any, req: any, userId = CREATOR) => {
    const captured: { statusCode?: number; body?: any } = {};
    const res: any = {
        status: (statusCode: number) => {
            captured.statusCode = statusCode;
            return { send: (payload: any) => { captured.body = payload; return payload; } };
        },
    };
    await handler({
        headers: { 'x-userid': userId, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
        params: {},
        body: {},
        ...req,
    } as any, res, (() => undefined) as any);
    await new Promise((resolve) => { setImmediate(resolve); });
    return captured;
};

describe('Pacts handler — the free habit limit and a habit already tracked', () => {
    let getTracking: sinon.SinonStub;
    let countActive: sinon.SinonStub;
    let countStarted: sinon.SinonStub;
    let createPactRow: sinon.SinonStub;
    let revive: sinon.SinonStub;

    beforeEach(() => {
        getTracking = sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves(undefined);
        countActive = sinon.stub(Store.userHabits, 'countActiveByUser').resolves(HABITS_FREE_HABIT_LIMIT);
        countStarted = sinon.stub(Store.userHabits, 'countStartedSinceByUser').resolves(0);
        sinon.stub(Store.userHabits, 'getOrCreate').resolves({ id: 'uh-1' } as any);
        revive = sinon.stub(Store.userHabits, 'reviveArchivedByHabit').resolves(undefined);
        sinon.stub(Store.users, 'findUser').resolves([{ accessLevels: [], isUnclaimed: true, userName: 'creator' }] as any);
        sinon.stub(Store.habitGoals, 'getByIdForUser').resolves({ id: GOAL_ID, name: 'Read' });
        sinon.stub(Store.habitGoals, 'incrementUsageCount').resolves({});
        sinon.stub(Store.pacts, 'getResentPact').resolves(undefined);
        createPactRow = sinon.stub(Store.pacts, 'create').resolves({ id: PACT_ID, habitGoalId: GOAL_ID, status: 'pending' } as any);
        sinon.stub(Store.pactMembers, 'create').resolves({ id: 'member-1' } as any);
        sinon.stub(Store.pactMembers, 'createBulk').resolves([{ id: 'member-2', userId: FRIEND }] as any);
        sinon.stub(Store.pactMembers, 'getByPactId').resolves([]);
        sinon.stub(Store.notifications, 'createNotification').resolves({} as any);
        sinon.stub(Store.userAchievements, 'updateAndCreateConsecutive').resolves({ created: [], updated: [] } as any);
        sinon.stub(dispatchModule, 'dispatchPactInvitation').resolves({ isOnBrand: true } as any);
        sinon.stub(pushModule, 'default').resolves(undefined as any);
    });

    afterEach(() => sinon.restore());

    const creators: [string, any, any][] = [
        ['createPact', createPact, { body: { habitGoalId: GOAL_ID } }],
        ['bulkInvitePact', bulkInvitePact, { body: { habitGoalId: GOAL_ID, partnerUserIds: [FRIEND] } }],
    ];

    creators.forEach(([name, handler, req]) => {
        describe(name, () => {
            it('allows a pact on a habit already tracked, at both limits', async () => {
                getTracking.resolves({ id: 'uh-1', status: 'active' } as any);
                countStarted.resolves(HABITS_FREE_HABIT_STARTS_PER_WINDOW);

                expect((await call(handler, req)).statusCode).to.equal(201);
                expect(getTracking.firstCall.args).to.deep.equal([CREATOR, GOAL_ID]);
            });

            it('still sends a new habit at the limit to the paywall', async () => {
                const { statusCode, body } = await call(handler, req);

                expect(statusCode).to.equal(402);
                expect(body.error).to.equal('habit-limit-reached');
                expect(createPactRow.called).to.equal(false);
            });

            it('still needs a free slot for an archived habit', async () => {
                getTracking.resolves({ id: 'uh-1', status: 'archived' } as any);

                expect((await call(handler, req)).statusCode).to.equal(402);
            });

            it('brings an archived habit back into a free slot, without counting it as a new start', async () => {
                getTracking.resolves({ id: 'uh-1', status: 'archived' } as any);
                countActive.resolves(HABITS_FREE_HABIT_LIMIT - 1);
                countStarted.resolves(HABITS_FREE_HABIT_STARTS_PER_WINDOW);

                expect((await call(handler, req)).statusCode).to.equal(201);
                expect(revive.calledOnceWithExactly(CREATOR, GOAL_ID)).to.equal(true);
            });

            it('falls back to the ordinary check when the tracking row cannot be read', async () => {
                getTracking.rejects(new Error('db down'));

                expect((await call(handler, req)).statusCode).to.equal(402);
            });
        });
    });

    describe('acceptPact', () => {
        const accept = () => call(acceptPact, { params: { id: PACT_ID } }, FRIEND);

        beforeEach(() => {
            sinon.stub(Store.pacts, 'getById').resolves({
                id: PACT_ID, creatorUserId: CREATOR, partnerUserId: null, status: 'pending', habitGoalId: GOAL_ID,
            } as any);
            sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves({ role: 'partner', status: 'pending' } as any);
            sinon.stub(Store.pactJoinRequests, 'getAwaitingCapacityByPactAndRequester').resolves(undefined);
            sinon.stub(Store.notifications, 'markReadByAssociation').resolves([] as any);
            sinon.stub(pactMembershipModule, 'activatePactMembership').resolves({ id: PACT_ID, status: 'active' } as any);
            // Over even the guest seat.
            countActive.resolves(HABITS_FREE_HABIT_LIMIT + 1);
        });

        it('lets someone over the limit accept an invite to a habit they already track', async () => {
            getTracking.resolves({ id: 'uh-2', status: 'active' } as any);

            expect((await accept()).statusCode).to.equal(200);
            expect(getTracking.firstCall.args).to.deep.equal([FRIEND, GOAL_ID]);
        });

        it('still refuses a new habit past the guest seat', async () => {
            expect((await accept()).statusCode).to.equal(402);
        });
    });
});
