import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { createCheckin } from '../../src/handlers/habitCheckins';

/**
 * IAP-01 (#3491): the check-in writes the streak history rows the streak survival curve and
 * the monetization readiness report read — one `broken` row when a lapse the freezes cannot
 * cover resets a streak, and one `freeze_earned` row when a 7+ day milestone grants a freeze.
 * Both are measurement only, so neither may fail the check-in.
 *
 * Setup mirrors handlers-habits-checkin-earlier-day.test.ts.
 */

const USER_ID = 'aaaaaaaa-0000-4000-8000-00000000000a';
const GOAL_ID = 'bbbbbbbb-0000-4000-8000-00000000000b';
const STREAK_ID = 'dddddddd-0000-4000-8000-00000000000d';

const shiftDays = (date: string, days: number) => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
};

// The test user's zone is UTC, so the server's "today" for them is the UTC date.
const TODAY = new Date().toISOString().slice(0, 10);
const YESTERDAY = shiftDays(TODAY, -1);
const TWO_DAYS_AGO = shiftDays(TODAY, -2);
const THREE_DAYS_AGO = shiftDays(TODAY, -3);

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

const callHandler = async (scheduledDate: string, extraBody: Record<string, any> = {}) => {
    const { captured, res } = buildRes();
    await createCheckin({
        headers: { 'x-userid': USER_ID, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
        body: {
            habitGoalId: GOAL_ID, status: 'completed', scheduledDate, ...extraBody,
        },
    } as any, res, (() => undefined) as any);
    return captured;
};

describe('createCheckin — streak history events for the streak economy (#3491)', () => {
    let incrementStreak: sinon.SinonStub;
    let resetStreak: sinon.SinonStub;
    let useGraceDay: sinon.SinonStub;
    let recordBroken: sinon.SinonStub;
    let recordFreezeEarned: sinon.SinonStub;
    let streakUpdate: sinon.SinonStub;

    const setup = ({
        checkinDate,
        contributedToStreak,
        streak,
        pacts = [] as any[],
        settingsTimezone = 'UTC' as string | null,
    }: {
        checkinDate: string;
        contributedToStreak: boolean;
        streak: Record<string, any>;
        pacts?: any[];
        settingsTimezone?: string | null;
    }) => {
        sinon.stub(Store.habitGoals, 'getByIdForUser').resolves({ id: GOAL_ID, goalType: 'build_good', frequencyType: 'daily' } as any);
        sinon.stub(Store.pacts, 'getActiveByUserAndHabitGoal').resolves(pacts);
        sinon.stub(Store.pacts, 'getCoveringByUserAndHabitGoal').resolves(pacts);
        sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves({ id: 'uh-1', habitGoalId: GOAL_ID, status: 'active' } as any);
        sinon.stub(Store.userHabits, 'getOrCreate').resolves({ id: 'uh-1' } as any);
        sinon.stub(Store.userHabits, 'getNotificationPreferencesForPairs').resolves({} as any);
        sinon.stub(Store.users, 'getUserById').resolves([{ id: USER_ID, settingsTimezone }] as any);
        sinon.stub(Store.users, 'setTimezoneIfUnset').resolves(true);
        sinon.stub(Store.users, 'findUser').resolves([] as any);
        sinon.stub(Store.habitCheckins, 'createOrUpdate').resolves({
            id: 'checkin-1',
            userId: USER_ID,
            habitGoalId: GOAL_ID,
            scheduledDate: checkinDate,
            localDate: checkinDate,
            status: 'completed',
            contributedToStreak,
        } as any);
        sinon.stub(Store.habitCheckins, 'update').resolves({} as any);
        // The claim succeeds only for a row the upsert returned uncredited — as in Postgres,
        // where its WHERE "contributedToStreak" = false matches nothing otherwise.
        sinon.stub(Store.habitCheckins, 'claimStreakContribution').resolves(!contributedToStreak);
        sinon.stub(Store.habitCheckins, 'releaseStreakContribution').resolves(true);
        sinon.stub(Store.habitCheckins, 'getByUserAndDateRange').resolves([]);
        sinon.stub(Store.habitCheckins, 'countCompletedActiveMembersForPact').resolves(2);

        sinon.stub(Store.streaks, 'getOrCreate').resolves({ id: STREAK_ID, ...streak } as any);
        sinon.stub(Store.streaks, 'getById').resolves({ id: STREAK_ID, ...streak } as any);
        incrementStreak = sinon.stub(Store.streaks, 'incrementStreak').resolves({} as any);
        resetStreak = sinon.stub(Store.streaks, 'resetStreak').resolves({} as any);
        useGraceDay = sinon.stub(Store.streaks, 'useGraceDay').resolves({} as any);
        sinon.stub(Store.streaks, 'recordCompletion').resolves({} as any);
        sinon.stub(Store.streaks, 'recordMilestone').resolves({} as any);
        sinon.stub(Store.streaks, 'recordMissed').resolves({} as any);
        sinon.stub(Store.streaks, 'recordGraceUsed').resolves({} as any);
        recordBroken = sinon.stub(Store.streaks, 'recordBroken').resolves({} as any);
        recordFreezeEarned = sinon.stub(Store.streaks, 'recordFreezeEarned').resolves({} as any);
        streakUpdate = sinon.stub(Store.streaks, 'update').resolves({} as any);
        sinon.stub(Store.streaks, 'hasGraceUsedForCheckin').resolves(false);
        // Read only when there is a gap to judge. Unstubbed, it reaches whatever database the
        // runner has: a local dev DB answers with no rows, but CI has none, so it threw and the
        // handler answered 500 before spending a freeze — a 500 the gap tests could not tell
        // apart from the one they force.
        sinon.stub(Store.habitPauses, 'getOverlapping').resolves([]);
        sinon.stub(Store.dailyStreakDays, 'getDatesFrozenByHabit').resolves(new Set<string>());

        sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves({ id: 'member-1', status: 'active' } as any);
        sinon.stub(Store.pactMembers, 'getByPactId').resolves([] as any);
        sinon.stub(Store.pactMembers, 'getByPactIds').resolves([] as any);
        sinon.stub(Store.pactMembers, 'countActiveByPactId').resolves(2);
        sinon.stub(Store.pactMembers, 'incrementCheckinStats').resolves({} as any);
        sinon.stub(Store.pactMembers, 'updateCompletionRate').resolves({} as any);
        sinon.stub(Store.pactStreakDays, 'getCreditedDatesForPacts').resolves(new Set());
        sinon.stub(Store.pactStreakDays, 'create').resolves({ id: 'psd-1' } as any);
        sinon.stub(Store.pacts, 'updatePactStreak').resolves({} as any);

        // Everything after the per-habit streak — XP, achievements, the app-level daily streak —
        // is best-effort and swallows its own failures. Failing them fast keeps this test on the
        // decisions it is about rather than modelling the daily-streak ledger.
        sinon.stub(Store.userDailyStreaks, 'getOrCreate').rejects(new Error('not under test'));
        sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([] as any);
        sinon.stub(Store.checkinXpAwards, 'claim').resolves(true);
    };

    afterEach(() => {
        sinon.restore();
    });

    it('writes exactly one broken row, with the old length, when a lapse exhausts the freezes', async () => {
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            streak: {
                currentStreak: 9, longestStreak: 9, lastCompletedDate: THREE_DAYS_AGO, gracePeriodDays: 1, graceDaysUsed: 0,
            },
        });

        const captured = await callHandler(TODAY);

        expect(captured.statusCode).to.equal(201);
        expect(resetStreak.calledOnce).to.equal(true);
        expect(recordBroken.calledOnce, 'one break, one row').to.equal(true);
        expect(recordBroken.firstCall.args).to.deep.equal([STREAK_ID, USER_ID, 'checkin-1', TODAY, 9]);
        expect(captured.body.streakBroken.streakBefore).to.equal(9);
    });

    it('writes no broken row when the freezes cover the gap', async () => {
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            streak: {
                currentStreak: 9, longestStreak: 9, lastCompletedDate: TWO_DAYS_AGO, gracePeriodDays: 1, graceDaysUsed: 0,
            },
        });

        const captured = await callHandler(TODAY);

        expect(captured.statusCode).to.equal(201);
        expect(useGraceDay.calledOnce).to.equal(true);
        expect(recordBroken.called).to.equal(false);
    });

    it('writes no broken row when a streak of 0 is reset again', async () => {
        // A retried check-in after its first attempt reset the streak sees 0 here.
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            streak: {
                currentStreak: 0, longestStreak: 9, lastCompletedDate: THREE_DAYS_AGO, gracePeriodDays: 0, graceDaysUsed: 0,
            },
        });

        const captured = await callHandler(TODAY);

        expect(captured.statusCode).to.equal(201);
        expect(recordBroken.called).to.equal(false);
    });

    it('still answers 201 when the broken row cannot be written', async () => {
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            streak: {
                currentStreak: 9, longestStreak: 9, lastCompletedDate: THREE_DAYS_AGO, gracePeriodDays: 0, graceDaysUsed: 0,
            },
        });
        recordBroken.rejects(new Error('column "metadata" does not exist'));

        const captured = await callHandler(TODAY);

        expect(captured.statusCode).to.equal(201);
        expect(incrementStreak.calledOnce).to.equal(true);
    });

    it('writes freeze_earned when a 7-day milestone grants a freeze below the cap', async () => {
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            streak: {
                currentStreak: 6, longestStreak: 6, lastCompletedDate: YESTERDAY, gracePeriodDays: 1, graceDaysUsed: 0,
            },
        });
        // The read after the increment.
        (Store.streaks.getById as sinon.SinonStub).resolves({
            id: STREAK_ID, currentStreak: 7, longestStreak: 7, lastCompletedDate: TODAY, gracePeriodDays: 1, graceDaysUsed: 0,
        });

        const captured = await callHandler(TODAY);

        expect(captured.statusCode).to.equal(201);
        expect(streakUpdate.calledWith(STREAK_ID, { gracePeriodDays: 2 })).to.equal(true);
        expect(recordFreezeEarned.calledOnce).to.equal(true);
        expect(recordFreezeEarned.firstCall.args).to.deep.equal([STREAK_ID, USER_ID, 'checkin-1', TODAY, 7, 7, 2]);
    });

    it('writes no freeze_earned when the pool is already at the cap', async () => {
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            streak: {
                currentStreak: 6, longestStreak: 6, lastCompletedDate: YESTERDAY, gracePeriodDays: 3, graceDaysUsed: 0,
            },
        });
        (Store.streaks.getById as sinon.SinonStub).resolves({
            id: STREAK_ID, currentStreak: 7, longestStreak: 7, lastCompletedDate: TODAY, gracePeriodDays: 3, graceDaysUsed: 0,
        });

        const captured = await callHandler(TODAY);

        expect(captured.statusCode).to.equal(201);
        expect(recordFreezeEarned.called).to.equal(false);
    });

    it('writes no freeze_earned when the freeze grant fails', async () => {
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            streak: {
                currentStreak: 6, longestStreak: 6, lastCompletedDate: YESTERDAY, gracePeriodDays: 1, graceDaysUsed: 0,
            },
        });
        (Store.streaks.getById as sinon.SinonStub).resolves({
            id: STREAK_ID, currentStreak: 7, longestStreak: 7, lastCompletedDate: TODAY, gracePeriodDays: 1, graceDaysUsed: 0,
        });
        streakUpdate.rejects(new Error('write pool down'));

        const captured = await callHandler(TODAY);

        expect(captured.statusCode).to.equal(201);
        expect(recordFreezeEarned.called).to.equal(false);
    });
});
