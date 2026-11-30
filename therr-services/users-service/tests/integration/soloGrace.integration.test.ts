/**
 * Integration Tests — the first-habit solo grace (#3267)
 *
 * The day-6 reminder's candidate query and the shared-invite stamp are raw SQL over
 * habits.user_habits, habits.onboarding_messages and main.users, so they run against a real
 * database here.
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
import { soloGraceReminderMessageKey } from '../../src/store/OnboardingMessagesStore';
import { SOLO_GRACE_DAYS } from '../../src/handlers/helpers/soloHabitAccess';
import {
    getTestConnection,
    closeTestConnection,
    checkConnection,
    cleanupTestData,
} from './testDbConnection';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

describe('Integration Tests - solo grace (#3267)', () => {
    let skipTests = false;
    let userIds: string[] = [];
    let goalIds: string[] = [];

    before(async () => {
        skipTests = !(await checkConnection());
    });

    afterEach(async () => {
        if (skipTests) return;
        const { write } = getTestConnection();
        await Promise.all(userIds.map((id) => write.query('DELETE FROM habits.onboarding_messages WHERE "userId" = $1', [id]).catch(() => null)));
        await Promise.all(userIds.map((id) => write.query('DELETE FROM habits.user_habits WHERE "userId" = $1', [id]).catch(() => null)));
        await Promise.all(goalIds.map((id) => write.query('DELETE FROM habits.habit_goals WHERE id = $1', [id]).catch(() => null)));
        await Promise.all(userIds.map((id) => cleanupTestData('users', { id }).catch(() => null)));
        userIds = [];
        goalIds = [];
    });

    after(async () => {
        await closeTestConnection();
    });

    /** A user tracking one habit under the grace, started `startedDaysAgo` days ago. */
    const createGraceHabit = async (suffix: string, startedDaysAgo: number) => {
        const [user] = await Store.users.createUser({
            email: `solo-grace-${suffix}@example-test.com`,
            password: await bcrypt.hash('TestPassword123!', 4),
            userName: `sologrc${suffix}`,
            hasAgreedToTerms: true,
            accessLevels: JSON.stringify([AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED]),
            verificationCodes: JSON.stringify({ email: {} }),
        } as any);
        userIds.push(user.id);
        const goal = await Store.habitGoals.create({ name: 'Read', frequencyType: 'daily', createdByUserId: user.id } as any);
        goalIds.push(goal.id);
        const row = await Store.userHabits.getOrCreate(user.id, goal.id);
        await getTestConnection().write.query(
            'UPDATE habits.user_habits SET "soloGraceStartedAt" = $2 WHERE id = $1',
            [row.id, new Date(Date.now() - startedDaysAgo * DAY_MS)],
        );
        return { user, goal, row };
    };

    const window = () => {
        const now = new Date();
        return [now, new Date(now.getTime() + 36 * HOUR_MS)] as const;
    };

    it('finds a grace habit ending within the window, with the habit name and user settings', async () => {
        if (skipTests) return;
        const { user, row } = await createGraceHabit('a', SOLO_GRACE_DAYS - 0.5);
        await createGraceHabit('b', 2); // ends in 5 days: outside the window
        await createGraceHabit('c', SOLO_GRACE_DAYS + 1); // already ended

        const [after, before] = window();
        const rows = await Store.onboardingMessages.getSoloGraceEndingCandidates(SOLO_GRACE_DAYS, after, before, 50);
        const mine = rows.filter((r) => userIds.includes(r.userId));

        expect(mine.map((r) => r.userHabitId)).to.deep.equal([row.id]);
        expect(mine[0]).to.include({ userId: user.id, habitGoalName: 'Read' });
    });

    it('leaves out a row whose reminder was claimed, or whose invite link was shared', async () => {
        if (skipTests) return;
        const claimed = await createGraceHabit('d', SOLO_GRACE_DAYS - 0.5);
        const shared = await createGraceHabit('e', SOLO_GRACE_DAYS - 0.5);

        expect(await Store.onboardingMessages.claim(claimed.user.id, soloGraceReminderMessageKey(claimed.row.id), 'push')).to.equal(true);
        expect(await Store.onboardingMessages.claim(claimed.user.id, soloGraceReminderMessageKey(claimed.row.id), 'push')).to.equal(false);
        const stamped = await Store.userHabits.markSoloGraceInviteShared(shared.row.id, shared.user.id);
        expect(stamped?.soloGraceInviteSharedAt).to.not.equal(null);

        const [after, before] = window();
        const rows = await Store.onboardingMessages.getSoloGraceEndingCandidates(SOLO_GRACE_DAYS, after, before, 50);
        expect(rows.filter((r) => userIds.includes(r.userId))).to.have.length(0);
    });

    it('stamps the share once, and only on the caller\'s own grace row', async () => {
        if (skipTests) return;
        const { user, row } = await createGraceHabit('f', 3);
        const other = await createGraceHabit('g', 3);

        const first = await Store.userHabits.markSoloGraceInviteShared(row.id, user.id);
        const second = await Store.userHabits.markSoloGraceInviteShared(row.id, user.id);
        expect(new Date(second!.soloGraceInviteSharedAt as any).getTime())
            .to.equal(new Date(first!.soloGraceInviteSharedAt as any).getTime());

        expect(await Store.userHabits.markSoloGraceInviteShared(row.id, other.user.id)).to.equal(undefined);
    });
});
