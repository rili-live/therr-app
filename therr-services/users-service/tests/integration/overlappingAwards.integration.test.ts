/**
 * Integration Tests — achievement awards that overlap (#3922)
 *
 * The lock lives in Postgres, which a stubbed store cannot show.
 *
 * Prerequisites: see pactHost.integration.test.ts
 */
import { expect } from 'chai';
import sinon from 'sinon';
import { randomUUID } from 'crypto';
import { achievements } from 'therr-js-utilities/config';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { createOrUpdateAchievement } from '../../src/handlers/helpers/achievements';
import { awardConsistencyMultiAchievement } from '../../src/handlers/helpers/awardHabitAchievements';
import * as notifyModule from '../../src/utilities/notifyUserOfUpdate';
import { LeaderboardXpValues } from '../../src/utilities/leaderboardHelpers';
import { getTestConnection, closeTestConnection, checkConnection } from './testDbConnection';

describe('Integration Tests - overlapping achievement awards (#3922)', () => {
    const RUNG = 'socialite_1_1';
    const { countToComplete, xp } = achievements[RUNG];
    let skipTests = false;
    let userId: string;
    let points: sinon.SinonStub;
    let notify: sinon.SinonStub;

    const award = (progressCount = 1, brand = 'habits') => createOrUpdateAchievement({
        authorization: 'Bearer test',
        'x-userid': userId,
        'x-brand-variation': brand,
        'x-platform': 'mobile',
        'x-localecode': 'en-us',
    } as any, { achievementClass: 'socialite', achievementTier: '1_1', progressCount });

    const awardAtOnce = (times: number) => Promise.all(Array.from({ length: times }, () => award()));

    const rows = (brand = 'habits') => Store.userAchievements.get(brand, { userId, achievementClass: 'socialite' });

    before(async () => {
        skipTests = !(await checkConnection());
        if (skipTests) {
            console.log('\n⚠️  Database not available. Skipping integration tests.\n');
        }
    });

    beforeEach(async () => {
        if (skipTests) return;
        const suffix = randomUUID().slice(0, 12);
        const [user] = await Store.users.createUser({
            email: `overlap-${suffix}@example-test.com`,
            password: randomUUID(), // nobody signs in as them
            firstName: 'First',
            lastName: 'Last',
            userName: `overlap${suffix}`,
            hasAgreedToTerms: true,
            accessLevels: JSON.stringify([AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED]),
            verificationCodes: JSON.stringify({ email: {} }),
        } as any);
        userId = user.id;
        points = sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([]);
        notify = sinon.stub(notifyModule, 'default').resolves(undefined as any);
    });

    afterEach(async () => {
        sinon.restore();
        if (skipTests) return;
        await getTestConnection().write.query('DELETE FROM main.users WHERE id = $1', [userId]);
    });

    after(async () => {
        await closeTestConnection();
    });

    it('leaves one row for two first awards, and counts both', async function run() {
        if (skipTests) this.skip();
        await awardAtOnce(2);

        const found = await rows();
        expect(found.map((row) => [row.achievementId, row.progressCount])).to.deep.equal([[RUNG, 2]]);
    });

    it('adds both of two awards to a rung in progress', async function run() {
        if (skipTests) this.skip();
        await Store.userAchievements.create('habits', [{
            userId, achievementId: RUNG, achievementClass: 'socialite', achievementTier: '1_1', progressCount: 0,
        }]);
        await awardAtOnce(2);

        const found = await rows();
        expect(found.map((row) => [row.achievementId, row.progressCount])).to.deep.equal([[RUNG, 2]]);
    });

    it('completes, pays and announces a rung once, and carries the rest on', async function run() {
        if (skipTests) this.skip();
        await award(countToComplete - 1);
        points.resetHistory();
        const results = await awardAtOnce(4);

        const completed = results.flatMap(({ created, updated }) => [...created, ...updated]).filter((row) => row.completedAt);
        expect(completed.map((row) => row.achievementId)).to.deep.equal([RUNG]);
        expect(notify.callCount).to.equal(1);
        const paid = points.getCalls().reduce((sum, call) => sum + call.args[3], 0);
        expect(paid).to.equal((4 * LeaderboardXpValues.activityUnit) + xp);

        const found = await rows();
        expect(found).to.have.length(2);
        expect(found.reduce((sum, row) => sum + row.progressCount, 0)).to.equal(countToComplete + 3);
    });

    it('finishes more awards at once than the pool has connections', async function run() {
        if (skipTests) this.skip();
        await awardAtOnce(20);

        const found = await rows();
        expect(found.reduce((sum, row) => sum + row.progressCount, 0)).to.equal(20);
        expect(new Set(found.map((row) => row.achievementId)).size).to.equal(found.length);
    });

    it('fails only the award when its connection drops, and the next one works', async function run() {
        if (skipTests) this.skip();
        const uncaught: Error[] = [];
        const onUncaught = (err: Error) => { uncaught.push(err); };
        const mochaListeners = process.listeners('uncaughtException');
        process.removeAllListeners('uncaughtException');
        process.on('uncaughtException', onUncaught);
        const lockKey = `userAchievements:habits:${userId}:socialite:1_1`;
        const holder = await getTestConnection().write.connect();

        try {
            // Holding the lock keeps the award waiting, so it can be cut off in the middle.
            await holder.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [lockKey]);
            const outcome = award().then(() => 'saved', () => 'failed');
            let killed = 0;
            for (let i = 0; i < 100 && !killed; i += 1) {
                // eslint-disable-next-line no-await-in-loop
                await new Promise((resolve) => { setTimeout(resolve, 20); });
                // eslint-disable-next-line no-await-in-loop
                killed = (await holder.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
                    WHERE application_name = 'users-service:write' AND wait_event_type = 'Lock'
                    AND query LIKE '%pg_advisory_xact_lock%'`)).rowCount || 0;
            }
            expect(killed).to.equal(1);
            expect(await outcome).to.equal('failed');
            await new Promise((resolve) => { setTimeout(resolve, 50); });
        } finally {
            await holder.query('SELECT pg_advisory_unlock_all()');
            holder.release();
            process.removeListener('uncaughtException', onUncaught);
            mochaListeners.forEach((listener) => process.on('uncaughtException', listener));
        }

        expect(uncaught).to.deep.equal([]);
        await award();
        expect((await rows()).map((row) => row.progressCount)).to.deep.equal([1]);
    });

    // A level is not progress to add: what it still lacks depends on what the other award wrote (#3920).
    it('completes each rung up to a level once, however many awards report it', async function run() {
        if (skipTests) this.skip();
        const reach = (perfectHabits: number) => awardConsistencyMultiAchievement({
            authorization: 'Bearer test',
            'x-userid': userId,
            'x-brand-variation': 'habits',
            'x-platform': 'mobile',
            'x-localecode': 'en-us',
        } as any, perfectHabits);
        const found = async () => (await Store.userAchievements.get('habits', { userId, achievementClass: 'consistency' }))
            .map((row) => [row.achievementId, row.progressCount, !!row.completedAt])
            .sort();

        await Promise.all([reach(2), reach(2), reach(2)]);
        expect(await found()).to.deep.equal([['consistency_1_2', 2, true]]);

        await Promise.all([reach(5), reach(5), reach(3)]);
        expect(await found()).to.deep.equal([
            ['consistency_1_2', 2, true], ['consistency_1_2_1', 3, true], ['consistency_1_2_2', 5, true],
        ]);
        expect(notify.callCount).to.equal(3);
    });

    it('keeps the two apps apart', async function run() {
        if (skipTests) this.skip();
        await Promise.all([award(1), award(2, 'therr')]);

        expect((await rows()).map((row) => row.progressCount)).to.deep.equal([1]);
        expect((await rows('therr')).map((row) => row.progressCount)).to.deep.equal([2]);
    });
});
