import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { BUDDY_QUEST_BONUS_XP, completeBuddyQuest } from '../../src/handlers/buddyQuest';

/**
 * Buddy Quest's bonus point: one leaderboard point per local day for winning the habit buddy's
 * mini game. The game is client-side, so the daily cap — enforced by the daily_bonuses ledger's
 * UNIQUE (userId, source, sourceKey) — is the whole of its integrity.
 */

const USER = 'aaaaaaaa-0000-4000-8000-000000000001';

const habitsHeaders = {
    'x-userid': USER,
    'x-localecode': 'en-us',
    'x-brand-variation': BrandVariations.HABITS,
};

const callHandler = async (body: Record<string, any> = {}, headers: Record<string, any> = habitsHeaders) => {
    const captured: { statusCode?: number; body?: any } = {};
    const res: any = {
        status(code: number) {
            captured.statusCode = code;
            return this;
        },
        send(payload: any) {
            captured.body = payload;
            return this;
        },
    };
    await (completeBuddyQuest as any)({
        headers, params: {}, body, query: {},
    }, res);
    return captured;
};

describe('Buddy Quest — POST /habits/buddy-quest/me/completed', () => {
    let claim: sinon.SinonStub;
    let incrementPoints: sinon.SinonStub;
    let clock: sinon.SinonFakeTimers;

    beforeEach(() => {
        // 2026-12-12T03:30Z is still Dec 11 in Chicago and already Dec 12 in Tokyo.
        clock = sinon.useFakeTimers({ now: new Date('2026-12-12T03:30:00.000Z'), toFake: ['Date'] });
        sinon.stub(Store.users, 'getUserById').resolves([{ id: USER, settingsTimezone: 'America/Chicago' }] as any);
        claim = sinon.stub(Store.dailyBonuses, 'claim').callsFake(async (params) => ({
            id: 'bonus-1', awardedAt: new Date(), ...params,
        }) as any);
        incrementPoints = sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([{ points: 41 }] as any);
    });

    afterEach(() => {
        clock.restore();
        sinon.restore();
        delete process.env.HABIT_BUDDY_QUEST_BONUS_ENABLED;
    });

    it('pays one point onto the Habits leaderboard for the first win of the local day', async () => {
        const { statusCode, body } = await callHandler({ score: 1200, durationMs: 95000, enemiesDefeated: 3 });

        expect(statusCode).to.equal(200);
        expect(body).to.deep.equal({ awarded: true, bonusXp: BUDDY_QUEST_BONUS_XP, localDate: '2026-12-11' });
        expect(claim.firstCall.args[0]).to.include({
            userId: USER,
            brandVariation: 'habits',
            source: 'buddy-quest',
            sourceKey: '2026-12-11',
            bonusXp: 1,
        });
        expect(incrementPoints.calledOnce).to.equal(true);
        expect(incrementPoints.firstCall.args[0]).to.equal('habits');
        expect(incrementPoints.firstCall.args[3]).to.equal(1);
    });

    it('pays nothing for a second win the same day', async () => {
        claim.resolves(null);
        const { statusCode, body } = await callHandler();

        expect(statusCode).to.equal(200);
        expect(body).to.deep.equal({ awarded: false, bonusXp: 0, localDate: '2026-12-11' });
        expect(incrementPoints.called).to.equal(false);
    });

    it('picks the day on the server: the saved zone wins over the device zone', async () => {
        await callHandler({ timeZone: 'Asia/Tokyo', date: '2030-01-01' });
        expect(claim.firstCall.args[0].sourceKey).to.equal('2026-12-11');
    });

    it('falls back to the device zone when the account has none', async () => {
        (Store.users.getUserById as sinon.SinonStub).resolves([{ id: USER, settingsTimezone: null }] as any);
        await callHandler({ timeZone: 'Asia/Tokyo' });
        expect(claim.firstCall.args[0].sourceKey).to.equal('2026-12-12');
    });

    it('is Friends with Habits only', async () => {
        const { statusCode, body } = await callHandler({}, { ...habitsHeaders, 'x-brand-variation': 'therr' });
        expect(statusCode).to.equal(200);
        expect(body.awarded).to.equal(false);
        expect(claim.called).to.equal(false);
    });

    it('does nothing when switched off', async () => {
        process.env.HABIT_BUDDY_QUEST_BONUS_ENABLED = 'false';
        const { body } = await callHandler();
        expect(body.awarded).to.equal(false);
        expect(claim.called).to.equal(false);
    });

    it('still answers the win when the leaderboard write fails', async () => {
        incrementPoints.rejects(new Error('connection reset'));
        const { statusCode, body } = await callHandler();
        expect(statusCode).to.equal(200);
        expect(body.awarded).to.equal(true);
    });

    it('rejects a request with no user', async () => {
        const { statusCode } = await callHandler({}, { ...habitsHeaders, 'x-userid': undefined });
        expect(statusCode).to.equal(401);
        expect(claim.called).to.equal(false);
    });
});
