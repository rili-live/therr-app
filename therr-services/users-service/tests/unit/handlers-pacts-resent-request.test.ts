import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as achievements from '../../src/handlers/helpers/awardHabitAchievements';
import * as announcementModule from '../../src/handlers/helpers/openPactAnnouncement';
import * as dispatchModule from '../../src/utilities/dispatchPactInvitation';
import * as funnelModule from '../../src/utilities/recordFunnelMetric';
import * as pushModule from '../../src/utilities/sendEmailAndOrPushNotification';
import { bulkInvitePact, createPact } from '../../src/handlers/pacts';

/**
 * #3773 — a pact request sent again after its answer got lost made a second pact, with a second
 * invitation. It is answered with the first pact now.
 */

const CREATOR = 'aaaaaaaa-0000-4000-8000-00000000000a';
const FRIEND = 'bbbbbbbb-0000-4000-8000-00000000000b';
const GOAL_ID = 'dddddddd-0000-4000-8000-00000000000d';
const FIRST_PACT = {
    id: 'eeeeeeee-0000-4000-8000-00000000000e', habitGoalId: GOAL_ID, status: 'pending', isOpen: true,
};
const NEW_PACT_ID = 'ffffffff-0000-4000-8000-00000000000f';

const call = async (handler: any, body: any) => {
    const captured: { statusCode?: number; body?: any } = {};
    const res: any = {
        status: (statusCode: number) => {
            captured.statusCode = statusCode;
            return { send: (payload: any) => { captured.body = payload; return payload; } };
        },
    };
    await handler({
        headers: { 'x-userid': CREATOR, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
        params: {},
        body,
    } as any, res, (() => undefined) as any);
    await new Promise((resolve) => { setImmediate(resolve); });
    return captured;
};

describe('Pacts handler — the same request sent again (#3773)', () => {
    let getResentPact: sinon.SinonStub;
    let createPactRow: sinon.SinonStub;
    let trackHabit: sinon.SinonStub;
    let createMember: sinon.SinonStub;
    let sideEffects: sinon.SinonStub[];

    beforeEach(() => {
        sinon.stub(Store.habitGoals, 'getByIdForUser').resolves({ id: GOAL_ID, name: 'Read' });
        sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves({ id: 'uh-1', status: 'active' } as any);
        trackHabit = sinon.stub(Store.userHabits, 'getOrCreate').resolves({ id: 'uh-1' } as any);
        sinon.stub(Store.userHabits, 'reviveArchivedByHabit').resolves(undefined);
        sinon.stub(Store.users, 'findUser').resolves([{ accessLevels: [], userName: 'creator' }] as any);
        sinon.stub(Store.pactMembers, 'getByPactId').resolves([]);
        getResentPact = sinon.stub(Store.pacts, 'getResentPact').resolves(FIRST_PACT);
        createPactRow = sinon.stub(Store.pacts, 'create').resolves({ id: NEW_PACT_ID, habitGoalId: GOAL_ID, status: 'pending' } as any);
        createMember = sinon.stub(Store.pactMembers, 'create').resolves({ id: 'member-1' } as any);
        sideEffects = [
            createPactRow,
            createMember,
            sinon.stub(Store.pactMembers, 'createBulk').resolves([{ id: 'member-2', userId: FRIEND }] as any),
            sinon.stub(Store.notifications, 'createNotification').resolves({} as any),
            sinon.stub(Store.habitGoals, 'incrementUsageCount').resolves({}),
            sinon.stub(dispatchModule, 'dispatchPactInvitation').resolves({ isOnBrand: true } as any),
            sinon.stub(pushModule, 'default').resolves(undefined as any),
            sinon.stub(announcementModule, 'announceOpenedPact').resolves(undefined as any),
            sinon.stub(achievements, 'awardPactPioneerCreatedAchievement'),
            sinon.stub(funnelModule, 'default'),
        ];
        sinon.stub(achievements, 'awardAccountabilitySelfAchievement');
        sinon.stub(achievements, 'awardPactPioneerInvitesAchievement');
        sinon.stub(achievements, 'awardSocialiteInviteAchievement');
    });

    afterEach(() => sinon.restore());

    const creators: [string, any, any][] = [
        ['createPact', createPact, { habitGoalId: GOAL_ID, partnerUserId: FRIEND, isOpen: true }],
        ['bulkInvitePact', bulkInvitePact, { habitGoalId: GOAL_ID, partnerUserIds: [FRIEND, FRIEND, CREATOR], isOpen: true }],
    ];

    creators.forEach(([name, handler, body]) => {
        describe(name, () => {
            it('answers with the first pact, and creates, invites and announces nothing', async () => {
                const result = await call(handler, body);

                expect(result.statusCode).to.equal(200);
                expect(result.body.id).to.equal(FIRST_PACT.id);
                expect(getResentPact.firstCall.args[0]).to.include({ creatorUserId: CREATOR, habitGoalId: GOAL_ID, isOpen: true });
                expect(getResentPact.firstCall.args[1]).to.deep.equal([FRIEND]);
                sideEffects.forEach((effect) => expect(effect.callCount).to.equal(0));
            });

            it('creates the pact when there is no earlier one', async () => {
                getResentPact.resolves(undefined);
                const result = await call(handler, body);

                expect(result.statusCode).to.equal(201);
                expect(result.body.id).to.equal(NEW_PACT_ID);
            });

            it('creates the pact when the check fails', async () => {
                getResentPact.rejects(new Error('db down'));

                expect((await call(handler, body)).statusCode).to.equal(201);
            });

            // A pact with its members written is what a retry is answered with, so by then the habit
            // has to be tracked.
            it('tracks the habit before it writes the members', async () => {
                getResentPact.resolves(undefined);
                await call(handler, body);

                expect(trackHabit.calledBefore(createMember)).to.equal(true);
            });
        });
    });
});
