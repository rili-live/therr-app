/**
 * Integration Tests for Users Service — a habit keeps the freeze its own streak needs (#3859), and a
 * freeze that saved it isn't given back when another habit is filled in (#3881)
 *
 * Prerequisites: see oneFreezePerMissedDay.integration.test.ts
 */
import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import { createCheckin, deleteCheckin } from '../../src/handlers/habitCheckins';
import { evaluateDailyStreak } from '../../src/handlers/helpers/dailyStreak';
import { loadFreezeLending } from '../../src/handlers/helpers/liveStreakRead';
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

interface IHabitSetup {
    freezes: number;
    /** Days ago it was last checked in. */
    lastDaysAgo: number;
    status?: string;
    days?: number[];
    /** When a Plus member's last weekly freeze came. Absent: one is due. */
    refilledDaysAgo?: number;
}

describe('Integration Tests - A habit keeps the freeze its own streak needs', () => {
    let skipTests = false;
    let seq = 0;
    let userIds: string[] = [];
    let today: string;
    const daysAgo = (count: number) => addDays(today, -count);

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

    /** Habits done every day for 12 days up to their last one, and a daily streak settled up to `settledDaysAgo`. */
    const setup = async (habits: IHabitSetup[], settledDaysAgo: number, isPlus = false) => {
        seq += 1;
        const name = `keeps-freeze-${Date.now()}-${seq}`;
        const accessLevels = ['user.default', ...(isPlus ? [AccessLevels.HABITS_PREMIUM] : [])];
        const { rows: [{ id: userId }] } = await conn().write.query(`
            INSERT INTO main."users" ("userName", "firstName", "lastName", "email", "password", "accessLevels", "settingsTimezone")
            VALUES ($1::text, 'Keeps', 'Freeze', $1::text || '@example-test.com', 'x', $3::jsonb, $2) RETURNING id
        `, [name, TIME_ZONE, JSON.stringify(accessLevels)]);
        userIds.push(userId);
        const goalIds: string[] = [];
        for (let i = 0; i < habits.length; i += 1) {
            const habit = habits[i];
            const last = daysAgo(habit.lastDaysAgo);
            const start = addDays(last, -11);
            /* eslint-disable no-await-in-loop */
            const { rows: [{ id: habitGoalId }] } = await conn().write.query(`
                INSERT INTO habits."habit_goals" ("createdByUserId", "name", "goalType", "frequencyType", "category")
                VALUES ($1, 'Test Habit', 'build_good', 'daily', 'health') RETURNING id
            `, [userId]);
            goalIds.push(habitGoalId);
            await conn().write.query(`
                INSERT INTO habits."user_habits" ("userId", "habitGoalId", "status", "startedAt")
                VALUES ($1, $2, $4, $3::date)
            `, [userId, habitGoalId, start, habit.status || 'active']);
            await conn().write.query(`
                INSERT INTO habits."habit_checkins" ("userId", "habitGoalId", "scheduledDate", "localDate", "status", "completedAt", "contributedToStreak")
                SELECT $1, $2, day::date, day::date, 'completed', day, true
                FROM generate_series($3::date, $4::date, interval '1 day') AS day
            `, [userId, habitGoalId, start, last]);
            await conn().write.query(`
                INSERT INTO habits."streaks" ("userId", "habitGoalId", "isActive", "currentStreak", "currentStreakStartDate",
                    "longestStreak", "longestStreakStartDate", "longestStreakEndDate",
                    "gracePeriodDays", "graceDaysUsed", "lastCompletedDate", "shieldRefilledAt")
                VALUES ($1, $2, true, 12, $3, 12, $3, $4, $5, 0, $4, $6)
            `, [userId, habitGoalId, start, last, habit.freezes,
                habit.refilledDaysAgo === undefined ? null : daysAgo(habit.refilledDaysAgo)]);
            /* eslint-enable no-await-in-loop */
        }
        await evaluateDailyStreak(userId, daysAgo(settledDaysAgo));
        return { userId, goalIds };
    };

    type Subject = Awaited<ReturnType<typeof setup>>;

    const runDailyPass = (s: Subject) => evaluateDailyStreak(s.userId, daysAgo(1));
    const checkIn = async (s: Subject, habit: number, date = today) => {
        const { statusCode, body } = await invoke(createCheckin, s.userId, {
            body: {
                habitGoalId: s.goalIds[habit], scheduledDate: date, timeZone: TIME_ZONE, status: 'completed',
            },
        });
        expect(statusCode).to.equal(201);
        return body;
    };
    const undo = async (s: Subject, id: string) => {
        expect((await invoke(deleteCheckin, s.userId, { params: { id } })).statusCode).to.equal(200);
    };
    const read = async (s: Subject, habit: number) => {
        const streak = await Store.streaks.getByUserAndHabit(s.userId, s.goalIds[habit]);
        return { streak: streak.currentStreak, freezesUsed: streak.graceDaysUsed };
    };
    const readDaily = async (s: Subject) => (await Store.userDailyStreaks.getOrCreate(s.userId)).currentStreak;

    describe('when lending it would end the habit\'s streak (#3859)', () => {
        // Habit 0 missed the day before yesterday and isn't asked for yesterday. Habit 1 missed only yesterday.
        const oneMissed = async (overrides: Partial<IHabitSetup> = {}, isPlus = false) => {
            const s = await setup([{ freezes: 1, lastDaysAgo: 3, ...overrides }, { freezes: 0, lastDaysAgo: 2 }], 2, isPlus);
            const requiredDays = [0, 1, 2, 3, 4, 5, 6].filter((day) => day !== new Date(`${daysAgo(1)}T00:00:00Z`).getUTCDay());
            await conn().write.query(
                'UPDATE habits."habit_goals" SET "frequencyType" = \'weekly\', "frequencyCount" = 6, "targetDaysOfWeek" = $2 WHERE id = $1',
                [s.goalIds[0], requiredDays],
            );
            return s;
        };

        it('ends the daily streak instead, and the habit goes on', async () => {
            if (skipTests) return;
            const s = await oneMissed();

            await runDailyPass(s);
            expect(await readDaily(s)).to.equal(0);
            expect(await read(s, 0)).to.deep.equal({ streak: 12, freezesUsed: 0 });

            await checkIn(s, 0);
            expect(await read(s, 0)).to.deep.equal({ streak: 13, freezesUsed: 1 });
        });

        it('comes out the same when the check-in runs first', async () => {
            if (skipTests) return;
            const s = await oneMissed();

            await checkIn(s, 0);
            expect(await read(s, 0)).to.deep.equal({ streak: 13, freezesUsed: 1 });
            expect(await readDaily(s)).to.equal(1);
        });

        // An offline check-in from yesterday that arrives after the daily pass has closed yesterday
        [true, false].forEach((isPassFirst) => {
            it(`keeps the streak on a late check-in for yesterday, daily pass ${isPassFirst ? 'first' : 'last'}`, async () => {
                if (skipTests) return;
                const s = await setup([{ freezes: 1, lastDaysAgo: 3 }, { freezes: 0, lastDaysAgo: 2 }], 2);

                if (isPassFirst) await runDailyPass(s);
                await checkIn(s, 0, daysAgo(1));
                await runDailyPass(s);

                expect(await read(s, 0)).to.deep.equal({ streak: 13, freezesUsed: 1 });
                expect(await readDaily(s)).to.equal(14);
            });
        });

        it('gives the lent freeze back on that late check-in when a Plus member\'s weekly freeze is due too', async () => {
            if (skipTests) return;
            const s = await setup([{ freezes: 1, lastDaysAgo: 3 }, { freezes: 0, lastDaysAgo: 2 }], 2, true);
            await runDailyPass(s);
            expect(await read(s, 0), 'lent to the daily streak').to.deep.equal({ streak: 12, freezesUsed: 1 });

            await checkIn(s, 0, daysAgo(1));

            const { currentStreak, gracePeriodDays, graceDaysUsed } = await Store.streaks.getByUserAndHabit(s.userId, s.goalIds[0]);
            expect({ currentStreak, freezesLeft: gracePeriodDays - graceDaysUsed }).to.deep.equal({ currentStreak: 13, freezesLeft: 1 });
        });

        it('goes by the person\'s own midnight for the weekly freeze', async () => {
            if (skipTests) return;
            const s = await oneMissed({}, true);
            await conn().write.query('UPDATE main."users" SET "settingsTimezone" = \'Pacific/Auckland\' WHERE id = $1', [s.userId]);
            const streak = await Store.streaks.getByUserAndHabit(s.userId, s.goalIds[0]);
            const habits = await Store.userHabits.getActiveCadencesByUser(s.userId);
            const canLend = async (dueAt: number) => {
                const shieldRefilledAt = new Date(dueAt - 7 * 24 * 60 * 60 * 1000);
                return [...(await loadFreezeLending([{ ...streak, shieldRefilledAt }], habits, daysAgo(1))).values()][0](daysAgo(1), []);
            };
            const utcMidnight = Date.parse(today);

            expect(await canLend(utcMidnight - 60 * 60 * 1000), 'hours into the day there').to.equal(false);
            expect(await canLend(utcMidnight - 14 * 60 * 60 * 1000)).to.equal(true);
        });

        it('lends a freeze the habit can spare', async () => {
            if (skipTests) return;
            const s = await oneMissed({ freezes: 2 });

            await runDailyPass(s);
            expect(await readDaily(s)).to.equal(13);
            await checkIn(s, 0);
            expect(await read(s, 0)).to.deep.equal({ streak: 13, freezesUsed: 2 });
        });

        it('counts a Plus member\'s weekly freeze that is due', async () => {
            if (skipTests) return;
            const due = await oneMissed({}, true);
            await runDailyPass(due);
            expect(await readDaily(due)).to.equal(13);
            await checkIn(due, 0);
            expect((await read(due, 0)).streak, 'the weekly freeze pays for its own miss').to.equal(13);

            const notDue = await oneMissed({ refilledDaysAgo: 3 }, true);
            await runDailyPass(notDue);
            expect(await readDaily(notDue)).to.equal(0);
        });

        it('judges a weekly target by its week, not by the day', async () => {
            if (skipTests) return;
            // A closed week two check-ins short of a target nobody could miss by accident
            const toQuota = (s: Subject, count: number) => conn().write.query(
                'UPDATE habits."habit_goals" SET "frequencyType" = \'weekly\', "frequencyCount" = $2 WHERE id = $1',
                [s.goalIds[0], count],
            );
            const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
            const short = await setup([{ freezes: 1, lastDaysAgo: weekday + 3 }, { freezes: 0, lastDaysAgo: 2 }], 2);
            await toQuota(short, 6);
            const met = await setup([{ freezes: 1, lastDaysAgo: weekday + 3 }, { freezes: 0, lastDaysAgo: 2 }], 2);
            await toQuota(met, 5);
            const canLend = async (s: Subject) => {
                const lending = await loadFreezeLending(
                    [await Store.streaks.getByUserAndHabit(s.userId, s.goalIds[0])],
                    await Store.userHabits.getActiveCadencesByUser(s.userId),
                    today,
                );
                return [...lending.values()][0](today, []);
            };

            expect(await canLend(short), 'last week closed short and needs the freeze').to.equal(false);
            expect(await canLend(met)).to.equal(true);
        });

        it('borrows from an archived habit, which protects nothing', async () => {
            if (skipTests) return;
            const s = await oneMissed({ status: 'archived' });

            await runDailyPass(s);
            expect(await readDaily(s)).to.equal(13);
        });

        it('borrows from a habit whose streak is lost either way', async () => {
            if (skipTests) return;
            const s = await setup([{ freezes: 1, lastDaysAgo: 4 }, { freezes: 0, lastDaysAgo: 2 }], 2);

            await runDailyPass(s);
            expect(await readDaily(s)).to.equal(13 + 1);
        });
    });

    describe('when another habit is filled in for the missed day (#3881)', () => {
        const bothMissedYesterday = () => setup([{ freezes: 1, lastDaysAgo: 2 }, { freezes: 0, lastDaysAgo: 2 }], 2);

        it('keeps the freeze spent once the habit\'s own check-in relied on it', async () => {
            if (skipTests) return;
            const s = await bothMissedYesterday();
            await runDailyPass(s);
            await checkIn(s, 0);
            expect(await read(s, 0)).to.deep.equal({ streak: 13, freezesUsed: 1 });

            await checkIn(s, 1, daysAgo(1));
            expect(await read(s, 0)).to.deep.equal({ streak: 13, freezesUsed: 1 });
            expect(await readDaily(s)).to.equal(14);
        });

        it('still costs one freeze after that check-in is undone and made again', async () => {
            if (skipTests) return;
            const s = await bothMissedYesterday();
            await runDailyPass(s);
            const { id } = await checkIn(s, 0);
            await checkIn(s, 1, daysAgo(1));

            await undo(s, id);
            expect(await read(s, 0)).to.deep.equal({ streak: 12, freezesUsed: 0 });
            await checkIn(s, 0);
            expect(await read(s, 0)).to.deep.equal({ streak: 13, freezesUsed: 1 });
        });

        [1, 2].forEach((freezes) => {
            it(`costs nothing more when that fill-in is undone, with ${freezes} freeze(s)`, async () => {
                if (skipTests) return;
                const s = await setup([{ freezes, lastDaysAgo: 2 }, { freezes: 0, lastDaysAgo: 2 }], 2);
                await runDailyPass(s);
                const own = await checkIn(s, 0);
                const other = await checkIn(s, 1, daysAgo(1));

                await undo(s, other.id);
                expect(await read(s, 0)).to.deep.equal({ streak: 13, freezesUsed: 1 });
                expect(await readDaily(s)).to.equal(13);

                await undo(s, own.id);
                expect(await read(s, 0), 'the freeze belongs to the daily streak again').to.deep.equal({ streak: 12, freezesUsed: 1 });
                await checkIn(s, 0);
                expect(await read(s, 0)).to.deep.equal({ streak: 13, freezesUsed: 1 });
            });
        });

        it('waits for a settlement that is moving the cost to the check-in being undone', async () => {
            if (skipTests) return;
            const s = await bothMissedYesterday();
            await runDailyPass(s);
            const { id } = await checkIn(s, 0);
            const settlement = await conn().write.connect();
            try {
                await settlement.query('BEGIN');
                await settlement.query('SELECT 1 FROM habits."user_daily_streaks" WHERE "userId" = $1 FOR UPDATE', [s.userId]);
                const undone = undo(s, id);
                await new Promise((resolve) => { setTimeout(resolve, 150); });
                await settlement.query(`
                    UPDATE habits."streak_history" SET "metadata" = jsonb_set("metadata", '{undo,graceDaysUsedChange}', '1')
                    WHERE "checkinId" = $1 AND "eventType" = 'completed'
                `, [id]);
                await settlement.query('COMMIT');
                await undone;
            } finally {
                settlement.release();
            }

            expect((await read(s, 0)).freezesUsed).to.equal(0);
        });

        it('gives it back once the habit itself is filled in, whichever was filled in first', async () => {
            if (skipTests) return;
            const fillInBoth = async (first: number, second: number) => {
                const s = await bothMissedYesterday();
                await runDailyPass(s);
                await checkIn(s, 0);
                await checkIn(s, first, daysAgo(1));
                await checkIn(s, second, daysAgo(1));
                return (await read(s, 0)).freezesUsed;
            };

            expect(await fillInBoth(1, 0)).to.equal(0);
            expect(await fillInBoth(0, 1)).to.equal(0);
        });

        it('gives it back when the habit itself is filled in before today\'s check-in', async () => {
            if (skipTests) return;
            const s = await bothMissedYesterday();
            await runDailyPass(s);

            await checkIn(s, 0, daysAgo(1));
            expect(await read(s, 0)).to.deep.equal({ streak: 13, freezesUsed: 0 });
        });

        it('gives it back when the other habit is filled in first', async () => {
            if (skipTests) return;
            const s = await bothMissedYesterday();
            await runDailyPass(s);

            await checkIn(s, 1, daysAgo(1));
            expect(await read(s, 0)).to.deep.equal({ streak: 12, freezesUsed: 0 });
        });
    });
});
