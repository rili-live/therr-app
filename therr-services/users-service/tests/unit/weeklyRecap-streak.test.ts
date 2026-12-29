import { expect } from 'chai';
import * as sinon from 'sinon';
import Store from '../../src/store';
import { buildWeeklyRecap } from '../../src/handlers/helpers/weeklyRecap';

/**
 * Which streak a recap shows (#3913). The ledger has no row for today until its first check-in,
 * so the week in progress reads the live streak; a closed week keeps the ledger's own number.
 */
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
