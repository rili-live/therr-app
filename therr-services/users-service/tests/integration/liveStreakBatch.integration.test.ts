/**
 * Integration Tests — a pact list's live streaks, read in one batch (#3843)
 *
 * The habit card reads the facts about a lapsed streak one streak at a time, a pact list for everyone
 * at once, with other queries. Both must reach the same count, and only the real queries can show it.
 *
 * Prerequisites:
 * - Start infrastructure: docker compose -f docker-compose.infra.yml up -d
 * - Run migrations: npm run migrations:run
 * - Run tests: npm run test:integration
 */
import { expect } from 'chai';
import { randomUUID } from 'crypto';
import { AccessLevels } from 'therr-js-utilities/constants';
import { quoteTableName } from 'therr-js-utilities/db';
import { loadLiveStreakCounts, loadLiveStreaks } from '../../src/handlers/helpers/liveStreakRead';
import Store from '../../src/store';
import { addDays, getLocalDate, getWeekStart } from '../../src/utilities/dailyStreak';
import {
    getTestConnection,
    closeTestConnection,
    checkConnection,
} from './testDbConnection';

const TODAY = getLocalDate('UTC');
const daysAgo = (count: number) => addDays(TODAY, -count);
const LAST_MONDAY = addDays(getWeekStart(TODAY), -7);

describe('Integration Tests - live streaks in one batch (#3843)', () => {
    let skipTests = false;
    const userIds: string[] = [];
    const goals: Record<string, any> = {};
    const streaksByName: Record<string, any> = {};

    const query = (sql: string, values: any[] = []) => getTestConnection().write.query(sql, values).then(({ rows }) => rows);
    const insert = async (table: string, row: Record<string, any>) => {
        const keys = Object.keys(row);
        const columns = keys.map((key) => `"${key}"`).join(', ');
        const placeholders = keys.map((_key, i) => `$${i + 1}`).join(', ');
        const [created] = await query(
            `INSERT INTO ${quoteTableName(table)} (${columns}) VALUES (${placeholders}) RETURNING *`,
            Object.values(row),
        );
        return created;
    };

    /** A person whose 12-day streak, without freezes, ended with a last check-in on `lastCompletedDate`. */
    const createMember = async (name: string, goal: any, lastCompletedDate: string, streak: Record<string, any> = {}, user: Record<string, any> = {}) => {
        const { id: userId } = await insert('main.users', {
            email: `${randomUUID()}@example-test.com`,
            userName: `u${randomUUID().slice(0, 12)}`,
            password: 'x',
            hasAgreedToTerms: true,
            verificationCodes: '{}',
            accessLevels: JSON.stringify([AccessLevels.DEFAULT]),
            settingsTimezone: 'UTC',
            ...user,
        });
        userIds.push(userId);
        await insert('habits.user_habits', { userId, habitGoalId: goal.id, startedAt: `${daysAgo(60)}T12:00:00Z` });
        streaksByName[name] = await insert('habits.streaks', {
            userId,
            habitGoalId: goal.id,
            currentStreak: 12,
            longestStreak: 12,
            lastCompletedDate,
            currentStreakStartDate: daysAgo(40),
            gracePeriodDays: 0,
            graceDaysUsed: 0,
            isActive: true,
            ...streak,
        });
        return userId;
    };

    /** A pact that won every day of the past three weeks, with this person in it. */
    const createWinningPact = async (
        userId: string,
        goal: any,
        pact: Record<string, any> = {},
        memberStatus: string | null = 'active',
        joinedOn: string | null = null,
    ) => {
        const { id: pactId } = await insert('habits.pacts', {
            creatorUserId: userId,
            habitGoalId: goal.id,
            pactType: 'accountability',
            status: 'active',
            durationDays: 90,
            startDate: daysAgo(40),
            endDate: addDays(TODAY, 50),
            ...pact,
        });
        if (memberStatus) {
            await insert('habits.pact_members', {
                pactId, userId, role: 'creator', status: memberStatus, joinedAt: joinedOn && `${joinedOn}T12:00:00Z`,
            });
        }
        await query(
            `INSERT INTO habits.pact_streak_days ("pactId", "streakDate", "activeMemberCount", "completedCount")
             SELECT $1, day, 3, 2 FROM generate_series($2::date, $3::date, '1 day') day`,
            [pactId, daysAgo(21), daysAgo(1)],
        );
    };

    const checkIn = (userId: string, goal: any, scheduledDate: string) => insert('habits.habit_checkins', {
        userId, habitGoalId: goal.id, scheduledDate, status: 'completed',
    });

    before(async () => {
        skipTests = !(await checkConnection());
        if (skipTests) {
            console.log('\n⚠️  Database not available. Skipping integration tests.\n');
            return;
        }
        const owner = await insert('main.users', {
            email: `${randomUUID()}@example-test.com`,
            userName: `u${randomUUID().slice(0, 12)}`,
            password: 'x',
            hasAgreedToTerms: true,
            verificationCodes: '{}',
            accessLevels: '[]',
        });
        userIds.push(owner.id);
        const createGoal = async (params: Record<string, any>) => {
            const goal = await insert('habits.habit_goals', { name: 'Batch goal', createdByUserId: owner.id, ...params });
            goals[goal.id] = goal;
            return goal;
        };
        const daily = await createGoal({ frequencyType: 'daily', frequencyCount: 1 });
        const weekly = await createGoal({ frequencyType: 'weekly', frequencyCount: 3 });

        await createMember('ended', daily, daysAgo(5));
        await createMember('checked in yesterday', daily, daysAgo(1));

        const paused = await createMember('paused', daily, daysAgo(5));
        await insert('habits.habit_pauses', {
            userId: paused, habitGoalId: daily.id, pausedOn: daysAgo(4), streakAtPause: 12,
        });
        const pausedLongAgo = await createMember('paused before the gap', daily, daysAgo(5));
        await insert('habits.habit_pauses', {
            userId: pausedLongAgo, habitGoalId: daily.id, pausedOn: daysAgo(30), resumedOn: daysAgo(20), streakAtPause: 1,
        });

        await createWinningPact(await createMember('covered', daily, daysAgo(5)), daily);
        await createWinningPact(await createMember('covered, no member row', daily, daysAgo(5)), daily, {}, null);
        await createWinningPact(await createMember('left the pact', daily, daysAgo(5)), daily, {}, 'left');
        await createWinningPact(await createMember('pact completed', daily, daysAgo(5)), daily, { status: 'completed' });
        await createWinningPact(await createMember('pact past its end', daily, daysAgo(5)), daily, { endDate: daysAgo(1) });

        await createWinningPact(await createMember('joined after the days were won', daily, daysAgo(5)), daily, {}, 'active', daysAgo(1));
        await createWinningPact(await createMember('joined before the days were won', daily, daysAgo(5)), daily, {}, 'active', daysAgo(4));

        await createMember('Plus with a due freeze', daily, daysAgo(2), {}, {
            accessLevels: JSON.stringify([AccessLevels.DEFAULT, AccessLevels.HABITS_PREMIUM]),
        });

        // The daily streak took this habit's freeze for the one missed day, or another habit's (#3842).
        const frozen = await createMember('missed day paid by its own freeze', daily, daysAgo(2));
        const frozenByOther = await createMember('missed day paid by another habit', daily, daysAgo(2));
        await Promise.all([[frozen, daily.id], [frozenByOther, weekly.id]].map(([userId, freezeHabitGoalId]) => insert('habits.daily_streak_days', {
            userId, localDate: daysAgo(1), status: 'frozen', freezeHabitGoalId, streakAfter: 12,
        })));

        const metWeek = await createMember('weekly, target met', weekly, addDays(LAST_MONDAY, 4));
        await Promise.all([0, 2, 4].map((day) => checkIn(metWeek, weekly, addDays(LAST_MONDAY, day))));
        const shortWeek = await createMember('weekly, target missed', weekly, addDays(LAST_MONDAY, 4));
        await checkIn(shortWeek, weekly, addDays(LAST_MONDAY, 4));
    });

    after(async () => {
        if (!skipTests) {
            await query('DELETE FROM habits.pacts WHERE "creatorUserId" = ANY($1)', [userIds]);
            await query('DELETE FROM habits.habit_goals WHERE id = ANY($1)', [Object.keys(goals)]);
            await query('DELETE FROM main.users WHERE id = ANY($1)', [userIds]);
        }
        await closeTestConnection();
    });

    it('reaches the count of the habit card for everyone on the list', async () => {
        if (skipTests) return;

        const names = Object.keys(streaksByName);
        const rows = await Store.streaks.getByUserHabitPairs(names.map((name) => streaksByName[name]));
        const rowOf = (name: string) => rows.find((row: any) => row.id === streaksByName[name].id);

        const counts = await loadLiveStreakCounts(rows as any[], goals, () => TODAY);
        const cards = await loadLiveStreaks(rows as any[], () => TODAY);

        const listed = Object.fromEntries(names.map((name) => [name, counts.get(rowOf(name))]));
        expect(listed).to.deep.equal(Object.fromEntries(names.map((name) => [name, cards.get(rowOf(name))?.liveStreak])));
        expect(listed).to.deep.equal({
            ended: 0,
            'checked in yesterday': 12,
            paused: 12,
            'paused before the gap': 0,
            covered: 12,
            'covered, no member row': 12,
            'left the pact': 0,
            // The days it won go on counting (#3832).
            'pact completed': 12,
            'pact past its end': 12,
            'joined after the days were won': 0,
            'joined before the days were won': 12,
            'Plus with a due freeze': 12,
            'missed day paid by its own freeze': 12,
            'missed day paid by another habit': 0,
            'weekly, target met': 12,
            'weekly, target missed': 0,
        });
    });
});
