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
import { runPledgeVerdictPass } from '../../src/handlers/helpers/pledgeVerdictDigest';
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

    describe('the weekly verdict', () => {
        // Monday 2026-12-21, midday in every US zone: the week of WEEK has just closed.
        const NOW = new Date('2026-12-21T17:00:00.000Z');

        const runForMember = async () => {
            const queued: string[] = [];
            await runPledgeVerdictPass(async (toUserId) => {
                queued.push(toUserId);
                return 'queued';
            }, NOW);
            const rows = await Store.pledgeMisses.getRecentByPact(pactId, WEEK);
            return { pushes: queued.filter((id) => id === memberId).length, misses: rows.length };
        };

        beforeEach(async () => {
            if (skipTests) return;
            const { write } = getTestConnection();
            await write.query('UPDATE habits.pacts SET "startDate" = $2, "endDate" = $3 WHERE id = $1', [pactId, '2026-12-01', '2026-12-31']);
            await write.query(
                `INSERT INTO habits.pact_members ("pactId", "userId", role, status, "joinedAt", pledge)
                 VALUES ($1, $2, 'creator', 'active', '2026-12-01', $3)
                 ON CONFLICT ("pactId", "userId") DO UPDATE SET status = 'active', pledge = EXCLUDED.pledge`,
                [pactId, memberId, JSON.stringify({ amount: 5, charityKey: 'wwf', pledgedAt: '2026-12-01T12:00:00.000Z' })],
            );
        });

        it('records and announces an empty week', async () => {
            if (skipTests) return;
            expect(await runForMember()).to.deep.equal({ pushes: 1, misses: 1 });
        });

        it('says nothing about the same week when the habit was paused', async () => {
            if (skipTests) return;
            await Store.habitPauses.create({
                userId: memberId, habitGoalId: goalId, pausedOn: '2026-12-10', streakAtPause: 9,
            });
            expect(await runForMember()).to.deep.equal({ pushes: 0, misses: 0 });
        });

        it('counts a Plus member\'s due weekly freeze, and a day another of their pacts won (#3844)', async () => {
            if (skipTests) return;
            const { write } = getTestConnection();
            // Checked in to Friday the 18th, so Saturday and Sunday are open and one freeze is due.
            await write.query(
                `INSERT INTO habits.streaks ("userId", "habitGoalId", "currentStreak", "longestStreak", "currentStreakStartDate",
                    "lastCompletedDate", "gracePeriodDays", "graceDaysUsed", "isActive")
                 VALUES ($1, $2, 18, 18, '2026-12-01', '2026-12-18', 1, 1, true)`,
                [memberId, goalId],
            );
            await write.query(
                `INSERT INTO habits.habit_checkins ("userId", "habitGoalId", "scheduledDate", status)
                 SELECT $1, $2, day::date, 'completed' FROM generate_series('2026-12-14'::date, '2026-12-18'::date, '1 day') AS day`,
                [memberId, goalId],
            );
            const other = await Store.pacts.create({
                creatorUserId: memberId, partnerUserId: partnerId, habitGoalId: goalId, pactType: 'accountability', status: 'active', durationDays: 30,
            } as any);
            await write.query(
                `INSERT INTO habits.pact_streak_days ("pactId", "streakDate", "activeMemberCount", "completedCount")
                 VALUES ($1, '2026-12-19', 2, 1)`,
                [other.id],
            );
            try {
                expect(await runForMember()).to.deep.equal({ pushes: 1, misses: 1 });
                await write.query('DELETE FROM habits.pledge_misses WHERE "pactId" = $1', [pactId]);

                await write.query(
                    'UPDATE main.users SET "accessLevels" = $2 WHERE id = $1',
                    [memberId, JSON.stringify([AccessLevels.DEFAULT, AccessLevels.HABITS_PREMIUM])],
                );
                expect(await runForMember()).to.deep.equal({ pushes: 0, misses: 0 });
            } finally {
                await write.query('DELETE FROM habits.pacts WHERE id = $1', [other.id]);
            }
        });
    });
});
