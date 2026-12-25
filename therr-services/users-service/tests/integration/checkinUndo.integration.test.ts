/**
 * Integration Tests for Users Service — undoing a check-in (DELETE /habits/checkins/:id)
 *
 * Undo used to delete the check-in and re-open the day for the daily streak, but leave the habit's
 * own streak credited. A mis-tap that was undone still counted, together with any freeze it spent
 * or run it reset. Checking in again the same day then read as a re-submission, so the daily
 * streak's day stayed open and the streak was lost at midnight although the habit was done.
 *
 * Prerequisites:
 * - Start infrastructure: docker compose -f docker-compose.infra.yml up -d
 * - Run migrations: npm run migrations:run
 * - Run tests: npm run test:integration
 */
import { expect } from 'chai';
import sinon from 'sinon';
import { createCheckin, deleteCheckin } from '../../src/handlers/habitCheckins';
import * as leaderboards from '../../src/handlers/helpers/leaderboards';
import Store from '../../src/store';
import { addDays, getLocalDate } from '../../src/utilities/dailyStreak';
import { normalizeDateString } from '../../src/utilities/streakHelpers';
import { getTestConnection, checkConnection } from './testDbConnection';

const conn = () => getTestConnection();
const TIME_ZONE = 'America/Chicago';

const invoke = async (handler: any, userId: string, extra: any) => {
    const res: any = {
        status(code: number) {
            res.statusCode = code;
            return res;
        },
        send(body: any) {
            res.body = body;
            return res;
        },
    };
    await handler({
        headers: {
            'x-userid': userId,
            'x-username': 'undo-tester',
            'x-localecode': 'en-us',
            'x-brand-variation': 'habits',
            authorization: 'Bearer test',
        },
        params: {},
        query: {},
        body: {},
        ...extra,
    }, res, () => undefined);
    return res;
};

describe('Integration Tests - Undoing a check-in', () => {
    let skipTests = false;
    let seq = 0;
    let userIds: string[] = [];
    let today: string;

    before(async () => {
        if (!(await checkConnection())) {
            console.log('\n⚠️  Database not available. Skipping integration tests.');
            skipTests = true;
        }
    });

    beforeEach(() => {
        today = getLocalDate(TIME_ZONE);
    });

    afterEach(async () => {
        sinon.restore();
        if (skipTests || !userIds.length) return;
        await conn().write.query('DELETE FROM main."users" WHERE id = ANY($1::uuid[])', [userIds]).catch(() => undefined);
        userIds = [];
    });

    const setup = async (streak?: {
        current: number; longest?: number; freezes?: number; freezesUsed?: number; daysAgo: number;
    }) => {
        seq += 1;
        const name = `checkin-undo-${Date.now()}-${seq}`;
        const user = await conn().write.query(`
            INSERT INTO main."users" ("userName", "firstName", "lastName", "email", "password", "accessLevels", "settingsTimezone")
            VALUES ($1::text, 'Un', 'Do', $1::text || '@example-test.com', 'x', '["user.default"]', $2) RETURNING id
        `, [name, TIME_ZONE]);
        const userId = user.rows[0].id as string;
        userIds.push(userId);
        const goal = await conn().write.query(`
            INSERT INTO habits."habit_goals" ("createdByUserId", "name", "goalType", "frequencyType", "category")
            VALUES ($1, 'Test Habit', 'build_good', 'daily', 'health') RETURNING id
        `, [userId]);
        const habitGoalId = goal.rows[0].id as string;
        if (streak) {
            const last = addDays(today, -streak.daysAgo);
            await conn().write.query(`
                INSERT INTO habits."streaks" ("userId", "habitGoalId", "isActive", "currentStreak", "currentStreakStartDate",
                    "longestStreak", "longestStreakStartDate", "longestStreakEndDate",
                    "gracePeriodDays", "graceDaysUsed", "lastCompletedDate")
                VALUES ($1, $2, true, $3, $4, $5, $4, $6, $7, $8, $6)
            `, [
                userId, habitGoalId, streak.current, addDays(last, -(streak.current - 1)),
                streak.longest ?? streak.current, last, streak.freezes ?? 1, streak.freezesUsed ?? 0,
            ]);
        }
        return { userId, habitGoalId };
    };

    type Subject = Awaited<ReturnType<typeof setup>>;

    const checkIn = (s: Subject, extra: any = {}) => invoke(createCheckin, s.userId, {
        body: {
            habitGoalId: s.habitGoalId, scheduledDate: today, timeZone: TIME_ZONE, status: 'completed', ...extra,
        },
    });
    const undo = (s: Subject, id: string) => invoke(deleteCheckin, s.userId, { params: { id } });

    const readStreak = async (s: Subject) => {
        const { rows: [row] } = await conn().write.query(
            'SELECT * FROM habits."streaks" WHERE "userId" = $1 AND "habitGoalId" = $2',
            [s.userId, s.habitGoalId],
        );
        const day = (value: any) => (value ? normalizeDateString(value) : null);
        return {
            currentStreak: row.currentStreak,
            currentStreakStartDate: day(row.currentStreakStartDate),
            lastCompletedDate: day(row.lastCompletedDate),
            longestStreak: row.longestStreak,
            longestStreakStartDate: day(row.longestStreakStartDate),
            longestStreakEndDate: day(row.longestStreakEndDate),
            gracePeriodDays: row.gracePeriodDays,
            graceDaysUsed: row.graceDaysUsed,
        };
    };
    const readEvents = async (s: Subject): Promise<string[]> => (await conn().write.query(
        'SELECT "eventType" FROM habits."streak_history" WHERE "userId" = $1 ORDER BY "createdAt"',
        [s.userId],
    )).rows.map((row) => row.eventType);
    const readDaily = async (s: Subject) => {
        const daily = await Store.userDailyStreaks.getOrCreate(s.userId);
        return { currentStreak: daily.currentStreak, lastUpheldDate: daily.lastUpheldDate };
    };

    it('puts the streak back to what it was', async () => {
        if (skipTests) return;
        const s = await setup({ current: 4, daysAgo: 1 });
        const before = await readStreak(s);

        const first = await checkIn(s);
        expect((await readStreak(s)).currentStreak).to.equal(5);

        expect((await undo(s, first.body.id)).statusCode).to.equal(200);
        expect(await readStreak(s)).to.deep.equal(before);
        expect(await readEvents(s)).to.deep.equal(['undone']);
    });

    it('takes a first ever check-in back to an unstarted streak', async () => {
        if (skipTests) return;
        const s = await setup();

        const first = await checkIn(s);
        await undo(s, first.body.id);

        const after = await readStreak(s);
        expect(after.currentStreak).to.equal(0);
        expect(after.longestStreak).to.equal(0);
        expect(after.lastCompletedDate).to.equal(null);
    });

    it('gives back the freeze the check-in spent', async () => {
        if (skipTests) return;
        const s = await setup({ current: 4, freezes: 2, daysAgo: 2 });
        const before = await readStreak(s);

        const first = await checkIn(s);
        expect(first.body.graceDaysConsumed).to.equal(1);
        await undo(s, first.body.id);

        expect(await readStreak(s)).to.deep.equal(before);
    });

    it('undoes a reset, and leaves no break behind to repair', async () => {
        if (skipTests) return;
        const s = await setup({
            current: 9, freezes: 1, freezesUsed: 1, daysAgo: 6,
        });
        const before = await readStreak(s);

        const first = await checkIn(s);
        expect((await readStreak(s)).currentStreak).to.equal(1);
        await undo(s, first.body.id);

        expect(await readStreak(s)).to.deep.equal(before);
        expect(await readEvents(s)).to.deep.equal(['undone']);
    });

    it('takes back the freeze a milestone earned, and pays the milestone once', async () => {
        if (skipTests) return;
        const award = sinon.spy(leaderboards, 'awardLeaderboardPoints');
        const s = await setup({ current: 6, freezes: 1, daysAgo: 1 });
        const before = await readStreak(s);

        const first = await checkIn(s);
        expect((await readStreak(s)).gracePeriodDays).to.equal(2);
        await undo(s, first.body.id);
        expect(await readStreak(s)).to.deep.equal(before);

        await checkIn(s);
        const redone = await readStreak(s);
        expect(redone.currentStreak).to.equal(7);
        expect(redone.gracePeriodDays).to.equal(2);
        const paid = (label: string) => award.getCalls().filter((call) => call.args[2] === label).length;
        expect(paid('streak-milestone:7'), 'milestone XP').to.equal(1);
        expect(paid(`daily-streak-day:${today}`), 'daily-streak XP').to.equal(1);
    });

    it('credits both streaks again when the habit is checked in after an undo', async () => {
        if (skipTests) return;
        const s = await setup({ current: 4, daysAgo: 1 });

        const first = await checkIn(s);
        const dailyAfterFirst = await readDaily(s);
        expect(dailyAfterFirst.lastUpheldDate).to.equal(today);
        await undo(s, first.body.id);
        expect((await readDaily(s)).lastUpheldDate).to.not.equal(today);

        const second = await checkIn(s);

        expect(second.statusCode).to.equal(201);
        expect((await readStreak(s)).currentStreak).to.equal(5);
        expect(await readDaily(s)).to.deep.equal(dailyAfterFirst);
    });

    it('can be undone twice', async () => {
        if (skipTests) return;
        const s = await setup({ current: 4, daysAgo: 1 });
        const before = await readStreak(s);

        await undo(s, (await checkIn(s)).body.id);
        await undo(s, (await checkIn(s)).body.id);

        expect(await readStreak(s)).to.deep.equal(before);
    });

    // A check-in from before the snapshot existed, or a streak that moved in between.
    it('still restores the daily streak on a redo when the habit streak could not go back', async () => {
        if (skipTests) return;
        const s = await setup({ current: 4, daysAgo: 1 });

        const first = await checkIn(s);
        await conn().write.query('UPDATE habits."streak_history" SET "metadata" = NULL WHERE "userId" = $1', [s.userId]);
        await undo(s, first.body.id);
        expect((await readStreak(s)).currentStreak, 'left alone').to.equal(5);
        expect((await readDaily(s)).lastUpheldDate).to.not.equal(today);

        await checkIn(s);

        expect((await readStreak(s)).currentStreak, 'not credited twice').to.equal(5);
        expect((await readDaily(s)).lastUpheldDate).to.equal(today);
    });

    // #3325: a check-in that fails after spending freezes or resetting the run is retried.
    [
        { what: 'the freeze', seed: { current: 5, freezes: 1, daysAgo: 2 } },
        {
            what: 'the run',
            seed: {
                current: 9, freezes: 1, freezesUsed: 1, daysAgo: 6,
            },
        },
    ].forEach(({ what, seed }) => {
        it(`gives back ${what} when the check-in only went through on a retry`, async () => {
            if (skipTests) return;
            const s = await setup(seed);
            const before = await readStreak(s);

            const failing = sinon.stub(Store.streaks, 'incrementStreak').rejects(new Error('connection lost'));
            expect((await checkIn(s)).statusCode).to.equal(500);
            failing.restore();
            const retried = await checkIn(s);
            expect(retried.statusCode).to.equal(201);
            await undo(s, retried.body.id);

            expect(await readStreak(s)).to.deep.equal(before);
        });
    });

    it('pays a milestone the redo reaches for the first time', async () => {
        if (skipTests) return;
        const award = sinon.spy(leaderboards, 'awardLeaderboardPoints');
        const s = await setup({ current: 5, freezes: 1, daysAgo: 2 });

        const first = await checkIn(s);
        expect((await readStreak(s)).currentStreak).to.equal(6);
        await undo(s, first.body.id);
        // Yesterday's check-in arrives late, from the app's offline queue.
        await checkIn(s, { scheduledDate: addDays(today, -1) });
        await checkIn(s);

        expect((await readStreak(s)).currentStreak).to.equal(7);
        expect(award.getCalls().filter((call) => call.args[2] === 'streak-milestone:7').length).to.equal(1);
    });

    it('pays a milestone once when the run reaches it again on a later day', async () => {
        if (skipTests) return;
        const award = sinon.spy(leaderboards, 'awardLeaderboardPoints');
        const s = await setup({ current: 6, freezes: 2, daysAgo: 2 });

        const misTap = await checkIn(s, { scheduledDate: addDays(today, -1) });
        await undo(s, misTap.body.id);
        await checkIn(s);

        expect((await readStreak(s)).currentStreak).to.equal(7);
        expect(award.getCalls().filter((call) => call.args[2] === 'streak-milestone:7').length).to.equal(1);
    });

    it('does not take a repaired streak back', async () => {
        if (skipTests) return;
        const s = await setup({
            current: 9, freezes: 1, freezesUsed: 1, daysAgo: 6,
        });

        const first = await checkIn(s);
        const { rows: [streak] } = await conn().write.query('SELECT id FROM habits."streaks" WHERE "userId" = $1', [s.userId]);
        await Store.streaks.repairStreak(streak.id, 1, 10, 10);
        await undo(s, first.body.id);

        expect((await readStreak(s)).currentStreak).to.equal(10);
    });

    it('lets only one of two undos through', async () => {
        if (skipTests) return;
        const s = await setup({ current: 4, daysAgo: 1 });
        const first = await checkIn(s);

        const results = await Promise.all([undo(s, first.body.id), undo(s, first.body.id)]);

        expect(results.map((res) => res.statusCode).sort()).to.deep.equal([200, 404]);
        expect((await readStreak(s)).currentStreak).to.equal(4);
    });
});
