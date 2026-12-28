/**
 * Integration Tests — the retention ladder's reads (#3205)
 *
 * The habits digest tells a lapse from a rest day with two raw-SQL reads (#3201):
 * `OnboardingMessagesStore.getRetentionProfiles`, whose `lastCheckinWeekCompletions` is bounded
 * by `date_trunc('week', …)`, and `UserHabitsStore.getActiveCadencesForUsers`. The unit suites
 * (`retentionLadder.test.ts`, `handlers-habits-digest-retention.test.ts`) stub both stores with
 * hand-built rows, so a wrong week bound — a Sunday-based week, an off-by-one, `<` for `<=` —
 * would ship green and quietly mis-send "we miss you" comebacks. These run the SQL for real.
 *
 * Prerequisites:
 * - Start infrastructure: docker compose -f docker-compose.infra.yml up -d
 * - Run migrations: npm run migrations:run
 * - Run tests: npm run test:integration
 */
import { expect } from 'chai';
import Store from '../../src/store';
import {
    getTestConnection,
    closeTestConnection,
    checkConnection,
} from './testDbConnection';

const conn = () => getTestConnection();

// One Monday-to-Sunday week, plus the Sunday before it. 2026-11-30 is a Monday.
const SUNDAY_BEFORE = '2026-11-29';
const MONDAY = '2026-11-30';
const TUESDAY = '2026-12-01';
const WEDNESDAY = '2026-12-02';

describe('Integration Tests - retention ladder reads (#3205)', () => {
    let skipTests = false;
    let userSeq = 0;
    let createdUserIds: string[] = [];

    before(async () => {
        skipTests = !(await checkConnection());
    });

    afterEach(async () => {
        if (skipTests || !createdUserIds.length) return;
        // habit_goals, user_habits, habit_checkins and habit_pauses all cascade from main.users.
        await conn().write.query('DELETE FROM main."users" WHERE id = ANY($1::uuid[])', [createdUserIds]).catch(() => null);
        createdUserIds = [];
    });

    after(async () => {
        await closeTestConnection();
    });

    /** The row for `userId`, failing the test (rather than a later property read) when it's missing. */
    const rowFor = <T extends { userId: string }>(rows: T[], userId: string): T => {
        const row = rows.find((r) => r.userId === userId);
        if (!row) throw new Error(`no row for user ${userId}`);
        return row;
    };

    const mkUser = async () => {
        userSeq += 1;
        const name = `retention-ladder-${Date.now()}-${userSeq}`;
        const result = await conn().write.query(
            `INSERT INTO main."users" ("userName", "firstName", "email", "password", "accessLevels")
             VALUES ($1, 'Retention', $2, 'x', '["user.default"]')
             RETURNING id`,
            [name, `${name}@example-test.com`],
        );
        const userId = result.rows[0].id as string;
        createdUserIds.push(userId);
        return userId;
    };

    const mkGoal = async (userId: string, opts: { frequencyType?: string; frequencyCount?: number } = {}) => {
        const result = await conn().write.query(
            `INSERT INTO habits."habit_goals" ("createdByUserId", "name", "frequencyType", "frequencyCount")
             VALUES ($1, 'Read', $2, $3)
             RETURNING id`,
            [userId, opts.frequencyType || 'daily', opts.frequencyCount ?? 1],
        );
        return result.rows[0].id as string;
    };

    const mkUserHabit = async (userId: string, habitGoalId: string, status = 'active') => {
        await conn().write.query(
            `INSERT INTO habits."user_habits" ("userId", "habitGoalId", "status", "startedAt")
             VALUES ($1, $2, $3, $4::date)`,
            [userId, habitGoalId, status, SUNDAY_BEFORE],
        );
    };

    const mkCheckin = async (
        userId: string,
        habitGoalId: string,
        scheduledDate: string,
        opts: { localDate?: string | null; status?: string } = {},
    ) => {
        await conn().write.query(
            `INSERT INTO habits."habit_checkins" ("userId", "habitGoalId", "scheduledDate", "localDate", "status")
             VALUES ($1, $2, $3::date, $4::date, $5)`,
            [userId, habitGoalId, scheduledDate, opts.localDate === undefined ? scheduledDate : opts.localDate, opts.status || 'completed'],
        );
    };

    describe('OnboardingMessagesStore.getRetentionProfiles', () => {
        it('bounds lastCheckinWeekCompletions to the Monday-based week of the last check-in, through it', async () => {
            if (skipTests) return;
            const userId = await mkUser();
            const habitGoalId = await mkGoal(userId, { frequencyType: 'weekly', frequencyCount: 3 });
            await mkUserHabit(userId, habitGoalId);

            await mkCheckin(userId, habitGoalId, SUNDAY_BEFORE); // the previous week: excluded
            await mkCheckin(userId, habitGoalId, MONDAY);
            await mkCheckin(userId, habitGoalId, TUESDAY, { status: 'missed' }); // not completed: excluded
            await mkCheckin(userId, habitGoalId, WEDNESDAY);

            const [profile] = await Store.onboardingMessages.getRetentionProfiles([userId]);

            expect(profile.userId).to.equal(userId);
            expect(profile.lastCheckinDate).to.equal(WEDNESDAY);
            expect(profile.firstCheckinDate).to.equal(SUNDAY_BEFORE);
            expect(profile.firstHabitStartedDate).to.equal(SUNDAY_BEFORE);
            expect(profile.lastCheckinWeekCompletions.map((c) => c.localDate).sort()).to.deep.equal([MONDAY, WEDNESDAY]);
            profile.lastCheckinWeekCompletions.forEach((c) => expect(c.habitGoalId).to.equal(habitGoalId));
        });

        it('counts a check-in on the Monday it was made in the user\'s timezone, not its UTC scheduledDate', async () => {
            if (skipTests) return;
            const userId = await mkUser();
            const habitGoalId = await mkGoal(userId);
            await mkUserHabit(userId, habitGoalId);

            // Made late on Monday in America/Chicago: the UTC habit day is already Tuesday.
            await mkCheckin(userId, habitGoalId, TUESDAY, { localDate: MONDAY });
            await mkCheckin(userId, habitGoalId, WEDNESDAY);
            // A row from before `localDate` existed falls back to scheduledDate.
            const otherGoalId = await mkGoal(userId);
            await mkCheckin(userId, otherGoalId, TUESDAY, { localDate: null });

            const [profile] = await Store.onboardingMessages.getRetentionProfiles([userId]);

            expect(profile.lastCheckinDate).to.equal(WEDNESDAY);
            expect(profile.lastCheckinWeekCompletions
                .map((c) => `${c.habitGoalId === habitGoalId ? 'goal' : 'other'}:${c.localDate}`)
                .sort()).to.deep.equal(['goal:2026-11-30', 'goal:2026-12-02', 'other:2026-12-01']);
        });

        it('returns null dates and no completions for a user who never checked in', async () => {
            if (skipTests) return;
            const userId = await mkUser();
            const activeUserId = await mkUser();
            const habitGoalId = await mkGoal(activeUserId);
            await mkCheckin(activeUserId, habitGoalId, MONDAY);

            const profiles = await Store.onboardingMessages.getRetentionProfiles([userId, activeUserId]);
            const profile = rowFor(profiles, userId);

            expect(profiles).to.have.length(2);
            expect(profile.lastCheckinDate).to.equal(null);
            expect(profile.firstCheckinDate).to.equal(null);
            expect(profile.firstHabitStartedDate).to.equal(null);
            expect(profile.lastCheckinWeekCompletions).to.deep.equal([]);
        });
    });

    describe('UserHabitsStore.getActiveCadencesForUsers', () => {
        it('returns only active habits, for every requested user, each row carrying its userId', async () => {
            if (skipTests) return;
            const userA = await mkUser();
            const userB = await mkUser();
            const userWithNone = await mkUser();

            const goalA = await mkGoal(userA, { frequencyType: 'weekly', frequencyCount: 3 });
            const archivedGoalA = await mkGoal(userA);
            const goalB = await mkGoal(userB);
            await mkUserHabit(userA, goalA);
            await mkUserHabit(userA, archivedGoalA, 'archived');
            await mkUserHabit(userB, goalB);
            await conn().write.query(
                `INSERT INTO habits."habit_pauses" ("userId", "habitGoalId", "pausedOn", "resumedOn")
                 VALUES ($1, $2, $3::date, $4::date)`,
                [userB, goalB, MONDAY, WEDNESDAY],
            );

            const rows = await Store.userHabits.getActiveCadencesForUsers([userA, userB, userWithNone]);

            expect(rows.map((r) => `${r.userId}:${r.habitGoalId}`).sort())
                .to.deep.equal([`${userA}:${goalA}`, `${userB}:${goalB}`].sort());

            const rowA = rowFor(rows, userA);
            expect(rowA.frequencyType).to.equal('weekly');
            expect(rowA.frequencyCount).to.equal(3);
            expect(rowA.pausedRanges).to.deep.equal([]);

            const rowB = rowFor(rows, userB);
            expect(rowB.pausedRanges).to.deep.equal([{ from: MONDAY, until: WEDNESDAY }]);
        });

        it('carries the first day of the current streak, and keeps a habit that has no streak row (#3736)', async () => {
            if (skipTests) return;
            const userId = await mkUser();
            const checkedInGoal = await mkGoal(userId);
            const untouchedGoal = await mkGoal(userId);
            await mkUserHabit(userId, checkedInGoal);
            await mkUserHabit(userId, untouchedGoal);
            await conn().write.query(
                `INSERT INTO habits."streaks" ("userId", "habitGoalId", "isActive", "currentStreak", "currentStreakStartDate", "lastCompletedDate")
                 VALUES ($1, $2, true, 2, $3::date, $4::date)`,
                [userId, checkedInGoal, TUESDAY, WEDNESDAY],
            );
            const byGoal = (rows: any[]) => Object.fromEntries(rows
                .filter((row) => row.userId === userId)
                .map((row) => [row.habitGoalId, row.currentStreakStartDate]));
            const expected = { [checkedInGoal]: TUESDAY, [untouchedGoal]: null };

            expect(byGoal(await Store.userHabits.getActiveCadencesForUsers([userId]))).to.deep.equal(expected);
            expect(byGoal(await Store.userHabits.getDetailByUser(userId, 'active', { weekStart: MONDAY, today: WEDNESDAY }))).to.deep.equal(expected);
            expect(byGoal(await Store.userHabits.getActiveForReminders(WEDNESDAY, MONDAY, 100))).to.deep.equal(expected);
        });

        it('returns nothing for an empty user list without querying', async () => {
            const rows = await Store.userHabits.getActiveCadencesForUsers([]);
            expect(rows).to.deep.equal([]);
        });
    });

    it('leaves deactivated accounts out of the reminders, and keeps those where the column is null (#3845)', async () => {
        if (skipTests) return;
        const setDeactivated = async (value: boolean | null) => {
            const userId = await mkUser();
            await mkUserHabit(userId, await mkGoal(userId));
            await conn().write.query('UPDATE main."users" SET "settingsIsAccountSoftDeleted" = $2 WHERE id = $1', [userId, value]);
            return userId;
        };
        const gone = await setDeactivated(true);
        const active = await setDeactivated(false);
        const unset = await setDeactivated(null);
        const ids = [gone, active, unset];

        const reminded = (await Store.userHabits.getActiveForReminders(WEDNESDAY, MONDAY, 1000))
            .map((row) => row.userId)
            .filter((userId) => ids.includes(userId));

        expect(reminded.sort()).to.deep.equal([active, unset].sort());
        expect([...await Store.users.getDeactivatedIds(ids)]).to.deep.equal([gone]);
    });

    // The daily digest leaves a user to the hourly morning pass only when Postgres lists their zone (#3833).
    it('lists only the time zones Postgres knows', async () => {
        if (skipTests) return;
        const listed = await Store.users.getListedTimeZones(['Australia/Sydney', 'Asia/Jakarta', 'Not/AZone']);
        expect([...listed].sort()).to.deep.equal(['Asia/Jakarta', 'Australia/Sydney']);
    });
});
