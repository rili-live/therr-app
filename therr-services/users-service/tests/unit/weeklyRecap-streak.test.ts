import { expect } from 'chai';
import * as sinon from 'sinon';
import Store from '../../src/store';
import { buildWeeklyRecap } from '../../src/handlers/helpers/weeklyRecap';

/**
 * Which streak a recap shows (#3913). The ledger has no row for today until its first check-in,
 * so the week in progress reads the live streak; a closed week keeps the ledger's own number.
 */
describe('weeklyRecap — the week it is compared with (#3915)', () => {
    afterEach(() => {
        sinon.restore();
    });

    const recapAt = async (now: string, counts: Record<string, number>) => {
        sinon.stub(Store.dailyStreakDays, 'getRange').resolves([]);
        sinon.stub(Store.habitCheckins, 'getCompletedCountsByLocalDate').resolves(new Map(Object.entries(counts)));
        sinon.stub(Store.habitCheckins, 'getCompletedCountsByHabitForLocalRange').resolves([]);
        sinon.stub(Store.userDailyStreaks, 'getOrCreate').resolves({ currentStreak: 0, longestStreak: 0 } as any);
        return buildWeeklyRecap({
            userId: 'user-1', weekStartDate: '2026-09-07', timeZone: 'UTC', now: new Date(now),
        });
    };
    const lastWeek = {
        '2026-08-31': 1, '2026-09-01': 1, '2026-09-04': 3, '2026-09-06': 2,
    };

    it('compares a Tuesday with last Tuesday, not with the whole week', async () => {
        const recap = await recapAt('2026-09-08T20:00:00Z', { ...lastWeek, '2026-09-07': 1, '2026-09-08': 1 });

        expect(recap.headline).to.equal('steady');
        expect(recap.previousTotals.checkinCount).to.equal(2);
    });

    it('leaves today out of both weeks until its first check-in (#3993)', async () => {
        const recap = await recapAt('2026-09-08T08:00:00Z', { ...lastWeek, '2026-09-07': 1 });

        expect(recap.headline).to.equal('steady');
        expect(recap.previousTotals.checkinCount).to.equal(1);
    });

    it('does the same on the last morning of the week', async () => {
        const daily = (from: number, to: number) => Object.fromEntries(
            Array.from({ length: to - from + 1 }, (_, i) => [new Date(Date.UTC(2026, 7, from + i)).toISOString().slice(0, 10), 1]),
        );
        // Aug 31 to Sep 12: every day of last week, and Monday to Saturday of this one.
        const recap = await recapAt('2026-09-13T08:00:00Z', daily(31, 43));

        expect(recap.headline).to.equal('steady');
        expect(recap.previousTotals.checkinCount).to.equal(6);
    });

    it('still calls a week quieter when a day that is over was missed', async () => {
        const recap = await recapAt('2026-09-09T08:00:00Z', { ...lastWeek, '2026-09-07': 1 });

        expect(recap.headline).to.equal('declined');
        expect(recap.previousTotals.checkinCount).to.equal(2);
    });

    // Not the answer we want: a Monday has nothing to compare yet. It stays until #3993 settles what
    // to say, because an empty comparison would read "steady" at 0 against 0.
    it('still compares an empty Monday with last Monday', async () => {
        const recap = await recapAt('2026-09-07T08:00:00Z', lastWeek);

        expect(recap.headline).to.equal('declined');
        expect(recap.previousTotals.checkinCount).to.equal(1);
    });

    it('still knows there was a week before when only its later days had check-ins', async () => {
        const recap = await recapAt('2026-09-07T20:00:00Z', { '2026-09-04': 3, '2026-09-07': 1 });

        expect(recap.hasPreviousWeek).to.equal(true);
        expect(recap.headline).to.equal('improved');
    });

    it('compares a closed week with the whole week before', async () => {
        const recap = await recapAt('2026-09-16T08:00:00Z', { ...lastWeek, '2026-09-07': 1, '2026-09-08': 1 });

        expect(recap.headline).to.equal('declined');
        expect(recap.previousTotals.checkinCount).to.equal(7);
    });
});

describe('weeklyRecap — the streak shown', () => {
    const MONDAY = '2026-09-07';
    const ledgerRow = (localDate: string, streakAfter: number, status = 'upheld') => ({
        userId: 'user-1', localDate, status, freezeHabitGoalId: null, streakAfter,
    });

    const streakFor = async ({ now, rows, currentStreak }: { now: string; rows: any[]; currentStreak: number }) => {
        sinon.stub(Store.dailyStreakDays, 'getRange').resolves(rows);
        sinon.stub(Store.habitCheckins, 'getCompletedCountsByLocalDate').resolves(new Map());
        sinon.stub(Store.habitCheckins, 'getCompletedCountsByHabitForLocalRange').resolves([]);
        sinon.stub(Store.userDailyStreaks, 'getOrCreate').resolves({ currentStreak, longestStreak: 40 } as any);

        const recap = await buildWeeklyRecap({
            userId: 'user-1', weekStartDate: MONDAY, timeZone: 'UTC', now: new Date(now),
        });
        return recap.streakAtWeekEnd;
    };

    afterEach(() => {
        sinon.restore();
    });

    it('keeps a live streak before today\'s first check-in', async () => {
        expect(await streakFor({
            now: '2026-09-09T08:00:00Z',
            rows: [ledgerRow('2026-09-07', 29), ledgerRow('2026-09-08', 30)],
            currentStreak: 30,
        })).to.equal(30);
    });

    it('keeps it on a Monday, when yesterday belongs to the week before', async () => {
        expect(await streakFor({
            now: '2026-09-07T08:00:00Z',
            rows: [ledgerRow('2026-09-06', 30)],
            currentStreak: 30,
        })).to.equal(30);
    });

    it('shows 0 when the streak ended yesterday', async () => {
        expect(await streakFor({
            now: '2026-09-09T08:00:00Z',
            rows: [ledgerRow('2026-09-07', 30), ledgerRow('2026-09-08', 0, 'missed')],
            currentStreak: 0,
        })).to.equal(0);
    });

    it('counts today once it has a check-in', async () => {
        expect(await streakFor({
            now: '2026-09-09T20:00:00Z',
            rows: [ledgerRow('2026-09-08', 30), ledgerRow('2026-09-09', 31)],
            currentStreak: 31,
        })).to.equal(31);
    });

    it('shows a closed week the streak it closed with, not the live one', async () => {
        expect(await streakFor({
            now: '2026-09-16T08:00:00Z',
            rows: [ledgerRow('2026-09-13', 12)],
            currentStreak: 3,
        })).to.equal(12);
    });

    it('shows 0 for a closed week with no row for its Sunday', async () => {
        expect(await streakFor({
            now: '2026-09-16T08:00:00Z',
            rows: [ledgerRow('2026-09-12', 12)],
            currentStreak: 3,
        })).to.equal(0);
    });
});
