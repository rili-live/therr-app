import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import runDailyHabitsDigest from '../../src/handlers/habitsDigest';

/**
 * #3285 — no streak-at-risk push names a broken streak. The stored count is only corrected at the
 * next check-in, so a member who lapsed past their freezes used to be told "your 12-day streak is
 * on the line" for a streak that check-in was about to drop to 1.
 */

const RUN_AT = new Date('2026-07-15T14:00:00.000Z');
const USER = 'aaaaaaaa-0000-4000-8000-0000000000d1';
const GOAL = 'goal-live';

const habitRow = (overrides: Record<string, any> = {}) => ({
    userId: USER,
    habitGoalId: GOAL,
    goalName: 'Read',
    frequencyType: 'daily',
    frequencyCount: 1,
    targetDaysOfWeek: null,
    cadenceEffectiveFrom: null,
    currentStreak: 12,
    streakIsActive: true,
    gracePeriodDays: 1,
    graceDaysUsed: 0,
    lastCompletedDate: '2026-07-14',
    completedToday: false,
    activePactId: null,
    ...overrides,
});

const run = async (habits: any[], pauses: any[] = [], pactDays: string[] = [], settingsTimezone = '') => {
    const calls: any[] = [];
    sinon.stub(Store.notificationQueue, 'enqueue').callsFake((_brand: any, args: any) => {
        calls.push(args);
        return Promise.resolve({ id: `row-${calls.length}` } as any);
    });
    sinon.stub(Store.pacts, 'getExpiredPacts').resolves([] as any);
    // Reads the real database when not stubbed: an unanswered invite in the local dev DB adds a row to every run.
    sinon.stub(Store.pactMembers, 'getUnansweredInvitesForReminder').resolves([] as any);
    sinon.stub(Store.pacts, 'get').resolves([] as any);
    sinon.stub(Store.users, 'findUser').resolves([{ settingsLocale: 'en-us' }] as any);
    sinon.stub(Store.users, 'getDeactivatedIds').resolves(new Set());
    sinon.stub(Store.userHabits, 'getActiveForReminders').resolves(habits as any);
    sinon.stub(Store.users, 'getHabitReminderPreferences')
        .resolves((settingsTimezone ? { [USER]: { id: USER, settingsTimezone } } : {}) as any);
    sinon.stub(Store.habitGoals, 'getByIds').resolves([{ id: GOAL, frequencyType: 'daily' }] as any);
    sinon.stub(Store.habitPauses, 'getOverlapping').resolves(pauses as any);
    sinon.stub(Store.dailyStreakDays, 'getDatesFrozenByHabit').resolves(new Set<string>());
    sinon.stub(Store.pacts, 'getActiveByUserAndHabitGoal').resolves((pactDays.length ? [{ id: 'pact-1' }] : []) as any);
    sinon.stub(Store.pacts, 'getCoveringByUserAndHabitGoal').resolves((pactDays.length ? [{ id: 'pact-1' }] : []) as any);
    sinon.stub(Store.pactStreakDays, 'getCreditedDatesForPacts').resolves(new Set(pactDays));

    await runDailyHabitsDigest(
        { headers: { 'x-brand-variation': 'habits', 'x-localecode': 'en-us' } } as any,
        { status: () => ({ send: (payload: any) => payload }) } as any,
        (() => undefined) as any,
    );
    return calls;
};

describe('Habits digest — the streak it cites is the live one (#3285)', () => {
    let clock: sinon.SinonFakeTimers;
    const lastChanceFlag = process.env.HABIT_LAST_CHANCE_REMINDERS_ENABLED;

    beforeEach(() => {
        clock = sinon.useFakeTimers({ now: RUN_AT.getTime(), toFake: ['Date'] });
        delete process.env.HABIT_PHASE_ENGINE_ENABLED;
        delete process.env.HABIT_HOURLY_MORNING_PASS_ENABLED;
        // Other digest tests turn it off and leave it off, which would hide a wrong "last chance" here.
        delete process.env.HABIT_LAST_CHANCE_REMINDERS_ENABLED;
    });

    afterEach(() => {
        if (lastChanceFlag !== undefined) {
            process.env.HABIT_LAST_CHANCE_REMINDERS_ENABLED = lastChanceFlag;
        }
        clock.restore();
        sinon.restore();
    });

    it('warns about a live streak as before (control)', async () => {
        const calls = await run([habitRow()]);
        const morning = calls.find((call) => call.dedupeKey.startsWith('checkin-nudge:'));
        expect(morning.type).to.equal('streak-at-risk');
        expect(morning.payload.streakCount).to.equal(12);
    });

    it('sends the plain reminder, and no last chance, on a day the pact has won (#3815)', async () => {
        const calls = await run([habitRow()], [], ['2026-07-15']);
        expect(calls.map((call) => call.type)).to.deep.equal(['daily-habit-reminder']);
        expect(calls[0].payload.streakCount).to.equal(0);
    });

    it('still warns in Sydney, where the push arrives the day after the one the pact won', async () => {
        const calls = await run([habitRow()], [], ['2026-07-15'], 'Australia/Sydney');
        expect(calls.map((call) => call.type)).to.include.members(['streak-at-risk', 'evening-check-in']);
    });

    it('promises no freeze that a missed day already needs (#3807)', async () => {
        // The 14th is missed, and the only freeze is for that day.
        const calls = await run([habitRow({ lastCompletedDate: '2026-07-13' })]);
        const morning = calls.find((call) => call.dedupeKey.startsWith('checkin-nudge:'));
        expect(morning.type).to.equal('streak-at-risk');
        expect(morning.payload.freezesRemaining).to.equal(0);
        expect(calls.find((call) => call.type === 'evening-check-in').payload.atStakeHabitGoalIds).to.deep.equal([GOAL]);
    });

    it('sends the plain reminder, naming no streak, once the freezes can no longer save it', async () => {
        // Last check-in 10 July, one freeze: 11–14 July missed, four periods against one freeze.
        const calls = await run([habitRow({ lastCompletedDate: '2026-07-10' })]);

        expect(calls.filter((call) => call.type === 'streak-at-risk'), 'pushed a broken streak').to.have.length(0);
        const morning = calls.find((call) => call.dedupeKey.startsWith('checkin-nudge:'));
        expect(morning.type).to.equal('daily-habit-reminder');
        expect(morning.payload.streakCount || 0).to.equal(0);
        // And no "last chance" for a streak with nothing left to lose.
        expect(calls.filter((call) => call.type === 'evening-check-in')).to.have.length(0);
    });

    it('keeps the warning when a pause excuses the gap', async () => {
        const calls = await run([habitRow({ lastCompletedDate: '2026-07-10' })], [{
            id: 'pause-1', userId: USER, habitGoalId: GOAL, pausedOn: '2026-07-11', resumedOn: '2026-07-15',
        }]);
        const morning = calls.find((call) => call.dedupeKey.startsWith('checkin-nudge:'));
        expect(morning.type).to.equal('streak-at-risk');
        expect(morning.payload.streakCount).to.equal(12);
    });

    it('names no streak in the week it began, when that was too short for the target (#3736)', async () => {
        // Friday 17 July, 5x per week, first check-in on Thursday: four days for a target of five.
        clock.setSystemTime(new Date('2026-07-17T14:00:00.000Z'));
        const weekly = {
            frequencyType: 'weekly', frequencyCount: 5, currentStreak: 1, lastCompletedDate: '2026-07-16', completionsEarlierThisWeek: 1,
        };
        const calls = await run([habitRow({ ...weekly, currentStreakStartDate: '2026-07-16' })]);

        expect(calls.map((call) => call.type)).to.deep.equal(['daily-habit-reminder']);
    });

    it('names no streak in a week with a paused day, or on the day a habit became daily (#3799)', async () => {
        // Friday 17 July, back from a pause on Wednesday, 5x per week.
        clock.setSystemTime(new Date('2026-07-17T14:00:00.000Z'));
        const old = { currentStreakStartDate: '2026-06-01', completionsEarlierThisWeek: 1 };
        const weekly = {
            ...old, frequencyType: 'weekly', frequencyCount: 5, lastCompletedDate: '2026-07-15',
        };
        const typesFor = async (row: Record<string, any>) => {
            sinon.restore();
            clock = sinon.useFakeTimers({ now: new Date('2026-07-17T14:00:00.000Z').getTime(), toFake: ['Date'] });
            return (await run([habitRow(row)])).map((call) => call.type);
        };

        expect(await typesFor({ ...weekly, lastResumedOn: '2026-07-15' })).to.deep.equal(['daily-habit-reminder']);
        expect(await typesFor({ ...weekly, lastResumedOn: '2026-07-13' })).to.include('streak-at-risk');

        const daily = { ...old, lastCompletedDate: '2026-07-16' };
        expect(await typesFor({ ...daily, cadenceEffectiveFrom: '2026-07-17' })).to.deep.equal(['daily-habit-reminder']);
        expect(await typesFor({ ...daily, cadenceEffectiveFrom: '2026-07-16' })).to.include('streak-at-risk');
    });

    it('names no streak in the week the cadence changed (#3797)', async () => {
        // Friday 17 July. The streak is old; the habit became 5x per week on Wednesday.
        clock.setSystemTime(new Date('2026-07-17T14:00:00.000Z'));
        const calls = await run([habitRow({
            frequencyType: 'weekly',
            frequencyCount: 5,
            cadenceEffectiveFrom: '2026-07-15',
            lastCompletedDate: '2026-07-15',
            completionsEarlierThisWeek: 1,
            currentStreakStartDate: '2026-06-01',
        })]);

        expect(calls.map((call) => call.type)).to.deep.equal(['daily-habit-reminder']);
    });

    it('still names one that had the whole week', async () => {
        clock.setSystemTime(new Date('2026-07-17T14:00:00.000Z'));
        const calls = await run([habitRow({
            frequencyType: 'weekly',
            frequencyCount: 5,
            currentStreak: 1,
            lastCompletedDate: '2026-07-16',
            completionsEarlierThisWeek: 1,
            currentStreakStartDate: '2026-07-13',
        })]);

        expect(calls.map((call) => call.type)).to.include('streak-at-risk');
    });
});
