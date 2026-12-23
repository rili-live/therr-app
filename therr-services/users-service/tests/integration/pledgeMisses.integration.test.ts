/**
 * Integration Tests — missed pledge weeks and "Done, I gave" (#2990)
 *
 * The idempotency here is the database's: a UNIQUE constraint for the record, a COALESCE for the
 * answer. Neither can be seen from a stubbed store.
 *
 * Prerequisites:
 * - Start infrastructure: docker compose -f docker-compose.infra.yml up -d
 * - Run migrations: npm run migrations:run
 * - Run tests: npm run test:integration
 */
import { expect } from 'chai';
import bcrypt from 'bcrypt';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { ICreateUserParams } from '../../src/store/UsersStore';
import { normalizeDateString } from '../../src/utilities/streakHelpers';
import {
    getTestConnection,
    closeTestConnection,
    checkConnection,
    cleanupTestData,
} from './testDbConnection';

const WEEK = '2026-12-14';

describe('Integration Tests - pledge misses (#2990)', () => {
    let skipTests = false;
    let memberId: string;
    let partnerId: string;
    let goalId: string;
    let pactId: string;

    const createUser = async (suffix: string) => {
        const params: ICreateUserParams = {
            email: `pledge-miss-${suffix}@example-test.com`,
            password: await bcrypt.hash('TestPassword123!', 4),
            firstName: 'Pledge',
            lastName: 'Miss',
            userName: `pledgemiss${suffix}`,
            hasAgreedToTerms: true,
            accessLevels: JSON.stringify([AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED]),
            verificationCodes: JSON.stringify({ email: {} }),
        };
        const [user] = await Store.users.createUser(params);
        return user.id;
    };

    before(async () => {
        skipTests = !(await checkConnection());
        if (skipTests) {
            console.log('\n⚠️  Database not available. Skipping integration tests.\n');
        }
    });

    beforeEach(async () => {
        if (skipTests) return;
        const stamp = Date.now() % 1000000;
        memberId = await createUser(`m${stamp}`);
        partnerId = await createUser(`p${stamp}`);
        const goal = await Store.habitGoals.create({ name: 'Pledge goal', frequencyType: 'daily', createdByUserId: memberId } as any);
        goalId = goal.id;
        const pact = await Store.pacts.create({
            creatorUserId: memberId,
            partnerUserId: partnerId,
            habitGoalId: goalId,
            pactType: 'accountability',
            status: 'active',
            durationDays: 30,
        } as any);
        pactId = pact.id;
    });

    afterEach(async () => {
        if (skipTests) return;
        const { write } = getTestConnection();
        await write.query('DELETE FROM habits.pacts WHERE id = $1', [pactId]);
        await write.query('DELETE FROM habits.habit_goals WHERE id = $1', [goalId]);
        await cleanupTestData('users', { id: memberId });
        await cleanupTestData('users', { id: partnerId });
    });

    after(async () => {
        await closeTestConnection();
    });

    const record = (userId: string, weekStart = WEEK, amount = 5) => Store.pledgeMisses.create({
        pactId, userId, weekStart, amount, charityKey: 'wwf',
    });

    it('keeps one row per member per week, with the first snapshot', async () => {
        if (skipTests) return;

        expect(await record(memberId)).to.include({ amount: 5, charityKey: 'wwf', honouredAt: null });
        expect(await record(memberId, WEEK, 50)).to.equal(undefined);
        await record(partnerId);

        const rows = await Store.pledgeMisses.getRecentByPact(pactId, WEEK);
        expect(rows).to.have.length(2);
        expect(rows.map((row) => row.amount)).to.deep.equal([5, 5]);
        expect(normalizeDateString(rows[0].weekStart)).to.equal(WEEK);
    });

    it('honours only the caller\'s own week, and a repeated tap keeps the first time', async () => {
        if (skipTests) return;
        await record(memberId);
        await record(partnerId);

        const first = await Store.pledgeMisses.honour(pactId, memberId, WEEK);
        const second = await Store.pledgeMisses.honour(pactId, memberId, WEEK);

        expect(first?.honouredAt).to.not.equal(null);
        expect(second?.honouredAt).to.deep.equal(first?.honouredAt);
        const rows = await Store.pledgeMisses.getRecentByPact(pactId, WEEK);
        expect(rows.find((row) => row.userId === partnerId)?.honouredAt).to.equal(null);
        expect(await Store.pledgeMisses.honour(pactId, memberId, '2026-12-07')).to.equal(undefined);
    });

    it('reads only recent weeks, newest first', async () => {
        if (skipTests) return;
        await record(memberId, '2026-11-02');
        await record(memberId, '2026-12-07');
        await record(memberId, WEEK);

        const rows = await Store.pledgeMisses.getRecentByPact(pactId, '2026-11-24');
        expect(rows.map((row) => normalizeDateString(row.weekStart))).to.deep.equal([WEEK, '2026-12-07']);
    });
});
