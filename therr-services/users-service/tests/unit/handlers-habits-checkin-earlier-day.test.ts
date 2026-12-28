import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { createCheckin } from '../../src/handlers/habitCheckins';
import { LeaderboardXpValues } from '../../src/utilities/leaderboardHelpers';

/**
 * `POST /habits/checkins` for a day *before* the per-habit streak's last completion.
 *
 * The streak-credit path used to be guarded only by "is this the streak's last completed
 * date". That recognises a re-save of the latest day and nothing else, so two ordinary
 * situations ran the whole credit path for a day the streak had already moved past:
 *
 *   - re-saving an older check-in (a note added to yesterday after checking in today, or a
 *     retried request that lands after the next day's check-in) — the row was already
 *     credited, and it was credited again: +1 streak, and pact `totalCheckins` inflated;
 *   - a first completion for an earlier day (a backdated or queued check-in).
 *
 * Both also wrote that earlier day to `lastCompletedDate`, moving it backwards. The next real
 * check-in then measured its gap from the earlier day, found "missed" days that had in fact
 * been checked in, and spent a freeze or reset the streak.
 */

const USER_ID = 'aaaaaaaa-0000-4000-8000-00000000000a';
const GOAL_ID = 'bbbbbbbb-0000-4000-8000-00000000000b';
const PACT_ID = 'cccccccc-0000-4000-8000-00000000000c';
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

describe('createCheckin — a day before the streak\'s last completion', () => {
    let incrementStreak: sinon.SinonStub;
    let resetStreak: sinon.SinonStub;
    let useGraceDay: sinon.SinonStub;
    let recordCompletion: sinon.SinonStub;
    let recordMilestone: sinon.SinonStub;
    let incrementCheckinStats: sinon.SinonStub;
    let markContributed: sinon.SinonStub;
    let releaseContributed: sinon.SinonStub;
    let hasGraceUsedForCheckin: sinon.SinonStub;
    let updatePactStreak: sinon.SinonStub;
    let createPactStreakDay: sinon.SinonStub;
    let setTimezoneIfUnset: sinon.SinonStub;
    let claimCheckinXp: sinon.SinonStub;
    let incrementPoints: sinon.SinonStub;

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
        setTimezoneIfUnset = sinon.stub(Store.users, 'setTimezoneIfUnset').resolves(true);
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
        markContributed = sinon.stub(Store.habitCheckins, 'claimStreakContribution').resolves(!contributedToStreak);
        releaseContributed = sinon.stub(Store.habitCheckins, 'releaseStreakContribution').resolves(true);
        sinon.stub(Store.habitCheckins, 'getByUserAndDateRange').resolves([]);
        sinon.stub(Store.habitCheckins, 'countCompletedActiveMembersForPact').resolves(2);

        sinon.stub(Store.streaks, 'getOrCreate').resolves({ id: STREAK_ID, ...streak } as any);
        sinon.stub(Store.streaks, 'getById').resolves({ id: STREAK_ID, ...streak } as any);
        incrementStreak = sinon.stub(Store.streaks, 'incrementStreak').resolves({} as any);
        resetStreak = sinon.stub(Store.streaks, 'resetStreak').resolves({} as any);
        useGraceDay = sinon.stub(Store.streaks, 'useGraceDay').resolves({} as any);
        recordCompletion = sinon.stub(Store.streaks, 'recordCompletion').resolves({} as any);
        recordMilestone = sinon.stub(Store.streaks, 'recordMilestone').resolves({} as any);
        sinon.stub(Store.streaks, 'recordMissed').resolves({} as any);
        sinon.stub(Store.streaks, 'recordGraceUsed').resolves({} as any);
        hasGraceUsedForCheckin = sinon.stub(Store.streaks, 'hasGraceUsedForCheckin').resolves(false);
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
        incrementCheckinStats = sinon.stub(Store.pactMembers, 'incrementCheckinStats').resolves({} as any);
        sinon.stub(Store.pactMembers, 'updateCompletionRate').resolves({} as any);
        sinon.stub(Store.pactStreakDays, 'getCreditedDatesForPacts').resolves(new Set());
        createPactStreakDay = sinon.stub(Store.pactStreakDays, 'create').resolves({ id: 'psd-1' } as any);
        updatePactStreak = sinon.stub(Store.pacts, 'updatePactStreak').resolves({} as any);

        // Everything after the per-habit streak — XP, achievements, the app-level daily streak —
        // is best-effort and swallows its own failures. Failing them fast keeps this test on the
        // decisions it is about rather than modelling the daily-streak ledger.
        sinon.stub(Store.userDailyStreaks, 'getOrCreate').rejects(new Error('not under test'));
        incrementPoints = sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([] as any);
        claimCheckinXp = sinon.stub(Store.checkinXpAwards, 'claim').resolves(true);
    };

    afterEach(() => {
        sinon.restore();
    });

    it('does not re-credit an older check-in that is saved again after a later day', async () => {
        setup({
            checkinDate: YESTERDAY,
            contributedToStreak: true,
            streak: {
                currentStreak: 7, longestStreak: 7, lastCompletedDate: TODAY, gracePeriodDays: 2, graceDaysUsed: 0,
            },
        });

        const captured = await callHandler(YESTERDAY);

        expect(captured.statusCode).to.equal(201);
        expect(incrementStreak.called, 'credited a check-in the streak already counted').to.equal(false);
        expect(recordCompletion.called).to.equal(false);
        expect(incrementCheckinStats.called, 'inflated pact check-in stats').to.equal(false);
        expect(useGraceDay.called).to.equal(false);
        expect(resetStreak.called).to.equal(false);
    });

    // #3325: the claim commits before the streak write. A throw in between must hand the
    // claim back, or the row says credited while the streak never moved, and every retry
    // takes the resubmission branch.
    it('releases the streak claim when the credit path throws before the streak is incremented', async () => {
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            streak: {
                currentStreak: 4, longestStreak: 4, lastCompletedDate: YESTERDAY, gracePeriodDays: 1, graceDaysUsed: 0,
            },
        });
        incrementStreak.rejects(new Error('connection reset'));

        const captured = await callHandler(TODAY);

        expect(captured.statusCode).to.equal(500);
        expect(markContributed.calledOnceWith('checkin-1')).to.equal(true);
        expect(releaseContributed.calledOnceWith('checkin-1'), 'left the claim set with no credit').to.equal(true);

        // The retry: the release left the row uncredited, so it claims and credits once.
        sinon.restore();
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            streak: {
                currentStreak: 4, longestStreak: 4, lastCompletedDate: YESTERDAY, gracePeriodDays: 1, graceDaysUsed: 0,
            },
        });
        const retried = await callHandler(TODAY);

        expect(retried.statusCode).to.equal(201);
        expect(incrementStreak.calledOnce, 'retry did not credit exactly once').to.equal(true);
        expect(releaseContributed.called).to.equal(false);
    });

    // The release above lets a retry re-run the gap judgement. When the failed attempt had
    // already spent a freeze on that gap, the retry reads the streak with `graceDaysUsed` raised;
    // judging the gap again spent a second freeze, or reset the streak the first one saved.
    it('does not spend freezes twice when a check-in that spent them is retried', async () => {
        const gapStreak = {
            currentStreak: 4, longestStreak: 4, lastCompletedDate: TWO_DAYS_AGO, gracePeriodDays: 1, graceDaysUsed: 0,
        };
        setup({ checkinDate: TODAY, contributedToStreak: false, streak: gapStreak });
        incrementStreak.rejects(new Error('connection reset'));

        const failed = await callHandler(TODAY);

        expect(failed.statusCode).to.equal(500);
        expect(useGraceDay.calledOnce, 'the first attempt should spend the freeze').to.equal(true);
        expect((Store.streaks.recordGraceUsed as sinon.SinonStub).firstCall.args[4]).to.equal('checkin-1');
        expect(releaseContributed.calledOnceWith('checkin-1')).to.equal(true);

        // The retry: the freeze is spent (graceDaysUsed 1 of 1) and its history row names this check-in.
        sinon.restore();
        setup({ checkinDate: TODAY, contributedToStreak: false, streak: { ...gapStreak, graceDaysUsed: 1 } });
        hasGraceUsedForCheckin.resolves(true);

        const retried = await callHandler(TODAY);

        expect(retried.statusCode).to.equal(201);
        expect(hasGraceUsedForCheckin.calledWith(STREAK_ID, 'checkin-1')).to.equal(true);
        expect(useGraceDay.called, 'spent a second freeze on the same gap').to.equal(false);
        expect(resetStreak.called, 'reset the streak the freeze had saved').to.equal(false);
        expect(incrementStreak.calledOnce).to.equal(true);
    });

    it('keeps the streak claim when a failure comes after the streak was incremented', async () => {
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            streak: {
                currentStreak: 4, longestStreak: 4, lastCompletedDate: YESTERDAY, gracePeriodDays: 1, graceDaysUsed: 0,
            },
        });
        (Store.streaks.getById as sinon.SinonStub).rejects(new Error('read replica down'));

        const captured = await callHandler(TODAY);

        expect(captured.statusCode).to.equal(500);
        expect(incrementStreak.calledOnce).to.equal(true);
        expect(releaseContributed.called, 'released a claim whose credit already landed').to.equal(false);
    });

    // #3284: two concurrent requests both read contributedToStreak=false from the upsert. The one
    // that loses the atomic claim must take the resubmission branch, not credit a second time.
    it('does not credit a check-in whose streak claim another request already won', async () => {
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            streak: {
                currentStreak: 4, longestStreak: 4, lastCompletedDate: YESTERDAY, gracePeriodDays: 1, graceDaysUsed: 0,
            },
        });
        markContributed.resolves(false);

        const captured = await callHandler(TODAY);

        expect(captured.statusCode).to.equal(201);
        expect(markContributed.calledOnceWith('checkin-1')).to.equal(true);
        expect(incrementStreak.called, 'credited the losing request').to.equal(false);
        expect(recordCompletion.called).to.equal(false);
        expect(incrementCheckinStats.called).to.equal(false);
    });

    it('counts a first completion for an earlier day without moving the streak backwards', async () => {
        setup({
            checkinDate: TWO_DAYS_AGO,
            contributedToStreak: false,
            // Sitting exactly on a milestone: an earlier day must not re-announce it.
            streak: {
                currentStreak: 7, longestStreak: 7, lastCompletedDate: TODAY, gracePeriodDays: 2, graceDaysUsed: 0,
            },
        });

        const captured = await callHandler(TWO_DAYS_AGO);

        expect(captured.statusCode).to.equal(201);
        expect(incrementStreak.called, 'wrote an earlier day as the streak\'s last completion').to.equal(false);
        expect(recordCompletion.called).to.equal(false);
        expect(recordMilestone.called, 're-fired the milestone for an unchanged streak').to.equal(false);
        expect(useGraceDay.called).to.equal(false);
        expect(resetStreak.called).to.equal(false);
        // Still a real check-in: marked so a later re-save is recognised as already counted.
        expect(markContributed.calledOnceWith('checkin-1')).to.equal(true);
    });

    it('records an earlier pact day in the ledger without moving the pact streak backwards', async () => {
        setup({
            checkinDate: TWO_DAYS_AGO,
            contributedToStreak: false,
            streak: {
                currentStreak: 3, longestStreak: 3, lastCompletedDate: TODAY, gracePeriodDays: 1, graceDaysUsed: 0,
            },
            pacts: [{
                id: PACT_ID,
                habitGoalId: GOAL_ID,
                status: 'active',
                currentPactStreak: 3,
                longestPactStreak: 3,
                lastPactStreakDate: TODAY,
            }],
        });

        const captured = await callHandler(TWO_DAYS_AGO);

        expect(captured.statusCode).to.equal(201);
        expect(createPactStreakDay.calledOnce, 'the day the group won is still recorded').to.equal(true);
        expect(updatePactStreak.called, 'moved lastPactStreakDate backwards').to.equal(false);
        // A first completion is still a check-in for the pact's stats.
        expect(incrementCheckinStats.calledOnce).to.equal(true);
    });

    it('still credits the next day as normal (control)', async () => {
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            streak: {
                currentStreak: 4, longestStreak: 4, lastCompletedDate: YESTERDAY, gracePeriodDays: 1, graceDaysUsed: 0,
            },
        });

        const captured = await callHandler(TODAY);

        expect(captured.statusCode).to.equal(201);
        expect(incrementStreak.calledOnceWith(STREAK_ID, TODAY)).to.equal(true);
        expect(recordCompletion.calledOnce).to.equal(true);
    });

    // #3291: push registration was the only writer of settingsTimezone.
    it('saves the device zone at check-in for an account that has none', async () => {
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            settingsTimezone: null,
            streak: {
                currentStreak: 0, longestStreak: 0, lastCompletedDate: null, gracePeriodDays: 1, graceDaysUsed: 0,
            },
        });

        await callHandler(TODAY, { timeZone: 'Europe/Paris' });

        expect(setTimezoneIfUnset.calledOnceWith(USER_ID, 'Europe/Paris')).to.equal(true);
    });

    it('never writes over a saved zone, and ignores an invalid device zone', async () => {
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            streak: {
                currentStreak: 0, longestStreak: 0, lastCompletedDate: null, gracePeriodDays: 1, graceDaysUsed: 0,
            },
        });

        await callHandler(TODAY, { timeZone: 'Europe/Paris' });
        expect(setTimezoneIfUnset.called, 'overwrote the saved UTC zone').to.equal(false);

        sinon.restore();
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            settingsTimezone: null,
            streak: {
                currentStreak: 0, longestStreak: 0, lastCompletedDate: null, gracePeriodDays: 1, graceDaysUsed: 0,
            },
        });

        await callHandler(TODAY, { timeZone: 'Not/AZone' });
        expect(setTimezoneIfUnset.called, 'saved an invalid zone').to.equal(false);
    });
    // #3482: a backdated check-in never moves the streak's `lastCompletedDate`, so the streak guard
    // does not recognise it being redone after an undo. The check-in XP ledger has to: the first
    // completion claims the (habit, day) award, and the redo finds it taken and pays nothing.
    it('pays base check-in XP once when a backdated check-in is undone and redone', async () => {
        const streakAfterToday = {
            currentStreak: 3, longestStreak: 3, lastCompletedDate: TODAY, gracePeriodDays: 1, graceDaysUsed: 0,
        };
        const flush = () => new Promise((resolve) => { setImmediate(resolve); });
        const baseXpPaid = () => incrementPoints.getCalls()
            .filter((call) => call.args[3] === LeaderboardXpValues.habitCheckin).length;

        setup({ checkinDate: YESTERDAY, contributedToStreak: false, streak: streakAfterToday });
        const first = await callHandler(YESTERDAY);
        await flush();

        expect(first.statusCode).to.equal(201);
        expect(claimCheckinXp.calledOnce).to.equal(true);
        expect(claimCheckinXp.firstCall.args[0]).to.include({
            userId: USER_ID, habitGoalId: GOAL_ID, kind: 'checkin', periodKey: YESTERDAY,
        });
        expect(baseXpPaid(), 'the first completion should pay base XP').to.equal(1);

        // Undo deleted the row, so the redo is a fresh, uncredited row that wins the streak claim
        // again. Only the XP ledger remembers the day was paid.
        sinon.restore();
        setup({ checkinDate: YESTERDAY, contributedToStreak: false, streak: streakAfterToday });
        claimCheckinXp.resolves(false);
        const redone = await callHandler(YESTERDAY);
        await flush();

        expect(redone.statusCode).to.equal(201);
        expect(claimCheckinXp.calledOnce).to.equal(true);
        expect(baseXpPaid(), 'the redo paid base XP again').to.equal(0);
    });

    // #3514: proof XP used to be keyed to the check-in row, so an undo (which deletes the row) and
    // a redo with the same note paid it again. It is keyed to the habit day in the ledger now.
    it('pays proof XP once per habit and day when a check-in with a note is undone and redone', async () => {
        const streak = {
            currentStreak: 2, longestStreak: 2, lastCompletedDate: YESTERDAY, gracePeriodDays: 1, graceDaysUsed: 0,
        };
        const note = 'Ran 5k before work';
        const flush = () => new Promise((resolve) => { setImmediate(resolve); });
        // The ledger as Postgres keeps it: one total per (user, habit, kind, period), outliving the check-in.
        const ledger = new Map<string, number>();
        const fakeClaimUpTo = async (params: any) => {
            const key = [params.userId, params.habitGoalId, params.kind, params.periodKey].join('|');
            const paid = ledger.get(key) || 0;
            if (params.xp <= paid) {
                return 0;
            }
            ledger.set(key, params.xp);
            return params.xp - paid;
        };
        const proofXpPaid = () => incrementPoints.getCalls()
            .filter((call) => call.args[3] === LeaderboardXpValues.proofNote).length;
        const checkInWithNote = async (checkinId: string) => {
            setup({ checkinDate: TODAY, contributedToStreak: false, streak });
            (Store.habitCheckins.createOrUpdate as sinon.SinonStub).resolves({
                id: checkinId,
                userId: USER_ID,
                habitGoalId: GOAL_ID,
                scheduledDate: TODAY,
                localDate: TODAY,
                status: 'completed',
                notes: note,
                contributedToStreak: false,
                proofXpAwarded: 0,
            } as any);
            const claimUpTo = sinon.stub(Store.checkinXpAwards, 'claimUpTo').callsFake(fakeClaimUpTo);
            const captured = await callHandler(TODAY, { notes: note });
            await flush();
            return { captured, claimUpTo };
        };

        const first = await checkInWithNote('checkin-1');
        expect(first.captured.statusCode).to.equal(201);
        expect(first.claimUpTo.firstCall.args[0]).to.include({
            userId: USER_ID, habitGoalId: GOAL_ID, kind: 'proof', periodKey: TODAY, xp: LeaderboardXpValues.proofNote,
        });
        expect(proofXpPaid(), 'the first check-in should pay proof XP').to.equal(1);

        // Undo deleted checkin-1; the redo is a new row that was never paid for its proof.
        sinon.restore();
        const redone = await checkInWithNote('checkin-2');
        expect(redone.captured.statusCode).to.equal(201);
        expect(redone.claimUpTo.calledOnce).to.equal(true);
        expect(proofXpPaid(), 'the redo paid proof XP again').to.equal(0);
    });

    it('pays no base check-in XP when the ledger claim fails', async () => {
        setup({
            checkinDate: TODAY,
            contributedToStreak: false,
            streak: {
                currentStreak: 2, longestStreak: 2, lastCompletedDate: YESTERDAY, gracePeriodDays: 1, graceDaysUsed: 0,
            },
        });
        claimCheckinXp.rejects(new Error('connection reset'));

        const captured = await callHandler(TODAY);
        await new Promise((resolve) => { setImmediate(resolve); });

        expect(captured.statusCode, 'an XP ledger failure must not fail the check-in').to.equal(201);
        expect(incrementPoints.getCalls().some((call) => call.args[3] === LeaderboardXpValues.habitCheckin)).to.equal(false);
    });
});
