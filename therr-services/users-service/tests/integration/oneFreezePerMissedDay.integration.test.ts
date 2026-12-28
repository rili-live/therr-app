/**
 * Integration Tests for Users Service — one missed day costs one streak freeze (#3842)
 *
 * The daily streak covers a missed day with a freeze from one of the user's habits, and the habit's
 * next check-in charged the same day to the same pool again. With one freeze, whichever of the two
 * ran first took it and the other streak was lost.
 *
 * Prerequisites:
 * - Start infrastructure: docker compose -f docker-compose.infra.yml up -d
 * - Run migrations: npm run migrations:run
 * - Run tests: npm run test:integration
 */
import { expect } from 'chai';
import sinon from 'sinon';
import { createCheckin, deleteCheckin } from '../../src/handlers/habitCheckins';
import { applyLiveToday, evaluateDailyStreak, rewindDailyStreak } from '../../src/handlers/helpers/dailyStreak';
import { loadLiveStreaks } from '../../src/handlers/helpers/liveStreakRead';
import Store from '../../src/store';
import { addDays, getLocalDate } from '../../src/utilities/dailyStreak';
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
            'x-username': 'freeze-tester',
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

describe('Integration Tests - One missed day costs one streak freeze', () => {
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

    /** A daily habit done every day for 12 days up to `daysAgo`, and a daily streak settled up to there. */
    const setup = async (freezes: number, daysAgo = 2) => {
        seq += 1;
        const name = `one-freeze-${Date.now()}-${seq}`;
        const last = addDays(today, -daysAgo);
        const start = addDays(last, -11);
        const { rows: [{ id: userId }] } = await conn().write.query(`
            INSERT INTO main."users" ("userName", "firstName", "lastName", "email", "password", "accessLevels", "settingsTimezone")
            VALUES ($1::text, 'One', 'Freeze', $1::text || '@example-test.com', 'x', '["user.default"]', $2) RETURNING id
        `, [name, TIME_ZONE]);
        userIds.push(userId);
        const { rows: [{ id: habitGoalId }] } = await conn().write.query(`
            INSERT INTO habits."habit_goals" ("createdByUserId", "name", "goalType", "frequencyType", "category")
            VALUES ($1, 'Test Habit', 'build_good', 'daily', 'health') RETURNING id
        `, [userId]);
        await conn().write.query(`
            INSERT INTO habits."user_habits" ("userId", "habitGoalId", "status", "startedAt")
            VALUES ($1, $2, 'active', $3::date)
        `, [userId, habitGoalId, start]);
        await conn().write.query(`
            INSERT INTO habits."habit_checkins" ("userId", "habitGoalId", "scheduledDate", "localDate", "status", "completedAt", "contributedToStreak")
            SELECT $1, $2, day::date, day::date, 'completed', day, true
            FROM generate_series($3::date, $4::date, interval '1 day') AS day
        `, [userId, habitGoalId, start, last]);
        await conn().write.query(`
            INSERT INTO habits."streaks" ("userId", "habitGoalId", "isActive", "currentStreak", "currentStreakStartDate",
                "longestStreak", "longestStreakStartDate", "longestStreakEndDate",
                "gracePeriodDays", "graceDaysUsed", "lastCompletedDate")
            VALUES ($1, $2, true, 12, $3, 12, $3, $4, $5, 0, $4)
        `, [userId, habitGoalId, start, last, freezes]);
        await evaluateDailyStreak(userId, last);
        return { userId, habitGoalId };
    };

    type Subject = Awaited<ReturnType<typeof setup>>;

    const runDailyPass = (s: Subject) => evaluateDailyStreak(s.userId, addDays(today, -1));
    const checkIn = (s: Subject) => invoke(createCheckin, s.userId, {
        body: {
            habitGoalId: s.habitGoalId, scheduledDate: today, timeZone: TIME_ZONE, status: 'completed',
        },
    });
    const read = async (s: Subject) => {
        const streak = await Store.streaks.getByUserAndHabit(s.userId, s.habitGoalId);
        const daily = await Store.userDailyStreaks.getOrCreate(s.userId);
        return { habit: streak.currentStreak, daily: daily.currentStreak, freezesUsed: streak.graceDaysUsed };
    };
    const readLive = async (s: Subject) => {
        const streak = await Store.streaks.getByUserAndHabit(s.userId, s.habitGoalId);
        return (await loadLiveStreaks([streak], () => today)).get(streak)?.liveStreak;
    };

    it('keeps both streaks when the daily pass runs before the check-in', async () => {
        if (skipTests) return;
        const s = await setup(1);

        await runDailyPass(s);
        expect(await read(s)).to.deep.equal({ habit: 12, daily: 12, freezesUsed: 1 });
        expect(await readLive(s)).to.equal(12);

        const { statusCode, body } = await checkIn(s);
        expect(statusCode).to.equal(201);
        expect(body.graceDaysConsumed).to.equal(1);
        expect(await read(s)).to.deep.equal({ habit: 13, daily: 13, freezesUsed: 1 });
    });

    it('keeps both streaks when the check-in comes first', async () => {
        if (skipTests) return;
        const s = await setup(1);

        expect(await readLive(s)).to.equal(12);
        expect((await checkIn(s)).statusCode).to.equal(201);
        expect(await read(s)).to.deep.equal({ habit: 13, daily: 13, freezesUsed: 1 });
    });

    it('leaves the second freeze alone', async () => {
        if (skipTests) return;
        const s = await setup(2);

        await runDailyPass(s);
        await checkIn(s);
        expect(await read(s)).to.deep.equal({ habit: 13, daily: 13, freezesUsed: 1 });
    });

    it('still ends both streaks when two days are missed with one freeze', async () => {
        if (skipTests) return;
        const s = await setup(1, 3);

        await runDailyPass(s);
        expect(await readLive(s)).to.equal(0);
        await checkIn(s);
        expect(await read(s)).to.include({ habit: 1, daily: 1 });
    });

    it('uses the freeze count as it is after the daily pass, also when that ran during the check-in', async () => {
        if (skipTests) return;
        const s = await setup(1, 3);
        const getOrCreate = Store.streaks.getOrCreate.bind(Store.streaks);
        sinon.stub(Store.streaks, 'getOrCreate').callsFake(async (...args: any[]) => {
            const streak = await (getOrCreate as any)(...args);
            await runDailyPass(s);
            return streak;
        });

        await checkIn(s);
        expect((await read(s)).habit).to.equal(1);
    });

    it('still costs one freeze after an undo and a new check-in', async () => {
        if (skipTests) return;
        const s = await setup(1);

        const first = await checkIn(s);
        expect((await invoke(deleteCheckin, s.userId, { params: { id: first.body.id } })).statusCode).to.equal(200);
        expect(await read(s)).to.deep.equal({ habit: 12, daily: 12, freezesUsed: 1 });

        await checkIn(s);
        expect(await read(s)).to.deep.equal({ habit: 13, daily: 13, freezesUsed: 1 });
    });

    describe('when two runs settle the same person at once (#3853)', () => {
        /** Hold each run after it has read the check-ins, until `count` of them have. */
        const holdUntilRead = (count: number) => {
            const getDates = Store.habitCheckins.getCompletedLocalDates.bind(Store.habitCheckins);
            let waiting: (() => void)[] = [];
            let arrived = 0;
            sinon.stub(Store.habitCheckins, 'getCompletedLocalDates').callsFake(async (...args) => {
                const dates = await getDates(...args);
                arrived += 1;
                if (arrived < count) {
                    await new Promise<void>((resolve) => { waiting.push(resolve); });
                } else {
                    waiting.forEach((resolve) => resolve());
                    waiting = [];
                }
                return dates;
            });
        };
        const readYesterday = async (s: Subject) => {
            const yesterday = addDays(today, -1);
            return (await Store.dailyStreakDays.getRange(s.userId, yesterday, yesterday)).map((day) => day.status);
        };

        it('spends one freeze on the missed day', async () => {
            if (skipTests) return;
            const s = await setup(3);
            holdUntilRead(3);

            const results = await Promise.all([runDailyPass(s), runDailyPass(s), runDailyPass(s)]);

            expect(await read(s)).to.deep.equal({ habit: 12, daily: 12, freezesUsed: 1 });
            expect(await readYesterday(s)).to.deep.equal(['frozen']);
            expect(results.filter((result) => result.events).length, 'runs that award for the day').to.equal(1);
        });

        it('keeps the frozen day when the other run counted the freezes after it was spent', async () => {
            if (skipTests) return;
            const s = await setup(1);
            // The second run reads the state, then the first settles, then the second counts freezes.
            const getByUserId = Store.streaks.getByUserId.bind(Store.streaks);
            const stub = sinon.stub(Store.streaks, 'getByUserId');
            stub.callsFake(getByUserId);
            stub.onFirstCall().callsFake(async (userId) => {
                await runDailyPass(s);
                return getByUserId(userId);
            });

            await runDailyPass(s);

            expect(await readYesterday(s)).to.deep.equal(['frozen']);
            expect(await read(s)).to.deep.equal({ habit: 12, daily: 12, freezesUsed: 1 });
        });

        it('keeps both streaks when the daily pass overlaps the check-in', async () => {
            if (skipTests) return;
            const s = await setup(1);
            holdUntilRead(2);

            const [, { statusCode }] = await Promise.all([runDailyPass(s), checkIn(s)]);

            expect(statusCode).to.equal(201);
            expect(await read(s)).to.deep.equal({ habit: 13, daily: 13, freezesUsed: 1 });
        });

        it('does not freeze yesterday again when it was filled in while the daily pass was working', async () => {
            if (skipTests) return;
            const s = await setup(1);
            await runDailyPass(s);
            await rewindDailyStreak(s.userId, addDays(today, -1));
            expect((await read(s)).freezesUsed, 'the freeze is given back').to.equal(0);

            // This run has read yesterday as empty. The day is then settled and re-opened, which puts
            // lastEvaluatedDate back to where this run read it, and is filled in.
            const getByUserId = Store.streaks.getByUserId.bind(Store.streaks);
            const stub = sinon.stub(Store.streaks, 'getByUserId');
            stub.callsFake(getByUserId);
            stub.onFirstCall().callsFake(async (userId) => {
                const yesterday = addDays(today, -1);
                await runDailyPass(s);
                await conn().write.query(`
                    INSERT INTO habits."habit_checkins" ("userId", "habitGoalId", "scheduledDate", "localDate", "status", "completedAt", "contributedToStreak")
                    VALUES ($1, $2, $3::date, $3::date, 'completed', now(), true)
                `, [s.userId, s.habitGoalId, yesterday]);
                await rewindDailyStreak(s.userId, yesterday);
                return getByUserId(userId);
            });
            await runDailyPass(s);

            expect(await readYesterday(s)).to.deep.equal(['upheld']);
            expect(await read(s)).to.include({ daily: 13, freezesUsed: 0 });
        });

        it('gives the freeze back when the daily pass closed today just before the check-in was credited', async () => {
            if (skipTests) return;
            const s = await setup(1, 1);
            // The pass can judge today when it reads the user's day in a zone ahead of their real one.
            const count = Store.habitCheckins.countCompletedOnLocalDate.bind(Store.habitCheckins);
            await conn().write.query(`
                INSERT INTO habits."habit_checkins" ("userId", "habitGoalId", "scheduledDate", "localDate", "status", "completedAt", "contributedToStreak")
                VALUES ($1, $2, $3::date, $3::date, 'completed', now(), true)
            `, [s.userId, s.habitGoalId, today]);
            const dates = sinon.stub(Store.habitCheckins, 'getCompletedLocalDates').resolves(new Set<string>());
            const stub = sinon.stub(Store.habitCheckins, 'countCompletedOnLocalDate');
            stub.callsFake(count);
            stub.onFirstCall().callsFake(async (...args) => {
                await evaluateDailyStreak(s.userId, today);
                dates.restore();
                return count(...args);
            });

            const state = await applyLiveToday(s.userId, today);

            expect(state).to.include({ currentStreak: 13, lastUpheldDate: today, lastEvaluatedDate: addDays(today, -1) });
            expect(await read(s)).to.include({ daily: 13, freezesUsed: 0 });
        });

        it('settles when the server does not run in UTC', async () => {
            if (skipTests) return;
            const s = await setup(1);
            const zone = process.env.TZ;
            process.env.TZ = 'America/Chicago';
            try {
                await runDailyPass(s);
            } finally {
                process.env.TZ = zone;
            }
            expect(await read(s)).to.deep.equal({ habit: 12, daily: 12, freezesUsed: 1 });
        });

        it('settles many people at once without running out of connections', async () => {
            if (skipTests) return;
            const people = await Promise.all(Array.from({ length: 25 }, () => setup(1)));

            await Promise.all(people.flatMap((s) => [runDailyPass(s), runDailyPass(s)]));

            const after = await Promise.all(people.map(read));
            after.forEach((person) => expect(person).to.deep.equal({ habit: 12, daily: 12, freezesUsed: 1 }));
        });
    });
});
