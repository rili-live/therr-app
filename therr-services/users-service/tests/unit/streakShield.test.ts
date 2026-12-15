import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { repairStreak } from '../../src/handlers/streaks';
import {
    PLUS_MAX_GRACE_PERIOD_DAYS,
    SHIELD_REFILL_INTERVAL_MS,
    findRepairableBreak,
    getMaxFreezes,
    getRepairedStreak,
    planShieldRefill,
} from '../../src/utilities/streakShield';

/** Plus Streak Shield (#3276): bigger freeze pool, weekly refill, 48 h repair. */
const HOUR = 60 * 60 * 1000;

describe('Streak Shield rules', () => {
    const now = Date.now();

    it('caps an entitled user at 5 freezes and a free user at 3', () => {
        expect(getMaxFreezes(true)).to.equal(5);
        expect(getMaxFreezes(false)).to.equal(3);
    });

    it('refills a spent freeze first, then grows the pool to the Plus cap', () => {
        expect(planShieldRefill({ gracePeriodDays: 3, graceDaysUsed: 2 }, now)).to.include({ graceDaysUsed: 1 });
        expect(planShieldRefill({ gracePeriodDays: 3, graceDaysUsed: 0 }, now)).to.include({ gracePeriodDays: 4 });
        expect(planShieldRefill({ gracePeriodDays: PLUS_MAX_GRACE_PERIOD_DAYS, graceDaysUsed: 0 }, now)).to.equal(null);
    });

    it('refills at most once per 7 days', () => {
        const recent = new Date(now - SHIELD_REFILL_INTERVAL_MS + HOUR);
        const old = new Date(now - SHIELD_REFILL_INTERVAL_MS - HOUR);
        expect(planShieldRefill({ gracePeriodDays: 1, graceDaysUsed: 1, shieldRefilledAt: recent }, now)).to.equal(null);
        expect(planShieldRefill({ gracePeriodDays: 1, graceDaysUsed: 1, shieldRefilledAt: old }, now)).to.not.equal(null);
    });

    it('finds a break within 48 h, and only once', () => {
        const missed = { eventType: 'missed', streakBefore: 12, createdAt: new Date(now - 10 * HOUR) };
        expect(findRepairableBreak([missed], now)).to.equal(missed);
        expect(findRepairableBreak([{ ...missed, createdAt: new Date(now - 49 * HOUR) }], now)).to.equal(null);
        expect(findRepairableBreak([missed, { eventType: 'repaired', streakBefore: 1, createdAt: new Date(now - HOUR) }], now)).to.equal(null);
        expect(findRepairableBreak([{ ...missed, streakBefore: 0 }], now)).to.equal(null);
    });

    it('restores the broken run plus what was rebuilt since', () => {
        expect(getRepairedStreak(12, 1)).to.equal(13);
    });
});

describe('POST /habits/streaks/:id/repair', () => {
    const makeRes = () => {
        const res: any = {
            statusCode: undefined,
            body: undefined,
            status(code: number) { res.statusCode = code; return res; },
            send(payload: any) { res.body = payload; return res; },
        };
        return res;
    };
    const req = { headers: { 'x-userid': 'user-1', 'x-localecode': 'en-us' }, params: { id: 'streak-1' }, query: {} };
    let repairStub: sinon.SinonStub;
    let historyEntryStub: sinon.SinonStub;

    beforeEach(() => {
        sinon.stub(Store.streaks, 'getById').resolves({
            id: 'streak-1', userId: 'user-1', currentStreak: 1, longestStreak: 12,
        });
        sinon.stub(Store.streaks, 'getHistoryByStreakId').resolves([
            { eventType: 'missed', streakBefore: 12, createdAt: new Date(Date.now() - 5 * HOUR) },
        ]);
        repairStub = sinon.stub(Store.streaks, 'repairStreak').resolves({
            id: 'streak-1', currentStreak: 13, lastCompletedDate: '2026-11-29',
        });
        historyEntryStub = sinon.stub(Store.streaks, 'createHistoryEntry').resolves({} as any);
        sinon.stub(Store.users, 'getUserById').resolves([{ id: 'user-1', settingsTimezone: 'America/Chicago' }] as any);
    });

    afterEach(() => sinon.restore());

    it('returns 402 for a free account and repairs nothing', async () => {
        sinon.stub(Store.users, 'findUser').resolves([{ accessLevels: [AccessLevels.DEFAULT] }]);
        const res = makeRes();
        await repairStreak(req as any, res, (() => {}) as any);
        expect(res.statusCode).to.equal(402);
        expect(repairStub.called).to.equal(false);
    });

    it('repairs once for an entitled account and records the repair', async () => {
        sinon.stub(Store.users, 'findUser').resolves([{ accessLevels: [AccessLevels.HABITS_PREMIUM] }]);
        const res = makeRes();
        await repairStreak(req as any, res, (() => {}) as any);
        expect(res.statusCode).to.equal(200);
        expect(repairStub.firstCall.args).to.deep.equal(['streak-1', 1, 13, 13]);
        expect(historyEntryStub.firstCall.args[0].eventType).to.equal('repaired');
        // #3491: a repair names where it came from, so the readiness report can tell Plus from later sources.
        expect(historyEntryStub.firstCall.args[0].metadata).to.deep.equal({ source: 'plus' });
    });

    it('answers 409 when a concurrent repair already won', async () => {
        sinon.stub(Store.users, 'findUser').resolves([{ accessLevels: [AccessLevels.HABITS_LIFETIME] }]);
        repairStub.resolves(undefined);
        const res = makeRes();
        await repairStreak(req as any, res, (() => {}) as any);
        expect(res.statusCode).to.equal(409);
        expect(historyEntryStub.called).to.equal(false);
    });
});
