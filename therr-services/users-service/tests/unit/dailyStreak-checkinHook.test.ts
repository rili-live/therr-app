import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import {
    awardDailyStreakAchievements, evaluateDailyStreak, onCheckinCompleted, rewindDailyStreak,
} from '../../src/handlers/helpers/dailyStreak';

/**
 * The check-in hook must re-open (rewind) a day the evaluator has already finalized before
 * crediting it, rather than letting the live apply overwrite the ledger row. Yesterday is the
 * obvious case; today is one too whenever the scheduled pass judged the user's day in a zone
 * ahead of their real one (no saved `settingsTimezone`, device west of the America/Chicago
 * fallback): that pass marks today `frozen`/`missed` at ~22:00 local, and the user's
 * subsequent check-in must refund the freeze and undo the reset, not paper over them.
 */
describe('Daily streak — onCheckinCompleted rewinds finalized days', () => {
    const userId = 'user-1';
    const today = '2026-09-10';
    const yesterday = '2026-09-09';
    // THERR does not earn the dailyStreak class, so achievement awards no-op without a store.
    const headers = {
        'x-platform': 'mobile',
        'x-brand-variation': 'therr',
        'x-localecode': 'en-us',
        'x-userid': userId,
    } as any;

    let state: any;
    let settle: sinon.SinonStub;
    let claimBonus: sinon.SinonStub;

    const yesterdayRow = {
        userId, localDate: yesterday, status: 'upheld', freezeHabitGoalId: null, streakAfter: 5,
    };

    const setup = (initialState: Partial<any>, todayRow?: any) => {
        state = {
            userId,
            currentStreak: 5,
            longestStreak: 5,
            lastUpheldDate: yesterday,
            lastEvaluatedDate: yesterday,
            lastCelebratedDate: null,
            consecutivePerfectWeeks: 0,
            lastResetFromStreak: 0,
            ...initialState,
        };
        sinon.stub(Store.userDailyStreaks, 'getOrCreate').callsFake(async () => ({ ...state }));
        sinon.stub(Store.habitCheckins, 'countCompletedOnLocalDate').resolves(1);
        sinon.stub(Store.habitCheckins, 'getEarliestCompletedLocalDate').resolves(yesterday);
        sinon.stub(Store.habitCheckins, 'getCompletedLocalDates').resolves(new Set<string>());
        // The cadence reads behind rest days. They are not caught in production (a failure must
        // not excuse misses as rest), so an unstubbed one reaches the real database.
        sinon.stub(Store.habitCheckins, 'getCompletedHabitLocalDates').resolves([]);
        sinon.stub(Store.userHabits, 'getActiveCadencesByUser').resolves([]);
        sinon.stub(Store.streaks, 'getByUserId').resolves([]);
        sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([]);
        claimBonus = sinon.stub(Store.dailyBonuses, 'claim').resolves({ id: 'bonus-1' } as any);

        sinon.stub(Store.dailyStreakDays, 'getRange').callsFake(async (_id, start, end) => (
            start === yesterday && end === yesterday ? [yesterdayRow as any] : []
        ));
        sinon.stub(Store.dailyStreakDays, 'getLatestBefore').resolves(yesterdayRow as any);
        sinon.stub(Store.dailyStreakDays, 'getLatestUpheldBefore').resolves(yesterdayRow as any);
        sinon.stub(Store.dailyStreakDays, 'getOnOrAfter').resolves(todayRow ? [todayRow] : []);
        // The refund and the delete are SQL inside this one write; oneFreezePerMissedDay.integration covers them.
        settle = sinon.stub(Store.dailyStreakDays, 'settle').callsFake(async (_id, params) => {
            state = { ...state, ...params.state };
            return { ...state };
        });
    };

    afterEach(() => {
        sinon.restore();
    });

    it('re-opens today when the scheduled pass already finalized it as frozen', async () => {
        setup(
            { lastEvaluatedDate: today, lastUpheldDate: yesterday },
            {
                userId, localDate: today, status: 'frozen', freezeHabitGoalId: 'goal-1', streakAfter: 5,
            },
        );

        const result = await onCheckinCompleted({
            userId, localDate: today, today, headers,
        });

        expect(settle.firstCall.args[1]).to.include({ reopenFrom: today });
        expect(settle.firstCall.args[1].state).to.include({ lastEvaluatedDate: yesterday, currentStreak: 5 });
        // The re-derived day is upheld, continuing yesterday's finalized streak.
        const upheldToday = settle.getCalls()
            .flatMap((call) => call.args[1].days || [])
            .find((day: any) => day.localDate === today);
        expect(upheldToday?.status).to.equal('upheld');
        expect(upheldToday?.streakAfter).to.equal(6);
        expect(result?.currentStreak).to.equal(6);
        expect(result?.lastUpheldDate).to.equal(today);
    });

    it('does not rewind a today that is not finalized yet (the common path)', async () => {
        setup({ lastEvaluatedDate: yesterday, lastUpheldDate: yesterday });

        const result = await onCheckinCompleted({
            userId, localDate: today, today, headers,
        });

        expect(settle.getCalls().filter((call) => call.args[1].reopenFrom)).to.have.length(0);
        expect(result?.currentStreak).to.equal(6);
    });

    it('always rewinds a backdated check-in for yesterday', async () => {
        setup({ lastEvaluatedDate: yesterday, lastUpheldDate: yesterday });

        await onCheckinCompleted({
            userId, localDate: yesterday, today, headers,
        });

        expect(settle.firstCall.args[1]).to.include({ reopenFrom: yesterday });
    });

    // #3853: another run settled the same user between this run's reads and its write.
    it('reads again and settles only what is left when another run got there first', async () => {
        setup({ lastEvaluatedDate: '2026-09-08', lastUpheldDate: '2026-09-08' });
        settle.onFirstCall().callsFake(async () => {
            state = { ...state, lastEvaluatedDate: yesterday, currentStreak: 7 };
            return undefined;
        });

        const result = await evaluateDailyStreak(userId, yesterday, headers);

        expect(settle.calledOnce).to.equal(true);
        expect(result.events, 'the other run awards for these days').to.equal(null);
        expect(result.state.currentStreak).to.equal(7);
    });

    it('fails rather than writing on old reads when it keeps losing', async () => {
        setup({ lastEvaluatedDate: '2026-09-08', lastUpheldDate: '2026-09-08' });
        settle.resolves(undefined);

        const error = await evaluateDailyStreak(userId, yesterday, headers).catch((err) => err);

        expect(error).to.be.an('error');
        expect(settle.callCount).to.equal(5);
        expect(state.lastEvaluatedDate).to.equal('2026-09-08');
    });

    // #3732: the check-in stands whether or not the day's XP can be recorded.
    it('credits the day when its XP claim fails', async () => {
        setup({ lastEvaluatedDate: yesterday, lastUpheldDate: yesterday });
        claimBonus.rejects(new Error('connection lost'));

        const result = await onCheckinCompleted({
            userId, localDate: today, today, headers,
        });

        expect(claimBonus.firstCall.args[0]).to.include({ source: 'streak-day', sourceKey: today });
        expect(result?.currentStreak).to.equal(6);
    });
});

// #3860: the recount after a Sunday is re-opened accepted only seven upheld days, so a habit with
// rest days lost its run of perfect weeks.
describe('Daily streak — re-opening a Sunday recounts perfect weeks', () => {
    const sunday = '2026-09-13';
    // Four weeks, Monday to Sunday, oldest first
    const ledger = (weeks: string[][]) => weeks.flatMap((week, weekIndex) => week.map((status, dayIndex) => ({
        localDate: new Date(Date.UTC(2026, 7, 17 + weekIndex * 7 + dayIndex)).toISOString().slice(0, 10),
        status,
        streakAfter: 1,
    })));
    const fourDays = ['upheld', 'upheld', 'upheld', 'upheld', 'rest', 'rest', 'rest'];
    const withFreeze = ['upheld', 'frozen', 'upheld', 'upheld', 'rest', 'rest', 'rest'];
    const allRest = Array(7).fill('rest');

    const recount = async (weeks: string[][]) => {
        const rows = ledger(weeks) as any[];
        sinon.stub(Store.userDailyStreaks, 'getOrCreate').resolves({ lastEvaluatedDate: sunday, consecutivePerfectWeeks: 4 } as any);
        sinon.stub(Store.dailyStreakDays, 'getOnOrAfter').resolves(rows.filter((row) => row.localDate >= sunday));
        sinon.stub(Store.dailyStreakDays, 'getLatestBefore').resolves(undefined as any);
        sinon.stub(Store.dailyStreakDays, 'getLatestUpheldBefore').resolves(undefined as any);
        sinon.stub(Store.dailyStreakDays, 'getRange')
            .callsFake(async (_id, start, end) => rows.filter((row) => row.localDate >= start && row.localDate <= end));
        const settle = sinon.stub(Store.dailyStreakDays, 'settle').resolves({} as any);

        await rewindDailyStreak('user-1', sunday);

        return settle.firstCall.args[1].state.consecutivePerfectWeeks;
    };

    afterEach(() => {
        sinon.restore();
    });

    it('keeps earlier perfect weeks that contain rest days', async () => {
        expect(await recount([fourDays, fourDays, fourDays, fourDays])).to.equal(3);
    });

    it('still stops at a week with a frozen day', async () => {
        expect(await recount([fourDays, withFreeze, fourDays, fourDays])).to.equal(1);
    });

    it('still stops at a week in which nothing was asked', async () => {
        expect(await recount([fourDays, allRest, fourDays, fourDays])).to.equal(1);
    });
});

// #3888: each re-opened Sunday that closed perfect again added one to "Five Perfect Weeks".
describe('Daily streak — a perfect week counts once', () => {
    const headersFor = (brand: string) => ({
        'x-brand-variation': brand, 'x-localecode': 'en-us', 'x-userid': 'user-1',
    }) as any;
    let claimed: Set<string>;
    let claim: sinon.SinonStub;
    let applyProgress: sinon.SinonStub;

    const close = async (perfectWeekEnds: string[], brand = 'habits') => {
        awardDailyStreakAchievements(headersFor(brand), {
            milestonesReached: [], perfectWeekEnds, reachedConsecutivePerfectWeeks: false, comeback: false, freezeSaved: false,
        } as any);
        // The awards are fire-and-forget
        await new Promise((resolve) => { setTimeout(resolve, 5); });
    };
    const progress = () => applyProgress.getCalls().map((call) => call.args[2]);

    beforeEach(() => {
        claimed = new Set();
        claim = sinon.stub(Store.dailyBonuses, 'claim').callsFake(async ({ source, sourceKey }) => {
            const key = `${source}:${sourceKey}`;
            if (claimed.has(key)) return null;
            claimed.add(key);
            return { id: key } as any;
        });
        sinon.stub(Store.userAchievements, 'get').resolves([]);
        applyProgress = sinon.stub(Store.userAchievements, 'updateAndCreateConsecutive')
            .resolves({ created: [], updated: [], action: 'incomplete' } as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('adds nothing when the same week closes perfect again', async () => {
        await close(['2026-09-13']);
        await close(['2026-09-13']);

        expect(progress()).to.deep.equal([1]);
    });

    it('counts five different weeks, also when one run closes several', async () => {
        await close(['2026-09-13']);
        await close(['2026-09-20']);
        await close(['2026-09-20', '2026-09-27', '2026-10-04', '2026-10-11']);

        expect(progress()).to.deep.equal([1, 1, 3]);
    });

    it('counts nothing when the claim fails', async () => {
        claim.rejects(new Error('connection lost'));
        await close(['2026-09-13']);

        expect(progress()).to.deep.equal([]);
    });

    it('does not use up the week for a brand without the achievement', async () => {
        await close(['2026-09-13'], 'therr');

        expect(claim.called).to.equal(false);
    });
});
