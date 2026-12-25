import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { createCheckin } from '../../src/handlers/habitCheckins';
import { createJournalEntry, updateJournalEntry } from '../../src/handlers/journal';
import { findPactBuddy } from '../../src/handlers/pactBuddies';
import { createPact, bulkInvitePact } from '../../src/handlers/pacts';

/**
 * Attaching yourself to a habit is what lets you read it (`HabitGoalsStore.getByIdForUser`), so every
 * request that attaches one must refuse a habit the caller may not see. Otherwise knowing the id of a
 * stranger's private habit would be enough to read it.
 */
const USER = '11111111-1111-4111-8111-111111111111';
const GOAL = '22222222-2222-4222-8222-222222222222';
const PARTNER = '33333333-3333-4333-8333-333333333333';

describe('attaching a habit the caller may not see', () => {
    let writes: sinon.SinonStub[];
    let getByIdForUser: sinon.SinonStub;

    beforeEach(() => {
        getByIdForUser = sinon.stub(Store.habitGoals, 'getByIdForUser').resolves(undefined);
        // What the unscoped lookup would have found
        sinon.stub(Store.habitGoals, 'getById').resolves({ id: GOAL, name: 'Private habit' } as any);
        sinon.stub(Store.users, 'getUserById').resolves([{ id: USER }] as any);
        sinon.stub(Store.users, 'findUser').resolves([{ id: USER, accessLevels: [] }] as any);
        sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves(undefined as any);
        sinon.stub(Store.userHabits, 'countActiveByUser').resolves(0 as any);
        writes = [
            sinon.stub(Store.userHabits, 'getOrCreate').resolves({ id: 'uh-1' } as any),
            sinon.stub(Store.pacts, 'create').resolves({ id: 'pact-1' } as any),
            sinon.stub(Store.journalEntries, 'create').resolves({ id: 'j-1' } as any),
            sinon.stub(Store.journalEntries, 'update').resolves({ id: 'j-1' } as any),
        ];
    });

    afterEach(() => sinon.restore());

    const call = async (handler: any, body: any) => {
        const send = sinon.spy();
        const res: any = { status: sinon.stub().returns({ send }) };
        await handler({
            headers: { 'x-userid': USER, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
            params: { id: 'j-1' },
            query: {},
            body,
        }, res);

        return { status: res.status.firstCall?.args[0], body: send.firstCall?.args[0] };
    };

    [
        { name: 'a check-in', handler: createCheckin, body: { habitGoalId: GOAL, scheduledDate: '2026-12-25', status: 'completed' } },
        { name: 'a pact', handler: createPact, body: { habitGoalId: GOAL, partnerUserId: PARTNER } },
        { name: 'a group pact', handler: bulkInvitePact, body: { habitGoalId: GOAL, partnerUserIds: [PARTNER] } },
        { name: 'a buddy request', handler: findPactBuddy, body: { habitGoalId: GOAL } },
        { name: 'a journal entry', handler: createJournalEntry, body: { habitGoalId: GOAL, body: 'x', entryDate: '2026-12-25' } },
        { name: 'a journal edit', handler: updateJournalEntry, body: { habitGoalId: GOAL } },
    ].forEach(({ name, handler, body }) => {
        it(`refuses ${name} and writes nothing`, async () => {
            const result = await call(handler, body);

            expect(result.status).to.equal(404);
            expect(getByIdForUser.firstCall.args).to.deep.equal([GOAL, USER]);
            expect(JSON.stringify(result.body)).to.not.contain('Private habit');
            writes.forEach((write) => expect(write.callCount).to.equal(0));
        });
    });

    it('lets an entry be saved without a habit, or have its habit cleared', async () => {
        await call(createJournalEntry, { body: 'x', entryDate: '2026-12-25' });
        await call(updateJournalEntry, { habitGoalId: null });

        expect(getByIdForUser.callCount).to.equal(0);
        expect(writes[2].callCount).to.equal(1);
        expect(writes[3].firstCall.args[2]).to.deep.equal({ habitGoalId: null });
    });

    it('lets an entry be tagged with a habit the caller may see', async () => {
        getByIdForUser.resolves({ id: GOAL });
        const { status } = await call(createJournalEntry, { habitGoalId: GOAL, body: 'x', entryDate: '2026-12-25' });

        expect(status).to.equal(201);
        expect(writes[2].firstCall.args[0].habitGoalId).to.equal(GOAL);
    });
});
