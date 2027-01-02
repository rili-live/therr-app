/**
 * Integration Tests — claiming an achievement's points (#3929)
 *
 * The row lock lives in Postgres, which a stubbed store cannot show.
 *
 * Prerequisites: see oneFreezePerMissedDay.integration.test.ts
 */
import { expect } from 'chai';
import { randomUUID } from 'crypto';
import sinon from 'sinon';
import { claimAchievement } from '../../src/handlers/userAchievements';
import Store from '../../src/store';
import { getTestConnection, checkConnection } from './testDbConnection';

describe('Integration Tests - claiming an achievement (#3929)', () => {
    const POINTS = 5;
    let skipTests = false;
    let userId: string;
    let achievementId: string;
    const query = (sql: string, params: any[]) => getTestConnection().write.query(sql, params).then(({ rows }) => rows);

    const createUser = async () => {
        const [{ id }] = await query(`
            INSERT INTO main."users" ("userName", "firstName", "lastName", "email", "password", "accessLevels", "settingsTherrCoinTotal")
            VALUES ($1::text, 'Claim', 'Tester', $1::text || '@example-test.com', 'x', '["user.default"]', 10) RETURNING id
        `, [`claim-${randomUUID().slice(0, 12)}`]);
        return id;
    };
    const claim = async (claimantId = userId, brand = 'habits') => {
        const res: any = { status: sinon.stub().returnsThis(), send: sinon.stub().returnsThis() };
        await claimAchievement({
            headers: { 'x-userid': claimantId, 'x-brand-variation': brand, 'x-localecode': 'en-us' },
            params: { id: achievementId },
        } as any, res);
        return { statusCode: res.status.args[0][0], body: res.send.args[0][0] };
    };
    const balance = async (id = userId) => {
        const [{ total }] = await query('SELECT "settingsTherrCoinTotal" AS total FROM main."users" WHERE id = $1', [id]);
        return Number(total);
    };
    const unclaimed = async () => {
        const row = await Store.userAchievements.getById('habits', achievementId);
        return Number(row.unclaimedRewardPts);
    };

    before(async () => {
        skipTests = !(await checkConnection());
        if (skipTests) {
            console.log('\n⚠️  Database not available. Skipping integration tests.\n');
        }
    });

    beforeEach(async () => {
        if (skipTests) return;
        userId = await createUser();
        [{ id: achievementId }] = await Store.userAchievements.create('habits', [{
            userId,
            achievementId: 'socialite_1_1',
            achievementClass: 'socialite',
            achievementTier: '1_1',
            progressCount: 1,
            completedAt: new Date(),
            unclaimedRewardPts: POINTS,
        }]);
    });

    afterEach(async () => {
        sinon.restore();
        if (skipTests) return;
        await query('DELETE FROM main."users" WHERE id = $1', [userId]);
    });

    it('pays once when two claims arrive together', async function run() {
        if (skipTests) this.skip();
        const answers = await Promise.all([claim(), claim()]);

        expect(answers.map(({ statusCode }) => statusCode).sort()).to.deep.equal([200, 400]);
        expect(answers.find(({ statusCode }) => statusCode === 400)?.body.message).to.equal('AlreadyClaimed');
        expect(await balance()).to.equal(10 + POINTS);
        expect(await unclaimed()).to.equal(0);
    });

    it('leaves the points claimable when the payment fails', async function run() {
        if (skipTests) this.skip();
        const pay = sinon.stub(Store.users, 'updateUser').rejects(new Error('Connection terminated unexpectedly'));

        expect((await claim()).statusCode).to.equal(500);
        expect([await balance(), await unclaimed()]).to.deep.equal([10, POINTS]);

        pay.restore();
        const { statusCode, body } = await claim();
        expect(statusCode).to.equal(200);
        expect([body.id, Number(body.unclaimedRewardPts)]).to.deep.equal([achievementId, 0]);
        expect([await balance(), await unclaimed()]).to.deep.equal([10 + POINTS, 0]);
    });

    it('takes the payment back when the claim fails after it', async function run() {
        if (skipTests) this.skip();
        const outcome = await Store.userAchievements.claimPoints('habits', { id: achievementId, userId }, async (client, points) => {
            await Store.users.updateUser({ settingsTherrCoinTotal: points }, { id: userId }, client);
            throw new Error('Connection terminated unexpectedly');
        }).catch((err) => err);

        expect(outcome).to.be.instanceOf(Error);
        expect([await balance(), await unclaimed()]).to.deep.equal([10, POINTS]);
    });

    it('refuses an unfinished achievement, another person\'s and another app\'s', async function run() {
        if (skipTests) this.skip();
        const strangerId = await createUser();

        try {
            expect((await claim(strangerId)).statusCode).to.equal(404);
            expect((await claim(userId, 'therr')).statusCode).to.equal(404);
            expect(await balance(strangerId)).to.equal(10);

            await query('UPDATE main."userAchievements" SET "completedAt" = NULL WHERE id = $1', [achievementId]);
            const { statusCode, body } = await claim();
            expect([statusCode, body.message]).to.deep.equal([400, 'IncompleteAchievement']);
            expect([await balance(), await unclaimed()]).to.deep.equal([10, POINTS]);
        } finally {
            await query('DELETE FROM main."users" WHERE id = $1', [strangerId]);
        }
    });
});
