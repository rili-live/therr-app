import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels, PushNotifications } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { clearPactPledge, honourPactPledge, setPactPledge } from '../../src/handlers/pacts';
import { withPledgeOutcomes } from '../../src/handlers/helpers/pledgeMisses';
import { runPledgeVerdictPass } from '../../src/handlers/helpers/pledgeVerdictDigest';

/**
 * Charity pledges, Phase A (WORK_IN_PROGRESS § 2.8, #2990) — the endpoint and the digest pass.
 * The verdict rules themselves are pinned in pledgeVerdict.test.ts; these cover the code that
 * reads, gates and queues around them.
 */

const MEMBER = 'aaaaaaaa-0000-4000-8000-00000000000a';
const PACT_ID = 'pact-1';
const HABIT_GOAL_ID = 'habit-goal-1';

const buildRes = () => {
    const captured: { statusCode?: number; body?: any } = {};
    return {
        captured,
        res: {
            status: (statusCode: number) => {
                captured.statusCode = statusCode;
                return { send: (payload: any) => { captured.body = payload; return payload; } };
            },
        } as any,
    };
};

const call = async (handler: any, body: any = {}) => {
    const { captured, res } = buildRes();
    await handler({
        headers: { 'x-userid': MEMBER, 'x-localecode': 'en-us', 'x-brand-variation': 'habits' },
        params: { id: PACT_ID },
        body,
    } as any, res, (() => undefined) as any);
    return captured;
};

describe('PUT /habits/pacts/:id/pledge', () => {
    let setPledge: sinon.SinonStub;

    const stub = ({ pact = { id: PACT_ID, status: 'active' }, member = { status: 'active', pledge: null } }: any = {}) => {
        sinon.stub(Store.pacts, 'getById').resolves(pact);
        sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves(member);
        setPledge = sinon.stub(Store.pactMembers, 'setPledge').callsFake(async (_p, _u, pledge) => ({ pledge }) as any);
    };

    afterEach(() => sinon.restore());

    it('stores the caller\'s own pledge, dated now', async () => {
        stub();
        const result = await call(setPactPledge, { amount: 5, charityKey: 'direct_relief' });

        expect(result.statusCode).to.equal(200);
        const [pactId, userId, pledge] = setPledge.firstCall.args;
        expect(pactId).to.equal(PACT_ID);
        expect(userId).to.equal(MEMBER);
        expect(pledge).to.include({ amount: 5, charityKey: 'direct_relief' });
        expect(new Date(pledge.pledgedAt).getTime()).to.be.closeTo(Date.now(), 5000);
    });

    it('keeps the original pledgedAt when the pledge is edited, so an edit does not postpone it', async () => {
        stub({ member: { status: 'active', pledge: { amount: 5, charityKey: 'wwf', pledgedAt: '2026-09-01T00:00:00.000Z' } } });
        await call(setPactPledge, { amount: 10, charityKey: 'unicef_usa' });

        expect(setPledge.firstCall.args[2]).to.deep.equal({
            amount: 10,
            charityKey: 'unicef_usa',
            pledgedAt: '2026-09-01T00:00:00.000Z',
        });
    });

    it('rejects a charity outside the curated list', async () => {
        stub();
        const result = await call(setPactPledge, { amount: 5, charityKey: 'my_cousin' });

        expect(result.statusCode).to.equal(400);
        expect(setPledge.called).to.equal(false);
    });

    it('rejects a fractional, zero or oversized amount', async () => {
        stub();
        const results = await Promise.all([2.5, 0, 501, 'lots'].map((amount) => call(setPactPledge, { amount, charityKey: 'wwf' })));

        results.forEach((result) => expect(result.statusCode).to.equal(400));
        expect(setPledge.called).to.equal(false);
    });

    it('refuses a caller who is not an active member — a pledge is only ever one\'s own', async () => {
        stub({ member: { status: 'pending', pledge: null } });
        const result = await call(setPactPledge, { amount: 5, charityKey: 'wwf' });

        expect(result.statusCode).to.equal(403);
        expect(setPledge.called).to.equal(false);
    });

    it('refuses a pact that has finished', async () => {
        stub({ pact: { id: PACT_ID, status: 'expired' } });
        const result = await call(setPactPledge, { amount: 5, charityKey: 'wwf' });

        expect(result.statusCode).to.equal(409);
        expect(setPledge.called).to.equal(false);
    });

    it('clears the pledge on DELETE', async () => {
        stub({ member: { status: 'active', pledge: { amount: 5, charityKey: 'wwf', pledgedAt: '2026-09-01T00:00:00.000Z' } } });
        const result = await call(clearPactPledge);

        expect(result.statusCode).to.equal(200);
        expect(setPledge.firstCall.args).to.deep.equal([PACT_ID, MEMBER, null]);
    });
});

describe('PUT /habits/pacts/:id/pledge/honour', () => {
    afterEach(() => sinon.restore());

    it('records the caller\'s own week and answers with the miss', async () => {
        const honour = sinon.stub(Store.pledgeMisses, 'honour').resolves({
            id: 'miss-1',
            pactId: PACT_ID,
            userId: MEMBER,
            weekStart: '2026-09-21',
            amount: 5,
            charityKey: 'wwf',
            honouredAt: new Date('2026-09-28T16:00:00.000Z'),
            createdAt: new Date('2026-09-28T15:00:00.000Z'),
        });
        const result = await call(honourPactPledge, { weekStartDate: '2026-09-21', userId: 'someone-else' });

        expect(honour.firstCall.args).to.deep.equal([PACT_ID, MEMBER, '2026-09-21']);
        expect(result.statusCode).to.equal(200);
        expect(result.body).to.deep.equal({
            pactId: PACT_ID,
            miss: {
                weekStartDate: '2026-09-21', amount: 5, charityKey: 'wwf', honouredAt: '2026-09-28T16:00:00.000Z',
            },
        });
    });

    it('answers 404 for a week with no recorded miss', async () => {
        sinon.stub(Store.pledgeMisses, 'honour').resolves(undefined);
        const result = await call(honourPactPledge, { weekStartDate: '2026-09-21' });

        expect(result.statusCode).to.equal(404);
    });

    it('never sends an unusable date to the database', async () => {
        const honour = sinon.stub(Store.pledgeMisses, 'honour').resolves(undefined);
        const results = await Promise.all([undefined, 'last week', 20260921].map((weekStartDate) => call(honourPactPledge, { weekStartDate })));

        results.forEach((result) => expect(result.statusCode).to.equal(404));
        expect(honour.called).to.equal(false);
    });
});

describe('withPledgeOutcomes', () => {
    const PARTNER = 'bbbbbbbb-0000-4000-8000-00000000000b';
    const pact = { id: PACT_ID, members: [{ userId: MEMBER }, { userId: PARTNER }] };
    const row = (userId: string, weekStart: string, honouredAt: Date | null) => ({
        id: `${userId}-${weekStart}`, pactId: PACT_ID, userId, weekStart, amount: 5, charityKey: 'wwf', honouredAt, createdAt: new Date(),
    }) as any;

    afterEach(() => sinon.restore());

    it('shows the viewer their latest open miss, and partners only what was honoured', async () => {
        sinon.stub(Store.pledgeMisses, 'getRecentByPact').resolves([
            row(MEMBER, '2026-09-21', null),
            row(PARTNER, '2026-09-21', null),
            row(MEMBER, '2026-09-14', null),
            row(PARTNER, '2026-09-14', new Date('2026-09-22T10:00:00.000Z')),
        ]);
        const result = await withPledgeOutcomes(pact, MEMBER);

        expect(result.myPledgeMiss).to.include({ weekStartDate: '2026-09-21', honouredAt: null });
        expect(result.members[0].honouredPledge).to.equal(null);
        expect(result.members[1].honouredPledge).to.include({ weekStartDate: '2026-09-14', honouredAt: '2026-09-22T10:00:00.000Z' });
        // The partner's unanswered week must appear nowhere in what the viewer receives.
        expect(JSON.stringify(result.members)).to.not.contain('2026-09-21');
    });

    it('returns the pact unchanged when the read fails', async () => {
        sinon.stub(Store.pledgeMisses, 'getRecentByPact').rejects(new Error('relation does not exist'));

        expect(await withPledgeOutcomes(pact, MEMBER)).to.equal(pact);
    });
});

describe('runPledgeVerdictPass', () => {
    // Monday 2026-09-28, 15:00 UTC — Monday morning in Chicago. The closed week is 09-21 → 09-27.
    const MONDAY = new Date('2026-09-28T15:00:00.000Z');
    const TUESDAY = new Date('2026-09-29T15:00:00.000Z');
    let recordMiss: sinon.SinonStub;

    const pledgedMember = {
        pactMemberId: 'pm-1',
        pactId: PACT_ID,
        userId: MEMBER,
        habitGoalId: HABIT_GOAL_ID,
        pledge: { amount: 5, charityKey: 'direct_relief', pledgedAt: '2026-09-01T00:00:00.000Z' },
        pactStartDate: '2026-09-01',
        settingsTimezone: 'America/Chicago',
    };

    const checkin = (day: number) => ({ status: 'completed', scheduledDate: `2026-09-${20 + day}` });

    const stub = ({
        checkins = [1, 2, 3, 4, 5, 6, 7].map(checkin),
        streak = {
            id: 'streak-1', currentStreak: 10, gracePeriodDays: 0, graceDaysUsed: 0,
        },
        preferences = {},
        pauses = [],
        goal = { frequencyType: 'daily' },
        isPlus = false,
        wonDaysByPact = {},
        history = [],
    }: any = {}) => {
        sinon.stub(Store.pactMembers, 'getPledgedMembersForVerdict').resolves([pledgedMember] as any);
        sinon.stub(Store.habitGoals, 'getByIds').resolves([{ id: HABIT_GOAL_ID, name: 'Morning run', ...goal }] as any);
        sinon.stub(Store.users, 'getHabitReminderPreferences')
            .resolves({ [MEMBER]: { id: MEMBER, settingsTimezone: 'America/Chicago', ...preferences } } as any);
        sinon.stub(Store.habitCheckins, 'getByUserAndDateRange').resolves(checkins);
        // Running and ended pacts alike (#3832); the store's own test covers which ones.
        sinon.stub(Store.pacts, 'getCoveringByUserAndHabitGoal')
            .resolves(Object.keys(wonDaysByPact).map((id) => ({ id, joinedAt: null })));
        sinon.stub(Store.pactStreakDays, 'getCreditedDatesForPacts').callsFake(async (pactIds, from, to) => new Set<string>(
            pactIds.flatMap((id) => wonDaysByPact[id] || []).filter((day) => day >= from && day <= to),
        ));
        sinon.stub(Store.users, 'findUser')
            .resolves([{ id: MEMBER, accessLevels: isPlus ? [AccessLevels.HABITS_PREMIUM] : [] }] as any);
        sinon.stub(Store.users, 'getUserById').resolves([{ id: MEMBER, settingsTimezone: 'America/Chicago' }] as any);
        sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves({ startedAt: new Date('2026-08-03T15:00:00Z') } as any);
        sinon.stub(Store.streaks, 'getByUserAndHabit').resolves(streak as any);
        sinon.stub(Store.streaks, 'getHistoryByStreakId').resolves(history);
        sinon.stub(Store.habitPauses, 'getOverlapping').resolves(pauses);
        sinon.stub(Store.dailyStreakDays, 'getDatesFrozenByHabit').resolves(new Set<string>());
        recordMiss = sinon.stub(Store.pledgeMisses, 'create').resolves({ id: 'miss-1' } as any);
    };

    afterEach(() => sinon.restore());

    it('queues one pledgeMissed on the member\'s Monday for an uncovered miss', async () => {
        stub({ checkins: [1, 2, 3, 4, 5].map(checkin) });
        const queue = sinon.stub().resolves('queued');

        const counters = await runPledgeVerdictPass(queue, MONDAY);

        expect(counters.pledgeMissesQueued).to.equal(1);
        expect(queue.calledOnce).to.equal(true);
        const [toUserId, type, dedupeKey, extras] = queue.firstCall.args;
        expect(toUserId).to.equal(MEMBER);
        expect(type).to.equal(PushNotifications.Types.pledgeMissed);
        expect(dedupeKey).to.equal('pledge-missed:pact-1:2026-09-21');
        expect(extras).to.include({
            pactId: PACT_ID,
            habitName: 'Morning run',
            weekStartDate: '2026-09-21',
            pledgeAmount: 5,
            charityKey: 'direct_relief',
        });
    });

    it('stays silent for a week the streak freeze covers', async () => {
        stub({
            checkins: [1, 2, 3, 4, 5, 6].map(checkin),
            streak: {
                id: 'streak-1', currentStreak: 10, gracePeriodDays: 1, graceDaysUsed: 0,
            },
        });
        const queue = sinon.stub().resolves('queued');

        const counters = await runPledgeVerdictPass(queue, MONDAY);

        expect(counters.pledgeVerdictsCovered).to.equal(1);
        expect(queue.called).to.equal(false);
        expect(recordMiss.called).to.equal(false);
    });

    describe('a Plus member\'s due weekly freeze (#3844)', () => {
        const lapsed = (lastCompletedDate: string, overrides = {}) => ({
            id: 'streak-1',
            userId: MEMBER,
            habitGoalId: HABIT_GOAL_ID,
            currentStreak: 10,
            isActive: true,
            currentStreakStartDate: '2026-08-03',
            lastCompletedDate,
            gracePeriodDays: 2,
            graceDaysUsed: 2,
            shieldRefilledAt: null,
            ...overrides,
        });
        const missedSunday = { checkins: [1, 2, 3, 4, 5, 6].map(checkin), streak: lapsed('2026-09-26') };

        const run = async (facts: any) => {
            stub(facts);
            const queue = sinon.stub().resolves('queued');
            const counters = await runPledgeVerdictPass(queue, MONDAY);
            expect(counters.pledgeErrors).to.equal(0);
            expect(queue.called).to.equal(recordMiss.called);
            return counters;
        };

        it('covers the week the next check-in will save, and says nothing', async () => {
            const counters = await run({ ...missedSunday, isPlus: true });

            expect(counters.pledgeVerdictsCovered).to.equal(1);
            expect(recordMiss.called).to.equal(false);
        });

        it('covers it when the freeze grows the pool instead of giving a spent one back', async () => {
            const streak = lapsed('2026-09-26', { gracePeriodDays: 0, graceDaysUsed: 0 });
            expect((await run({ ...missedSunday, streak, isPlus: true })).pledgeVerdictsCovered).to.equal(1);
        });

        it('is still a miss without Plus, or when this week\'s freeze was already given', async () => {
            expect((await run(missedSunday)).pledgeMissesQueued).to.equal(1);
            sinon.restore();

            const streak = lapsed('2026-09-26', { shieldRefilledAt: new Date() });
            expect((await run({ ...missedSunday, streak, isPlus: true })).pledgeMissesQueued).to.equal(1);
        });

        it('counts a freeze that falls due later that Monday, but not one due on Tuesday', async () => {
            // Refilled a week before Monday 18:00 in Chicago, then a week before Tuesday 00:30.
            const dueTonight = lapsed('2026-09-26', { shieldRefilledAt: new Date('2026-09-21T23:00:00.000Z') });
            expect((await run({ ...missedSunday, streak: dueTonight, isPlus: true })).pledgeVerdictsCovered).to.equal(1);
            sinon.restore();

            const dueTomorrow = lapsed('2026-09-26', { shieldRefilledAt: new Date('2026-09-22T05:30:00.000Z') });
            expect((await run({ ...missedSunday, streak: dueTomorrow, isPlus: true })).pledgeMissesQueued).to.equal(1);
        });

        it('is still a miss when the gap is longer than the freeze', async () => {
            const facts = { checkins: [1, 2, 3, 4, 5].map(checkin), streak: lapsed('2026-09-25'), isPlus: true };
            expect((await run(facts)).pledgeMissesQueued).to.equal(1);
        });

        it('is still a miss when the streak was reset inside the week', async () => {
            const history = [{ eventType: 'missed', eventDate: '2026-09-24' }];
            const facts = {
                ...missedSunday, checkins: [1, 2, 4, 5, 6].map(checkin), history, isPlus: true,
            };
            expect((await run(facts)).pledgeMissesQueued).to.equal(1);
        });

        it('covers one short week of a weekly target, but not every week after the member stops', async () => {
            const goal = { frequencyType: 'weekly', frequencyCount: 3 };
            const oneShortWeek = {
                goal, checkins: [2].map(checkin), streak: lapsed('2026-09-22'), isPlus: true,
            };
            expect((await run(oneShortWeek)).pledgeVerdictsCovered).to.equal(1);
            sinon.restore();

            const stopped = {
                goal, checkins: [], streak: lapsed('2026-09-06'), isPlus: true,
            };
            expect((await run(stopped)).pledgeMissesQueued).to.equal(1);
        });

        it('calls no miss when Plus cannot be read, and counts the error', async () => {
            stub({ ...missedSunday, isPlus: true });
            (Store.users.findUser as sinon.SinonStub).rejects(new Error('connection terminated'));
            const queue = sinon.stub().resolves('queued');

            const counters = await runPledgeVerdictPass(queue, MONDAY);

            expect(counters.pledgeErrors).to.equal(1);
            expect(queue.called).to.equal(false);
            expect(recordMiss.called).to.equal(false);
        });
    });

    it('lets a stored freeze cover one short week, but not every week after the member stops (#3847)', async () => {
        const run = async (lastCompletedDate: string, checkins: any[]) => {
            stub({
                goal: { frequencyType: 'weekly', frequencyCount: 3 },
                checkins,
                streak: {
                    id: 'streak-1',
                    userId: MEMBER,
                    habitGoalId: HABIT_GOAL_ID,
                    currentStreak: 10,
                    isActive: true,
                    currentStreakStartDate: '2026-08-03',
                    lastCompletedDate,
                    gracePeriodDays: 1,
                    graceDaysUsed: 0,
                },
            });
            const counters = await runPledgeVerdictPass(sinon.stub().resolves('queued'), MONDAY);
            sinon.restore();
            expect(counters.pledgeErrors).to.equal(0);
            return counters;
        };

        expect((await run('2026-09-22', [checkin(2)])).pledgeVerdictsCovered).to.equal(1);
        expect((await run('2026-09-06', [])).pledgeMissesQueued).to.equal(1);
    });

    it('does not judge a weekly target in the week the member began, or began again (#3847)', async () => {
        const run = async (currentStreakStartDate: string, habitStartedAt = '2026-08-03T15:00:00Z') => {
            stub({
                goal: { frequencyType: 'weekly', frequencyCount: 3 },
                checkins: [checkin(4)],
                streak: {
                    id: 'streak-1',
                    userId: MEMBER,
                    habitGoalId: HABIT_GOAL_ID,
                    currentStreak: 1,
                    isActive: true,
                    currentStreakStartDate,
                    lastCompletedDate: '2026-09-24',
                    gracePeriodDays: 0,
                    graceDaysUsed: 0,
                },
            });
            (Store.userHabits.getByUserAndHabit as sinon.SinonStub).resolves({ startedAt: new Date(habitStartedAt) });
            const counters = await runPledgeVerdictPass(sinon.stub().resolves('queued'), MONDAY);
            sinon.restore();
            expect(counters.pledgeErrors).to.equal(0);
            return counters;
        };

        expect((await run('2026-09-24')).pledgeVerdictsNotJudged).to.equal(1);
        // 03:00 UTC on Tuesday is still Monday evening in Chicago, so the whole week was theirs.
        expect((await run('2026-09-01', '2026-09-22T03:00:00Z')).pledgeMissesQueued).to.equal(1);
        expect((await run('2026-09-01', '2026-09-22T15:00:00Z')).pledgeVerdictsNotJudged).to.equal(1);
    });

    it('calls no miss when the streak cannot be confirmed, and counts the error', async () => {
        const streak = {
            id: 'streak-1',
            userId: MEMBER,
            habitGoalId: HABIT_GOAL_ID,
            currentStreak: 10,
            lastCompletedDate: '2026-09-26',
            gracePeriodDays: 0,
            graceDaysUsed: 0,
        };
        stub({ checkins: [1, 2, 3, 4, 5, 6].map(checkin), streak, isPlus: true });
        // The week's own reads succeed; the later one, over the whole gap, does not.
        (Store.habitPauses.getOverlapping as sinon.SinonStub).onSecondCall().rejects(new Error('connection terminated'));
        const queue = sinon.stub().resolves('queued');

        const counters = await runPledgeVerdictPass(queue, MONDAY);

        expect(counters.pledgeErrors).to.equal(1);
        expect(counters.pledgeVerdictsCovered).to.equal(0);
        expect(queue.called).to.equal(false);
    });

    it('still calls a miss no freeze can change when Plus cannot be read', async () => {
        stub({ checkins: [] });
        (Store.users.findUser as sinon.SinonStub).rejects(new Error('connection terminated'));

        const counters = await runPledgeVerdictPass(sinon.stub().resolves('queued'), MONDAY);

        expect(counters.pledgeMissesQueued).to.equal(1);
        expect(counters.pledgeErrors).to.equal(0);
    });

    it('counts a day won by another of the member\'s pacts on the same habit (#3844)', async () => {
        const checkins = [1, 2, 3, 4, 5, 6].map(checkin);
        stub({ checkins, wonDaysByPact: { [PACT_ID]: [], 'pact-2': ['2026-09-27'] } });
        const queue = sinon.stub().resolves('queued');

        const counters = await runPledgeVerdictPass(queue, MONDAY);

        expect(counters.pledgeVerdictsKept).to.equal(1);
        expect(queue.called).to.equal(false);
    });

    it('counts the pledged pact\'s own days once its end date has passed', async () => {
        const checkins = [1, 2, 3, 4, 5, 6].map(checkin);
        stub({ checkins, wonDaysByPact: { [PACT_ID]: ['2026-09-27'] } });

        const counters = await runPledgeVerdictPass(sinon.stub().resolves('queued'), MONDAY);

        expect(counters.pledgeVerdictsKept).to.equal(1);
    });

    it('stays silent for a week the habit was paused', async () => {
        stub({
            checkins: [],
            pauses: [{
                userId: MEMBER, habitGoalId: HABIT_GOAL_ID, pausedOn: '2026-09-18', resumedOn: null,
            }],
        });
        const queue = sinon.stub().resolves('queued');

        const counters = await runPledgeVerdictPass(queue, MONDAY);

        expect(counters.pledgeVerdictsNotJudged).to.equal(1);
        expect(queue.called).to.equal(false);
        expect(recordMiss.called).to.equal(false);
    });

    it('calls no miss when the pauses cannot be read, and counts the error', async () => {
        stub({ checkins: [] });
        (Store.habitPauses.getOverlapping as sinon.SinonStub).rejects(new Error('connection terminated'));
        const queue = sinon.stub().resolves('queued');

        const counters = await runPledgeVerdictPass(queue, MONDAY);

        expect(counters.pledgeErrors).to.equal(1);
        expect(queue.called).to.equal(false);
        expect(recordMiss.called).to.equal(false);
    });

    it('stays silent for a kept week', async () => {
        stub();
        const queue = sinon.stub().resolves('queued');

        const counters = await runPledgeVerdictPass(queue, MONDAY);

        expect(counters.pledgeVerdictsKept).to.equal(1);
        expect(queue.called).to.equal(false);
    });

    it('reads nothing further on a day that is not the member\'s Monday', async () => {
        stub({ checkins: [] });
        const queue = sinon.stub().resolves('queued');

        const counters = await runPledgeVerdictPass(queue, TUESDAY);

        expect(counters.pledgeMembersEvaluated).to.equal(1);
        expect(counters.pledgeMembersOnVerdictDay).to.equal(0);
        expect((Store.habitCheckins.getByUserAndDateRange as sinon.SinonStub).called).to.equal(false);
        expect(queue.called).to.equal(false);
    });

    it('honours the account-wide habits push switch', async () => {
        stub({ checkins: [], preferences: { settingsPushHabitReminders: false } });
        const queue = sinon.stub().resolves('queued');

        const counters = await runPledgeVerdictPass(queue, MONDAY);

        expect(counters.pledgeMissesMutedByPreference).to.equal(1);
        expect(queue.called).to.equal(false);
        // Muting the push does not hide the miss: the pact screen still has to show it.
        expect(recordMiss.calledOnce).to.equal(true);
    });

    it('records the miss with the pledge as it stood that week', async () => {
        stub({ checkins: [] });
        const counters = await runPledgeVerdictPass(sinon.stub().resolves('queued'), MONDAY);

        expect(counters.pledgeMissesRecorded).to.equal(1);
        expect(recordMiss.firstCall.args[0]).to.deep.equal({
            pactId: PACT_ID, userId: MEMBER, weekStart: '2026-09-21', amount: 5, charityKey: 'direct_relief',
        });
    });

    it('still sends the reminder when the miss cannot be recorded', async () => {
        stub({ checkins: [] });
        recordMiss.rejects(new Error('relation does not exist'));
        const queue = sinon.stub().resolves('queued');

        const counters = await runPledgeVerdictPass(queue, MONDAY);

        expect(queue.calledOnce).to.equal(true);
        expect(counters.pledgeMissesQueued).to.equal(1);
        expect(counters.pledgeErrors).to.equal(1);
    });

    it('counts a duplicate as a dedupe and a failed enqueue as an error, never the other way round', async () => {
        stub({ checkins: [] });
        const duplicate = await runPledgeVerdictPass(sinon.stub().resolves('duplicate'), MONDAY);
        sinon.restore();
        stub({ checkins: [] });
        const failed = await runPledgeVerdictPass(sinon.stub().resolves('failed'), MONDAY);

        expect(duplicate.pledgeMissesDeduped).to.equal(1);
        expect(duplicate.pledgeErrors).to.equal(0);
        expect(failed.pledgeErrors).to.equal(1);
        expect(failed.pledgeMissesDeduped).to.equal(0);
    });

    it('does nothing when the kill switch is off', async () => {
        const previous = process.env.HABIT_PLEDGE_VERDICTS_ENABLED;
        process.env.HABIT_PLEDGE_VERDICTS_ENABLED = 'false';
        const read = sinon.stub(Store.pactMembers, 'getPledgedMembersForVerdict').resolves([]);
        try {
            await runPledgeVerdictPass(sinon.stub(), MONDAY);
            expect(read.called).to.equal(false);
        } finally {
            if (previous === undefined) {
                delete process.env.HABIT_PLEDGE_VERDICTS_ENABLED;
            } else {
                process.env.HABIT_PLEDGE_VERDICTS_ENABLED = previous;
            }
        }
    });
});
