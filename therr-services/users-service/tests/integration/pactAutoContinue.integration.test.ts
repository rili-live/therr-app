/**
 * Integration Tests — auto-continuing a pact at the end of its cycle (#3271)
 *
 * The digest's expiry sweep continues a pact into its next cycle, with every member still active,
 * when every active member checked in during the final week. The rule reads real check-in rows by
 * date window and the continuation writes three tables, so it runs against a real database here.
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
import { autoContinuePact, shouldAutoContinuePact } from '../../src/handlers/helpers/pactAutoContinue';
import { normalizeDateString } from '../../src/utilities/streakHelpers';
import {
    getTestConnection,
    closeTestConnection,
    checkConnection,
    cleanupTestData,
} from './testDbConnection';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('Integration Tests - pact auto-continue (#3271)', () => {
    let skipTests = false;
    let userIds: string[] = [];
    let goalIds: string[] = [];

    before(async () => {
        skipTests = !(await checkConnection());
        if (skipTests) {
            console.log('\n⚠️  Database not available. Skipping integration tests.\n');
        }
    });

    afterEach(async () => {
        if (skipTests) return;
        const { write } = getTestConnection();
        await Promise.all(userIds.map((id) => write.query('DELETE FROM habits.habit_checkins WHERE "userId" = $1', [id]).catch(() => null)));
        await Promise.all(userIds.map((id) => write.query('DELETE FROM habits.streaks WHERE "userId" = $1', [id]).catch(() => null)));
        await Promise.all(goalIds.map((id) => write.query(
            'DELETE FROM habits.pact_members WHERE "pactId" IN (SELECT id FROM habits.pacts WHERE "habitGoalId" = $1)',
            [id],
        ).catch(() => null)));
        // Successors point at their predecessor, so delete newest first.
        await Promise.all(goalIds.map((id) => write.query(
            'DELETE FROM habits.pacts WHERE "habitGoalId" = $1 AND "renewedFromPactId" IS NOT NULL',
            [id],
        ).catch(() => null)));
        await Promise.all(goalIds.map((id) => write.query('DELETE FROM habits.pacts WHERE "habitGoalId" = $1', [id]).catch(() => null)));
        await Promise.all(goalIds.map((id) => write.query('DELETE FROM habits.user_habits WHERE "habitGoalId" = $1', [id]).catch(() => null)));
        await Promise.all(goalIds.map((id) => write.query('DELETE FROM habits.habit_goals WHERE id = $1', [id]).catch(() => null)));
        await Promise.all(userIds.map((id) => cleanupTestData('users', { id }).catch(() => null)));
        userIds = [];
        goalIds = [];
    });

    after(async () => {
        await closeTestConnection();
    });

    const createUser = async (suffix: string) => {
        const params: ICreateUserParams = {
            email: `auto-continue-${suffix}@example-test.com`,
            password: await bcrypt.hash('TestPassword123!', 4),
            firstName: `First${suffix}`,
            lastName: `Last${suffix}`,
            userName: `autocont${suffix}`,
            hasAgreedToTerms: true,
            accessLevels: JSON.stringify([AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED]),
            verificationCodes: JSON.stringify({ email: {} }),
        };
        const [user] = await Store.users.createUser(params);
        userIds.push(user.id);
        return user;
    };

    /** An active, two-member pact whose 30-day window ended `endedHoursAgo` hours ago (un-swept). */
    const createEndedPact = async (endedHoursAgo = 2) => {
        const creator = await createUser(`c${Date.now() % 100000}`);
        const partner = await createUser(`p${Date.now() % 100000}`);
        const goal = await Store.habitGoals.create({ name: 'Auto-continue goal', frequencyType: 'daily', createdByUserId: creator.id } as any);
        goalIds.push(goal.id);
        const endDate = new Date(Date.now() - endedHoursAgo * 60 * 60 * 1000);
        const startDate = new Date(endDate.getTime() - 30 * DAY_MS);
        const pact = await Store.pacts.create({
            creatorUserId: creator.id, partnerUserId: partner.id, habitGoalId: goal.id, startDate, durationDays: 30,
        } as any);
        await Store.pacts.update(pact.id, { status: 'active', endDate } as any);
        await Store.pactMembers.create({
            pactId: pact.id, userId: creator.id, role: 'creator', status: 'active',
        });
        await Store.pactMembers.create({
            pactId: pact.id, userId: partner.id, role: 'partner', status: 'active',
        });
        return {
            creator, partner, goal, pact: await Store.pacts.getById(pact.id), endDate,
        };
    };

    const checkIn = (userId: string, habitGoalId: string, date: Date) => Store.habitCheckins.create({
        userId, habitGoalId, scheduledDate: normalizeDateString(date), localDate: normalizeDateString(date), status: 'completed', completedAt: date,
    });

    const activeMembers = async (pactId: string) => (await Store.pactMembers.getByPactId(pactId)).filter((m: any) => m.status === 'active');

    it('continues a pact whose members both checked in during the final week, keeping everyone active', async () => {
        if (skipTests) return;
        const {
            creator, partner, goal, pact, endDate,
        } = await createEndedPact();
        await checkIn(creator.id, goal.id, new Date(endDate.getTime() - 2 * DAY_MS));
        await checkIn(partner.id, goal.id, new Date(endDate.getTime() - 5 * DAY_MS));
        const streak = await Store.streaks.getOrCreate(creator.id, goal.id, pact.id);
        await Store.streaks.update(streak.id, { currentStreak: 12, longestStreak: 12 } as any);

        const members = await activeMembers(pact.id);
        expect(await shouldAutoContinuePact(pact, members)).to.equal(true);
        const next = await autoContinuePact(pact, members);

        expect(next.status).to.equal('active');
        expect(next.renewedFromPactId).to.equal(pact.id);
        expect(Number(next.renewalCycleNumber)).to.equal(2);
        expect(new Date(next.startDate).getTime()).to.equal(endDate.getTime());
        const nextMembers = await Store.pactMembers.getByPactId(next.id);
        expect(nextMembers.map((m: any) => m.status)).to.deep.equal(['active', 'active']);
        expect((await Store.pacts.getById(pact.id)).status).to.equal('expired');

        // Exactly one live successor, and the personal streak untouched (it is keyed on the habit).
        const successors = await getTestConnection().read.query('SELECT id FROM habits.pacts WHERE "renewedFromPactId" = $1', [pact.id]);
        expect(successors.rows).to.have.length(1);
        expect((await Store.streaks.getByUserAndHabit(creator.id, goal.id)).currentStreak).to.equal(12);

        // A check-in the next day credits the new cycle for both members — the resolution the
        // partner fan-out (partnerCheckedIn) and the shared pact streak hang off.
        const forCreator = await Store.pacts.getActiveByUserAndHabitGoal(creator.id, goal.id);
        const forPartner = await Store.pacts.getActiveByUserAndHabitGoal(partner.id, goal.id);
        expect(forCreator.map((p: any) => p.id)).to.deep.equal([next.id]);
        expect(forPartner.map((p: any) => p.id)).to.deep.equal([next.id]);

        // Idempotent: a second run finds the successor and creates nothing.
        expect(await autoContinuePact(pact, members)).to.equal(null);
    });

    it('keeps today\'s behaviour when a member did not check in during the final week', async () => {
        if (skipTests) return;
        const {
            creator, partner, goal, pact, endDate,
        } = await createEndedPact();
        await checkIn(creator.id, goal.id, new Date(endDate.getTime() - 1 * DAY_MS));
        // The partner's last check-in is ten days before the end: outside the window.
        await checkIn(partner.id, goal.id, new Date(endDate.getTime() - 10 * DAY_MS));

        expect(await shouldAutoContinuePact(pact, await activeMembers(pact.id))).to.equal(false);
    });

    it('does not continue for a member who checked in, then archived the habit (#3742)', async () => {
        if (skipTests) return;
        const {
            creator, partner, goal, pact, endDate,
        } = await createEndedPact();
        await checkIn(creator.id, goal.id, new Date(endDate.getTime() - 2 * DAY_MS));
        await checkIn(partner.id, goal.id, new Date(endDate.getTime() - 5 * DAY_MS));
        await Store.userHabits.getOrCreate(creator.id, goal.id);
        const tracked = await Store.userHabits.getOrCreate(partner.id, goal.id);
        const members = await activeMembers(pact.id);
        expect(await shouldAutoContinuePact(pact, members)).to.equal(true);

        const { write } = getTestConnection();
        await write.query('UPDATE habits.user_habits SET "status" = \'archived\' WHERE id = $1', [tracked.id]);
        expect(await shouldAutoContinuePact(pact, members)).to.equal(false);

        // Bringing the habit back before the end counts as still being in.
        await Store.userHabits.reviveArchivedByHabit(partner.id, goal.id);
        expect(await shouldAutoContinuePact(pact, members)).to.equal(true);
    });
});
