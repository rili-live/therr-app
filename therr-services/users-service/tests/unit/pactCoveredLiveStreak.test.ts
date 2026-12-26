import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { createCheckin } from '../../src/handlers/habitCheckins';
import { liveStreakCountForNudge, loadLiveStreaks } from '../../src/handlers/helpers/liveStreakRead';
import { getCadence } from '../../src/utilities/habitCadence';

/**
 * A day the user's pact won is not held against their own streak at the next check-in. The screens
 * and reminders judged the same streak without those days, and showed it as broken (#3803).
 *
 * Each case puts one set of facts through both: does the live read call the streak broken, and does
 * the check-in reset it?
 */

const USER_ID = 'aaaaaaaa-0000-4000-8000-00000000000a';
const GOAL_ID = 'cccccccc-0000-4000-8000-00000000000c';
const PACT_ID = 'pact-1';
const STARTED = '2026-11-02';

const daily = { frequencyType: 'daily' };
const threePerWeek = { frequencyType: 'weekly', frequencyCount: 3 };
const monWedFri = { frequencyType: 'custom', targetDaysOfWeek: [1, 3, 5] };

interface IFacts {
    goal: Record<string, any>;
    today: string;
    lastCompletedDate: string;
    /** The user's own check-ins from the Monday of the last one's week. */
    ownDays?: string[];
    /** The days the pact won. */
    coveredDays: string[];
    freezes?: number;
    hasPact?: boolean;
}

describe('A streak that pact-covered days save (#3803)', () => {
    let clock: sinon.SinonFakeTimers | undefined;
    let resetStreak: sinon.SinonStub;
    let useGraceDay: sinon.SinonStub;

    afterEach(() => {
        clock?.restore();
        clock = undefined;
        sinon.restore();
    });

    const stubFacts = ({
        goal, today, lastCompletedDate, ownDays = [lastCompletedDate], coveredDays, freezes = 0, hasPact = true,
    }: IFacts) => {
        clock = sinon.useFakeTimers({ now: new Date(`${today}T12:00:00Z`), toFake: ['Date'] });
        const streak = {
            id: 'streak-1',
            userId: USER_ID,
            habitGoalId: GOAL_ID,
            currentStreak: 8,
            longestStreak: 8,
            isActive: true,
            lastCompletedDate,
            currentStreakStartDate: STARTED,
            gracePeriodDays: freezes,
            graceDaysUsed: 0,
        };
        const habitGoal = { id: GOAL_ID, goalType: 'build_good', ...goal };

        sinon.stub(Store.habitGoals, 'getByIds').resolves([habitGoal] as any);
        sinon.stub(Store.habitGoals, 'getByIdForUser').resolves(habitGoal as any);
        sinon.stub(Store.pacts, 'getActiveByUserAndHabitGoal').resolves((hasPact ? [{
            id: PACT_ID, creatorUserId: USER_ID, status: 'active', startDate: new Date(STARTED), currentPactStreak: 0, longestPactStreak: 0,
        }] : []) as any);
        // Both ledger reads honour their own bounds, so a wrong window fails here.
        sinon.stub(Store.pactStreakDays, 'getCreditedDatesForPacts').callsFake(async (pactIds, from, to) => new Set(
            pactIds.length ? coveredDays.filter((day) => day >= from && day <= to) : [],
        ));
        sinon.stub(Store.pactStreakDays, 'countCoveredDatesForPacts').callsFake(async (pactIds, after, before) => (
            pactIds.length ? coveredDays.filter((day) => day > after && day < before).length : 0
        ));
        sinon.stub(Store.habitPauses, 'getOverlapping').resolves([]);
        sinon.stub(Store.habitCheckins, 'getByUserAndDateRange').callsFake(async (_user, from, to) => ownDays
            .filter((day) => day >= from && day <= to)
            .map((scheduledDate) => ({ scheduledDate, status: 'completed' })) as any);
        const trackedHabit = {
            id: 'uh-1', habitGoalId: GOAL_ID, status: 'active', startedAt: new Date(`${STARTED}T12:00:00Z`),
        };
        sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves(trackedHabit as any);
        sinon.stub(Store.users, 'getUserById').resolves([{ id: USER_ID, settingsTimezone: 'UTC' }] as any);

        // The rest of the check-in, which is not under test.
        sinon.stub(Store.userHabits, 'getOrCreate').resolves(trackedHabit as any);
        sinon.stub(Store.userHabits, 'getNotificationPreferencesForPairs').resolves({} as any);
        sinon.stub(Store.users, 'findUser').resolves([] as any);
        sinon.stub(Store.habitCheckins, 'createOrUpdate').resolves({
            id: 'checkin-1', userId: USER_ID, habitGoalId: GOAL_ID, scheduledDate: today, localDate: today, status: 'completed', contributedToStreak: false,
        } as any);
        sinon.stub(Store.habitCheckins, 'update').resolves({} as any);
        sinon.stub(Store.habitCheckins, 'claimStreakContribution').resolves(true);
        sinon.stub(Store.habitCheckins, 'releaseStreakContribution').resolves(true);
        sinon.stub(Store.habitCheckins, 'countCompletedActiveMembersForPact').resolves(1);
        sinon.stub(Store.streaks, 'getOrCreate').resolves(streak as any);
        sinon.stub(Store.streaks, 'getById').resolves(streak as any);
        sinon.stub(Store.streaks, 'getDayHistory').resolves({ wasUndone: false, paidStreaks: [] } as any);
        sinon.stub(Store.streaks, 'incrementStreak').resolves({} as any);
        resetStreak = sinon.stub(Store.streaks, 'resetStreak').resolves({} as any);
        useGraceDay = sinon.stub(Store.streaks, 'useGraceDay').resolves({} as any);
        ['recordCompletion', 'recordMilestone', 'recordMissed', 'recordGraceUsed', 'recordBroken', 'update'].forEach((method) => {
            sinon.stub(Store.streaks, method as any).resolves({} as any);
        });
        sinon.stub(Store.streaks, 'hasGraceUsedForCheckin').resolves(false);
        sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves({ id: 'member-1', status: 'active' } as any);
        sinon.stub(Store.pactMembers, 'getByPactId').resolves([] as any);
        sinon.stub(Store.pactMembers, 'getByPactIds').resolves([] as any);
        sinon.stub(Store.pactMembers, 'countActiveByPactId').resolves(3);
        sinon.stub(Store.pactMembers, 'incrementCheckinStats').resolves({} as any);
        sinon.stub(Store.pactMembers, 'updateCompletionRate').resolves({} as any);
        sinon.stub(Store.pactStreakDays, 'create').resolves(undefined as any);
        sinon.stub(Store.pacts, 'updatePactStreak').resolves({} as any);
        sinon.stub(Store.userDailyStreaks, 'getOrCreate').rejects(new Error('not under test'));
        sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([] as any);
        sinon.stub(Store.checkinXpAwards, 'claim').resolves(true);

        return streak;
    };

    /** What the app shows today, and what the check-in made today does to the streak and the freezes. */
    const judge = async (facts: IFacts) => {
        const streak = stubFacts(facts);
        const live = (await loadLiveStreaks([streak], () => facts.today)).get(streak);
        const nudgeCount = await liveStreakCountForNudge(streak, getCadence(facts.goal), null, facts.today);

        let statusCode: number | undefined;
        const res = { status: (code: number) => { statusCode = code; return { send: (payload: any) => payload }; } } as any;
        await createCheckin({
            headers: { 'x-userid': USER_ID, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
            body: { habitGoalId: GOAL_ID, status: 'completed', scheduledDate: facts.today },
        } as any, res, (() => undefined) as any);
        expect(statusCode).to.equal(201);

        const wasReset = resetStreak.called;
        expect(live?.isBroken, 'the live read and the check-in disagree').to.equal(wasReset);
        expect(live?.liveStreak).to.equal(wasReset ? 0 : 8);
        expect(nudgeCount).to.equal(live?.liveStreak);
        if (!wasReset) {
            expect(live?.missedPeriods, 'freezes the check-in spends').to.equal(useGraceDay.callCount);
        }
        return live;
    };

    // 2026-12-14 and 2026-12-21 are Mondays.
    describe('a daily habit, last checked in on Monday, seen on Thursday', () => {
        const gap = { goal: daily, lastCompletedDate: '2026-12-21', today: '2026-12-24' };

        it('is not broken when the pact won both days', async () => {
            expect((await judge({ ...gap, coveredDays: ['2026-12-22', '2026-12-23'] }))?.isBroken).to.equal(false);
        });

        it('counts only the uncovered day against the freezes', async () => {
            const live = await judge({ ...gap, coveredDays: ['2026-12-22'], freezes: 1 });
            expect(live).to.include({ isBroken: false, missedPeriods: 1, risk: 'critical' });
        });

        it('is broken when one day is left uncovered and there is no freeze', async () => {
            expect((await judge({ ...gap, coveredDays: ['2026-12-22'] }))?.isBroken).to.equal(true);
        });

        it('gets no credit for the days at either end of the gap', async () => {
            const live = await judge({ ...gap, coveredDays: ['2026-12-21', '2026-12-24'] });
            expect(live).to.include({ isBroken: true, missedPeriods: 2 });
        });

        it('is judged as before with no covered days, or no pact', async () => {
            expect((await judge({ ...gap, coveredDays: [] }))?.isBroken).to.equal(true);
            clock?.restore();
            sinon.restore();
            expect((await judge({ ...gap, coveredDays: ['2026-12-22', '2026-12-23'], hasPact: false }))?.isBroken).to.equal(true);
        });
    });

    it('is not broken for a habit with fixed weekdays when the pact won the day', async () => {
        // Monday, then nothing on Wednesday, seen on Friday.
        const gap = { goal: monWedFri, lastCompletedDate: '2026-12-21', today: '2026-12-25' };
        expect((await judge({ ...gap, coveredDays: ['2026-12-23'] }))?.isBroken).to.equal(false);
    });

    describe('a 3x per week habit, last checked in two weeks ago', () => {
        // One check-in of their own in the week of the 7th, none in the week of the 14th.
        const gap = {
            goal: threePerWeek, lastCompletedDate: '2026-12-09', ownDays: ['2026-12-07', '2026-12-08', '2026-12-09'], today: '2026-12-22',
        };

        it('is not broken when the pact filled the empty week', async () => {
            expect((await judge({ ...gap, coveredDays: ['2026-12-14', '2026-12-16', '2026-12-18'] }))?.isBroken).to.equal(false);
        });

        it('adds covered days to the week of the last check-in, without counting a shared day twice', async () => {
            const filled = ['2026-12-14', '2026-12-16', '2026-12-18'];
            const short = { ...gap, ownDays: ['2026-12-08', '2026-12-09'] };
            expect((await judge({ ...short, coveredDays: ['2026-12-07', ...filled] }))?.isBroken).to.equal(false);
            clock?.restore();
            sinon.restore();
            expect((await judge({ ...short, coveredDays: ['2026-12-09', ...filled] }))?.isBroken).to.equal(true);
        });

        it('is broken when the covered days leave the week short', async () => {
            expect((await judge({ ...gap, coveredDays: ['2026-12-14', '2026-12-16'] }))?.isBroken).to.equal(true);
        });
    });

    it('keeps the stored streak when the covered days can\'t be read', async () => {
        const streak = stubFacts({
            goal: daily, lastCompletedDate: '2026-12-21', today: '2026-12-24', coveredDays: [],
        });
        (Store.pactStreakDays.getCreditedDatesForPacts as sinon.SinonStub).rejects(new Error('db down'));
        const live = (await loadLiveStreaks([streak], () => '2026-12-24')).get(streak);
        expect(live).to.include({ liveStreak: 8, isBroken: false });
    });
});
