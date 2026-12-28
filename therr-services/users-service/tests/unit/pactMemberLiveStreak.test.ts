import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { completePact } from '../../src/handlers/pacts';
import { attachPactMemberStats } from '../../src/handlers/helpers/pactMemberStats';
import { evaluateSavingsAfterCheckin } from '../../src/handlers/helpers/savings';

/**
 * Pact screens showed the stored streak of a member whose streak had ended, while that member's own
 * habit card said 0 (#3843). That the batched reads agree with the card's is in
 * tests/integration/liveStreakBatch.integration.test.ts.
 */

const ANA = 'aaaaaaaa-0000-4000-8000-00000000000a';
const BEN = 'bbbbbbbb-0000-4000-8000-00000000000b';
const DAILY = 'cccccccc-0000-4000-8000-00000000000c';
const WEEKLY = 'dddddddd-0000-4000-8000-00000000000d';
const NOW = '2026-12-23T12:00:00Z'; // a Wednesday

const streakOf = (userId: string, overrides: Record<string, any> = {}) => ({
    id: `streak-${userId}-${overrides.habitGoalId || DAILY}`,
    userId,
    habitGoalId: DAILY,
    currentStreak: 12,
    longestStreak: 20,
    isActive: true,
    lastCompletedDate: '2026-12-22',
    currentStreakStartDate: '2026-12-01',
    gracePeriodDays: 0,
    graceDaysUsed: 0,
    shieldRefilledAt: null,
    ...overrides,
});

const pactOf = (overrides: Record<string, any> = {}) => ({
    id: 'pact-1',
    habitGoalId: DAILY,
    status: 'active',
    creatorUserId: ANA,
    partnerUserId: BEN,
    startDate: '2026-12-01',
    endDate: '2027-01-15',
    members: [
        {
            id: 'member-ana', userId: ANA, role: 'creator', status: 'active',
        },
        {
            id: 'member-ben', userId: BEN, role: 'partner', status: 'active',
        },
    ],
    ...overrides,
});

describe('The streaks shown for a pact\'s members (#3843)', () => {
    let clock: sinon.SinonFakeTimers;
    let pauses: sinon.SinonStub;
    let coveringPacts: sinon.SinonStub;
    let streakRows: sinon.SinonStub;
    let findUsers: sinon.SinonStub;
    let weekRows: sinon.SinonStub;
    let wonDays: sinon.SinonStub;

    const stubStreaks = (streaks: any[], { now = NOW, timeZones = {} }: { now?: string; timeZones?: Record<string, string> } = {}) => {
        clock = sinon.useFakeTimers({ now: new Date(now), toFake: ['Date'] });
        sinon.stub(Store.users, 'getTimeZonesByIds').resolves({ [ANA]: 'UTC', [BEN]: 'UTC', ...timeZones });
        sinon.stub(Store.habitGoals, 'getByIds').resolves([
            { id: DAILY, frequencyType: 'daily' },
            { id: WEEKLY, frequencyType: 'weekly', frequencyCount: 3 },
        ] as any);
        streakRows = sinon.stub(Store.streaks, 'getByUserHabitPairs').resolves(streaks as any);
        sinon.stub(Store.habitCheckins, 'getCompletedCountsForWindows').resolves({});
        sinon.stub(Store.habitCheckins, 'getByUserAndDateRange').resolves([]);
        sinon.stub(Store.habitCheckins, 'getCompletedOnDateForPairs').resolves(new Set<string>());
        weekRows = sinon.stub(Store.habitCheckins, 'getCompletedDatesForWindows').callsFake(async (windows) => Object.fromEntries(
            windows.map(({ userId, habitGoalId }) => [`${userId}:${habitGoalId}`, ['2026-12-15']]),
        ));
        sinon.stub(Store.userHabits, 'getStartedAtForPairs').callsFake(async (pairs) => Object.fromEntries(
            pairs.map(({ userId, habitGoalId }) => [`${userId}:${habitGoalId}`, new Date('2026-11-02T12:00:00Z')]),
        ));
        pauses = sinon.stub(Store.habitPauses, 'getOverlappingForPairs').resolves([]);
        sinon.stub(Store.dailyStreakDays, 'getFrozenForUsers').resolves([]);
        coveringPacts = sinon.stub(Store.pacts, 'getCoveringByUserHabitPairs').callsFake(async (pairs) => Object.fromEntries(
            pairs.map(({ userId, habitGoalId }) => [`${userId}:${habitGoalId}`, [{ id: 'pact-1', joinedAt: null }]]),
        ));
        wonDays = sinon.stub(Store.pactStreakDays, 'getCreditedDatesByPact').resolves({});
        findUsers = sinon.stub(Store.users, 'findUsers').resolves([]);
    };

    const shown = async (pacts: any[] = [pactOf()]) => (await attachPactMemberStats(pacts))
        .map((pact) => pact.members.map((member: any) => member.currentStreak));

    afterEach(() => {
        clock.restore();
        sinon.restore();
    });

    it('shows 0 for a streak that has ended, and keeps the running one and the best one', async () => {
        stubStreaks([streakOf(ANA, { lastCompletedDate: '2026-12-18' }), streakOf(BEN, { currentStreak: 5 })]);

        const [{ members: [ana, ben] }] = await attachPactMemberStats([pactOf()]);

        expect(ana).to.include({ currentStreak: 0, storedCurrentStreak: 12, longestStreak: 20 });
        expect(ben).to.include({ currentStreak: 5, storedCurrentStreak: 5 });
    });

    it('shows 0 for a member without a streak, and for one whose streak was deactivated', async () => {
        stubStreaks([streakOf(BEN, { isActive: false })]);

        expect(await shown()).to.deep.equal([[0, 0]]);
    });

    it('keeps a streak saved by the days the pact won, by a pause, or by a Plus member\'s due freeze', async () => {
        stubStreaks([streakOf(ANA, { lastCompletedDate: '2026-12-21' })]);
        wonDays.resolves({ 'pact-1': ['2026-12-22'] });
        expect((await shown())[0][0]).to.equal(12);

        wonDays.resolves({});
        expect((await shown())[0][0]).to.equal(0);

        pauses.resolves([{
            userId: ANA, habitGoalId: DAILY, pausedOn: '2026-12-22', resumedOn: '2026-12-23',
        }]);
        expect((await shown())[0][0]).to.equal(12);

        pauses.resolves([]);
        findUsers.resolves([{ id: ANA, accessLevels: [AccessLevels.HABITS_PREMIUM] }]);
        expect((await shown())[0][0]).to.equal(12);
    });

    it('judges each member on their own local date', async () => {
        // 01:00 UTC on the 23rd: still the 22nd in Los Angeles, so only Ana has missed a day.
        const sameDay = { lastCompletedDate: '2026-12-21' };
        stubStreaks([streakOf(ANA, sameDay), streakOf(BEN, sameDay)], {
            now: '2026-12-23T01:00:00Z',
            timeZones: { [BEN]: 'America/Los_Angeles' },
        });

        expect(await shown()).to.deep.equal([[0, 12]]);
    });

    it('judges a weekly habit on the week that closed', async () => {
        stubStreaks([
            streakOf(ANA, { habitGoalId: WEEKLY, lastCompletedDate: '2026-12-15' }), // one of three that week
            streakOf(BEN, { habitGoalId: WEEKLY, lastCompletedDate: '2026-12-21' }), // this week, still open
        ]);

        expect(await shown([pactOf({ habitGoalId: WEEKLY })])).to.deep.equal([[0, 12]]);
        expect(weekRows.args).to.deep.equal([[[{
            userId: ANA, habitGoalId: WEEKLY, startDate: '2026-12-14', endDate: '2026-12-15',
        }]]]);
    });

    it('reads nothing more for streaks that are only at risk', async () => {
        stubStreaks([streakOf(ANA), streakOf(BEN)]); // yesterday, without a freeze

        expect(await shown([pactOf(), pactOf({ id: 'pact-2' })])).to.deep.equal([[12, 12], [12, 12]]);
        expect(streakRows.calledOnce).to.equal(true);
        expect(pauses.calledOnce, 'the pauses that count for the completion rates').to.equal(true);
        [coveringPacts, wonDays, findUsers, weekRows].forEach((read) => expect(read.called).to.equal(false));
    });

    it('reads as often for thirty people whose streaks ended as for one', async () => {
        const people = Array.from({ length: 30 }, (_, i) => `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`);
        stubStreaks(people.map((userId) => streakOf(userId, { lastCompletedDate: '2026-12-18' })));
        const list = people.map((userId, i) => pactOf({ id: `pact-${i}`, members: [{ id: `member-${i}`, userId, status: 'active' }] }));

        expect(await shown(list)).to.deep.equal(people.map(() => [0]));
        // Once for the streaks and once for the completion rates.
        expect(pauses.callCount).to.equal(2);
        [streakRows, coveringPacts, wonDays, findUsers].forEach((read) => expect(read.calledOnce).to.equal(true));
    });

    it('keeps the stored streak when a read fails', async () => {
        stubStreaks([streakOf(ANA, { lastCompletedDate: '2026-12-18' })]);
        coveringPacts.rejects(new Error('read pool down'));

        expect((await shown())[0][0]).to.equal(12);
    });

    it('still writes the stored streak onto a pact that is completed (open question in #3843)', async () => {
        stubStreaks([streakOf(ANA, { lastCompletedDate: '2026-12-18' }), streakOf(BEN, { currentStreak: 5 })]);
        const { members, ...pact } = pactOf();
        sinon.stub(Store.pacts, 'getById').resolves(pact as any);
        sinon.stub(Store.pactMembers, 'getByPactId').resolves(members as any);
        const update = sinon.stub(Store.pactMembers, 'update').resolves({} as any);
        sinon.stub(Store.pacts, 'complete').resolves({ id: 'pact-1', status: 'completed' } as any);
        sinon.stub(Store.habitGoals, 'getById').resolves({ id: DAILY, goalType: 'build_good' } as any);
        sinon.stub(Store.streaks, 'getByPactId').resolves([]);

        const res: any = { status: sinon.stub().returnsThis(), send: sinon.stub().returnsThis() };
        await completePact({ headers: { 'x-userid': ANA }, params: { id: 'pact-1' } } as any, res, (() => undefined) as any);

        expect(res.status.calledWith(200)).to.equal(true);
        expect(update.args.map(([id, stats]) => [id, stats.currentStreak])).to.deep.equal([['member-ana', 12], ['member-ben', 5]]);
    });

    it('does the same when a savings target completes the pact', async () => {
        stubStreaks([streakOf(ANA, { lastCompletedDate: '2026-12-18' }), streakOf(BEN, { currentStreak: 5 })]);
        const { members, ...pact } = pactOf();
        sinon.stub(Store.pactMembers, 'getByPactId').resolves(members.map((member: any) => ({ ...member, status: 'left' })) as any);
        sinon.stub(Store.habitCheckins, 'getSavingsTotalsByPactMember').resolves([{ userId: BEN, totalSaved: 100, contributionCount: 1 }] as any);
        const update = sinon.stub(Store.pactMembers, 'update').resolves({} as any);
        sinon.stub(Store.pacts, 'complete').resolves({} as any);

        const outcome = await evaluateSavingsAfterCheckin({
            goal: {
                id: DAILY, goalType: 'savings_goal', targetAmount: 100, currencyCode: 'USD', savingsTargetScope: 'group',
            },
            pacts: [pact],
            userId: BEN,
            brandVariation: 'habits',
        });

        expect(outcome?.completedPactIds).to.deep.equal(['pact-1']);
        expect(update.args.map(([id, stats]) => [id, stats.currentStreak])).to.deep.equal([['member-ana', 12], ['member-ben', 5]]);
    });
});
