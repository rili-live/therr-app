import { expect } from 'chai';
import { computeLiveStreak } from '../../src/utilities/liveStreak';

/**
 * #3285 — the streak as it really stands. The stored count is only corrected at the next
 * check-in, so without this a lapsed user is shown, and pushed, a streak that is already gone.
 */
describe('computeLiveStreak', () => {
    const daily = { kind: 'daily' as const };

    it('reads a daily habit with 1 freeze that missed 2 days as broken', () => {
        const live = computeLiveStreak({
            cadence: daily,
            currentStreak: 12,
            isActive: true,
            lastCompletedDate: '2026-11-26',
            gracePeriodDays: 1,
            graceDaysUsed: 0,
            today: '2026-11-29', // 27th and 28th missed
        });
        expect(live).to.include({ liveStreak: 0, isBroken: true, missedPeriods: 2 });
    });

    it('keeps a daily streak a freeze still covers, and says today is critical', () => {
        const live = computeLiveStreak({
            cadence: daily,
            currentStreak: 12,
            lastCompletedDate: '2026-11-27',
            gracePeriodDays: 1,
            graceDaysUsed: 0,
            today: '2026-11-29', // 28th missed, covered by the freeze; missing today too breaks it
        });
        expect(live).to.include({ liveStreak: 12, isBroken: false, risk: 'critical' });
    });

    it('is at_risk the day after a check-in when a freeze would cover today', () => {
        const live = computeLiveStreak({
            cadence: daily, currentStreak: 5, lastCompletedDate: '2026-11-28', gracePeriodDays: 1, graceDaysUsed: 0, today: '2026-11-29',
        });
        expect(live).to.include({ liveStreak: 5, risk: 'at_risk' });
    });

    it('is critical the day after a check-in with no freezes left', () => {
        const live = computeLiveStreak({
            cadence: daily, currentStreak: 5, lastCompletedDate: '2026-11-28', gracePeriodDays: 1, graceDaysUsed: 1, today: '2026-11-29',
        });
        expect(live.risk).to.equal('critical');
    });

    it('is safe once checked in today', () => {
        const live = computeLiveStreak({
            cadence: daily, currentStreak: 5, lastCompletedDate: '2026-11-29', today: '2026-11-29',
        });
        expect(live).to.include({ liveStreak: 5, risk: 'safe', isBroken: false });
    });

    it('reads a 3x/week habit 2 days after a check-in as safe', () => {
        const live = computeLiveStreak({
            cadence: { kind: 'weeklyQuota', count: 3 },
            currentStreak: 4,
            lastCompletedDate: '2026-11-24', // Tuesday
            today: '2026-11-26', // Thursday, same week
        });
        expect(live).to.include({ liveStreak: 4, isBroken: false, risk: 'safe' });
    });

    it('breaks a 3x/week streak once a whole week passed with no check-in and no freeze', () => {
        const live = computeLiveStreak({
            cadence: { kind: 'weeklyQuota', count: 3 },
            currentStreak: 4,
            lastCompletedDate: '2026-11-11', // the week of 9 Nov; the week of 16 Nov had nothing
            today: '2026-11-26',
        });
        expect(live).to.include({ liveStreak: 0, isBroken: true });
    });

    it('excuses a paused range', () => {
        const live = computeLiveStreak({
            cadence: daily,
            currentStreak: 12,
            lastCompletedDate: '2026-11-20',
            gracePeriodDays: 0,
            graceDaysUsed: 0,
            today: '2026-11-29',
            excusedDates: new Set(['2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25',
                '2026-11-26', '2026-11-27', '2026-11-28']),
        });
        expect(live).to.include({ liveStreak: 12, isBroken: false });
    });

    it('keeps a stored count it has no completion date to judge', () => {
        expect(computeLiveStreak({
            cadence: daily, currentStreak: 4, lastCompletedDate: null, today: '2026-11-29',
        })).to.include({ liveStreak: 4, isBroken: false });
    });

    it('treats an inactive or zero streak as nothing at stake, not broken', () => {
        expect(computeLiveStreak({
            cadence: daily, currentStreak: 7, isActive: false, lastCompletedDate: '2026-11-01', today: '2026-11-29',
        })).to.include({ liveStreak: 0, isBroken: false, risk: 'safe' });
        expect(computeLiveStreak({
            cadence: daily, currentStreak: 0, lastCompletedDate: '2026-11-01', today: '2026-11-29',
        })).to.include({ liveStreak: 0, isBroken: false });
    });
});
