import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import runDailyHabitsDigest from '../../src/handlers/habitsDigest';
import {
    getMorningPassLocalDates,
    isInMorningPassWindow,
    runHourlyMorningPass,
    runHourlyMorningTick,
} from '../../src/handlers/helpers/hourlyMorningPass';
import { REMINDER_JITTER_MINUTES } from '../../src/utilities/localReminderSchedule';

/**
 * #3155 — the hourly morning pass. The daily digest decides at 14:00 UTC, so a user east of
 * Chicago has had their morning before it runs: Asia/Kolkata got its "morning" nudge at about
 * 20:30 IST and no last-chance nudge at all; Europe/Berlin got 16:00 and 20:00. The pass decides
 * for each user in their own 04:00 hour instead, and stamps its dedupe keys with their local date.
 */

const USER = 'aaaaaaaa-0000-4000-8000-0000000000c1';
const GOAL = 'goal-morning';

interface IEnqueueCall {
    userId: string;
    type: string;
    dedupeKey: string;
    payload: Record<string, any>;
    scheduledFor?: Date;
}

/** A queue that honours UNIQUE (brandVariation, userId, dedupeKey), like the real one. */
const buildFakeQueue = () => {
    const inserted = new Set<string>();
    const calls: IEnqueueCall[] = [];
    const rows: IEnqueueCall[] = [];
    sinon.stub(Store.notificationQueue, 'enqueue').callsFake((brand: any, args: any) => {
        const call = {
            userId: args.userId,
            type: args.type,
            dedupeKey: args.dedupeKey,
            payload: args.payload || {},
            scheduledFor: args.scheduledFor,
        };
        calls.push(call);
        const key = `${brand}|${args.userId}|${args.dedupeKey}`;
        if (inserted.has(key)) return Promise.resolve(undefined);
        inserted.add(key);
        rows.push(call);
        return Promise.resolve({ id: `row-${inserted.size}` } as any);
    });
    return { calls, rows };
};

const habitRow = (overrides: Record<string, any> = {}) => ({
    userId: USER,
    habitGoalId: GOAL,
    goalName: 'Read',
    frequencyType: 'daily',
    frequencyCount: 1,
    targetDaysOfWeek: null,
    currentStreak: 9,
    streakIsActive: true,
    gracePeriodDays: 1,
    graceDaysUsed: 0,
    lastCompletedDate: null,
    completedToday: false,
    activePactId: null,
    ...overrides,
});

const stubStores = (timeZone: string | null, habits = [habitRow()]) => {
    sinon.stub(Store.userHabits, 'getActiveForReminders').resolves(habits as any);
    sinon.stub(Store.users, 'getHabitReminderPreferences')
        .resolves({ [USER]: { id: USER, settingsTimezone: timeZone } } as any);
    sinon.stub(Store.users, 'findUser').resolves([{ settingsLocale: 'en-us', firstName: 'Asha' }] as any);
    sinon.stub(Store.onboardingMessages, 'getRetentionProfiles').resolves([] as any);
    sinon.stub(Store.userHabits, 'getActiveCadencesForUsers').resolves([] as any);
    sinon.stub(Store.habitPauses, 'getUnpausablePairKeys').resolves(new Set<string>() as any);
};

/** Decimal local hour of an instant in a zone. */
const localHourOf = (timeZone: string, at?: Date): number => {
    if (!at) throw new Error('expected a scheduledFor');
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone, hour12: false, hour: '2-digit', minute: '2-digit',
    }).formatToParts(at);
    const lookup: Record<string, number> = {};
    parts.forEach((part) => { if (part.type !== 'literal') lookup[part.type] = Number(part.value); });
    return (lookup.hour === 24 ? 0 : lookup.hour) + lookup.minute / 60;
};

const expectWithinJitter = (actual: number, expected: number) => {
    expect(Math.abs(actual - expected)).to.be.at.most(REMINDER_JITTER_MINUTES / 60 + 1e-9);
};

describe('hourly morning pass (#3155)', () => {
    const originalFlag = process.env.HABIT_HOURLY_MORNING_PASS_ENABLED;

    beforeEach(() => {
        delete process.env.HABIT_PHASE_ENGINE_ENABLED;
        delete process.env.HABIT_LAST_CHANCE_REMINDERS_ENABLED;
    });

    afterEach(() => {
        sinon.restore();
        if (originalFlag === undefined) {
            delete process.env.HABIT_HOURLY_MORNING_PASS_ENABLED;
        } else {
            process.env.HABIT_HOURLY_MORNING_PASS_ENABLED = originalFlag;
        }
    });

    describe('the window', () => {
        it('finds a zone only during its own 04:00 hour', () => {
            expect(isInMorningPassWindow('Asia/Kolkata', new Date('2026-11-29T23:05:00Z'))).to.equal(true); // 04:35 IST
            expect(isInMorningPassWindow('Asia/Kolkata', new Date('2026-11-29T22:05:00Z'))).to.equal(false); // 03:35 IST
            expect(isInMorningPassWindow('Europe/Berlin', new Date('2026-11-30T03:05:00Z'))).to.equal(true); // 04:05 CET
            expect(isInMorningPassWindow(null, new Date('2026-11-30T03:05:00Z'))).to.equal(false);
            expect(isInMorningPassWindow('Not/AZone', new Date('2026-11-30T03:05:00Z'))).to.equal(false);
        });

        it('sees every zone exactly once a day, half-hour zones included', () => {
            ['Asia/Kolkata', 'Asia/Kathmandu', 'Europe/London', 'Europe/Berlin', 'America/Chicago',
                'Pacific/Auckland', 'Pacific/Honolulu', 'Australia/Adelaide'].forEach((zone) => {
                let hits = 0;
                for (let hour = 0; hour < 24; hour += 1) {
                    const tick = new Date(Date.UTC(2026, 10, 30, hour, 5));
                    if (isInMorningPassWindow(zone, tick)) hits += 1;
                }
                expect(hits, zone).to.equal(1);
            });
        });

        it('lists the local dates a 04:00 zone can be on, at most two', () => {
            // 16:05 UTC: 04:05 is UTC-12 (the same day) and UTC+12 (the next day).
            expect(getMorningPassLocalDates(new Date('2026-11-30T16:05:00Z'))).to.deep.equal(['2026-11-30', '2026-12-01']);
            expect(getMorningPassLocalDates(new Date('2026-11-30T03:05:00Z'))).to.deep.equal(['2026-11-30']);
        });
    });

    describe('delivery times', () => {
        it('Asia/Kolkata: morning at 08:00 IST and last-chance at 19:30 IST, keyed by the local date', async () => {
            const queue = buildFakeQueue();
            stubStores('Asia/Kolkata');

            // 04:35 IST on Monday 30 November, which is still the 29th in UTC.
            const counters = await runHourlyMorningPass({ now: new Date('2026-11-29T23:05:00Z') });

            const morning = queue.rows.find((row) => row.dedupeKey.startsWith('checkin-nudge:'));
            const evening = queue.rows.find((row) => row.dedupeKey.startsWith('last-chance:'));
            expect(morning?.dedupeKey).to.equal('checkin-nudge:2026-11-30');
            expect(evening?.dedupeKey).to.equal('last-chance:2026-11-30');
            expectWithinJitter(localHourOf('Asia/Kolkata', morning?.scheduledFor), 8);
            expectWithinJitter(localHourOf('Asia/Kolkata', evening?.scheduledFor), 19.5);
            expect(morning?.payload.checkinDate).to.equal('2026-11-30');
            expect(counters.morningQueued).to.equal(1);
            expect(counters.lastChanceQueued).to.equal(1);
        });

        it('Europe/Berlin: morning at 08:00 CET', async () => {
            const queue = buildFakeQueue();
            stubStores('Europe/Berlin');

            await runHourlyMorningPass({ now: new Date('2026-11-30T03:05:00Z') });

            const morning = queue.rows.find((row) => row.dedupeKey === 'checkin-nudge:2026-11-30');
            expectWithinJitter(localHourOf('Europe/Berlin', morning?.scheduledFor), 8);
        });

        it('America/Chicago: the same 08:00 morning the daily run gives, and no second row from it', async () => {
            process.env.HABIT_HOURLY_MORNING_PASS_ENABLED = 'true';
            const queue = buildFakeQueue();
            stubStores('America/Chicago');

            await runHourlyMorningPass({ now: new Date('2026-11-30T10:05:00Z') }); // 04:05 CST
            const morning = queue.rows.find((row) => row.dedupeKey === 'checkin-nudge:2026-11-30');
            expectWithinJitter(localHourOf('America/Chicago', morning?.scheduledFor), 8);
            expect(queue.rows).to.have.length(2);
        });

        it('leaves a user outside the window, or without a saved zone, to the daily run', async () => {
            const queue = buildFakeQueue();
            stubStores(null);

            const counters = await runHourlyMorningPass({ now: new Date('2026-11-30T10:05:00Z') });

            expect(queue.calls).to.have.length(0);
            expect(counters.usersInWindow).to.equal(0);
        });

        it('sends a plain reminder in the week a streak began too late to meet the target (#3736)', async () => {
            // Friday 4 December, 5x per week, first check-in on Thursday: four days for a target of five.
            const queue = buildFakeQueue();
            stubStores('Europe/Berlin', [habitRow({
                frequencyType: 'weekly',
                frequencyCount: 5,
                currentStreak: 1,
                lastCompletedDate: '2026-12-03',
                currentStreakStartDate: '2026-12-03',
                completionsEarlierThisWeek: 1,
            })]);

            await runHourlyMorningPass({ now: new Date('2026-12-04T03:05:00Z') });

            expect(queue.rows.map((row) => row.type)).to.deep.equal(['daily-habit-reminder']);
        });

        it('sends a plain reminder in the week the cadence changed (#3797)', async () => {
            // Friday 4 December. The streak is old; the habit became 5x per week on Wednesday.
            const queue = buildFakeQueue();
            stubStores('Europe/Berlin', [habitRow({
                frequencyType: 'weekly',
                frequencyCount: 5,
                cadenceEffectiveFrom: '2026-12-02',
                currentStreak: 12,
                lastCompletedDate: '2026-12-02',
                currentStreakStartDate: '2026-11-02',
                completionsEarlierThisWeek: 1,
            })]);

            await runHourlyMorningPass({ now: new Date('2026-12-04T03:05:00Z') });

            expect(queue.rows.map((row) => row.type)).to.deep.equal(['daily-habit-reminder']);
        });

        it('sends a plain reminder in a week with a paused day (#3799)', async () => {
            // Friday 4 December, 5x per week, back from a pause on Wednesday.
            const queue = buildFakeQueue();
            stubStores('Europe/Berlin', [habitRow({
                frequencyType: 'weekly',
                frequencyCount: 5,
                currentStreak: 12,
                lastCompletedDate: '2026-12-02',
                currentStreakStartDate: '2026-11-02',
                completionsEarlierThisWeek: 1,
                lastResumedOn: '2026-12-02',
            })]);

            await runHourlyMorningPass({ now: new Date('2026-12-04T03:05:00Z') });

            expect(queue.rows.map((row) => row.type)).to.deep.equal(['daily-habit-reminder']);
        });

        it('skips a habit already checked in today', async () => {
            const queue = buildFakeQueue();
            stubStores('Europe/Berlin', [habitRow({ completedToday: true })]);

            await runHourlyMorningPass({ now: new Date('2026-11-30T03:05:00Z') });

            expect(queue.calls).to.have.length(0);
        });
    });

    // #3324: the cap used to count every active habit in the app, so past 2,000 the newest users
    // were never read in any hour. The read now asks SQL for this hour's zones only.
    describe('the habit read', () => {
        it("asks the store for this hour's local window, so the cap counts one hour's cohort", async () => {
            buildFakeQueue();
            stubStores('Asia/Kolkata');
            const now = new Date('2026-11-29T23:05:00Z');

            const counters = await runHourlyMorningPass({ now });

            const read = Store.userHabits.getActiveForReminders as sinon.SinonStub;
            expect(read.called).to.equal(true);
            read.getCalls().forEach((call) => {
                expect(call.args[3], 'read every active habit in the app').to.deep.equal({ at: now, localHour: 4 });
            });
            expect(counters.morningQueued).to.equal(1);
        });
    });

    describe('dedupe', () => {
        it('queues no extra rows when the tick runs twice in one hour', async () => {
            const queue = buildFakeQueue();
            stubStores('Asia/Kolkata');

            await runHourlyMorningPass({ now: new Date('2026-11-29T23:05:00Z') });
            const counters = await runHourlyMorningPass({ now: new Date('2026-11-29T23:25:00Z') }); // 04:55 IST, same hour

            expect(queue.rows).to.have.length(2);
            expect(counters.morningQueued).to.equal(0);
            expect(counters.deduped).to.equal(2);
        });

        it('the 14:00 UTC daily run adds no second morning row for a user the pass reached', async () => {
            process.env.HABIT_HOURLY_MORNING_PASS_ENABLED = 'true';
            const clock = sinon.useFakeTimers({ now: new Date('2026-11-30T14:00:00Z').getTime(), toFake: ['Date'] });
            const queue = buildFakeQueue();
            stubStores('Asia/Kolkata');
            sinon.stub(Store.pacts, 'getExpiredPacts').resolves([] as any);
            sinon.stub(Store.pacts, 'expire').resolves({} as any);
            sinon.stub(Store.pacts, 'get').resolves([] as any);
            sinon.stub(Store.pactMembers, 'getByPactId').resolves([] as any);
            sinon.stub(Store.habitGoals, 'getById').resolves({ name: 'Read' } as any);
            sinon.stub(Store.habitCheckins, 'getByUserAndDate').resolves([] as any);
            sinon.stub(Store.streaks, 'getByUserAndHabit').resolves(null as any);

            try {
                await runHourlyMorningPass({ now: new Date('2026-11-29T23:05:00Z') });
                const before = queue.rows.filter((row) => row.dedupeKey.startsWith('checkin-nudge:')).length;

                await runDailyHabitsDigest(
                    { headers: { 'x-brand-variation': 'habits', 'x-localecode': 'en-us' } } as any,
                    { status: () => ({ send: (payload: any) => payload }) } as any,
                    (() => undefined) as any,
                );

                const after = queue.rows.filter((row) => row.dedupeKey.startsWith('checkin-nudge:')).length;
                expect(before).to.equal(1);
                expect(after, 'the daily run queued a second morning nudge').to.equal(1);
            } finally {
                clock.restore();
            }
        });
    });

    describe('a zone whose local date is ahead of UTC', () => {
        it('Pacific/Auckland: the daily run then the hourly pass leave one morning row for the local day', async () => {
            // 14:00 UTC on the 30th is 03:00 on 1 December in Auckland, so the daily run queues the
            // 1 December morning. Keyed by the UTC date (the flag-off key) it would not collide with
            // the hourly pass's 1 December key an hour later, and the user would get two.
            process.env.HABIT_HOURLY_MORNING_PASS_ENABLED = 'true';
            const clock = sinon.useFakeTimers({ now: new Date('2026-11-30T14:00:00Z').getTime(), toFake: ['Date'] });
            const queue = buildFakeQueue();
            stubStores('Pacific/Auckland');
            sinon.stub(Store.pacts, 'getExpiredPacts').resolves([] as any);
            sinon.stub(Store.pacts, 'expire').resolves({} as any);
            sinon.stub(Store.pacts, 'get').resolves([] as any);
            sinon.stub(Store.pactMembers, 'getByPactId').resolves([] as any);
            sinon.stub(Store.habitGoals, 'getById').resolves({ name: 'Read' } as any);
            sinon.stub(Store.habitCheckins, 'getByUserAndDate').resolves([] as any);
            sinon.stub(Store.streaks, 'getByUserAndHabit').resolves(null as any);

            try {
                await runDailyHabitsDigest(
                    { headers: { 'x-brand-variation': 'habits', 'x-localecode': 'en-us' } } as any,
                    { status: () => ({ send: (payload: any) => payload }) } as any,
                    (() => undefined) as any,
                );
                await runHourlyMorningPass({ now: new Date('2026-11-30T15:05:00Z') }); // 04:05 NZDT, 1 Dec

                const mornings = queue.rows.filter((row) => row.dedupeKey.startsWith('checkin-nudge:'));
                expect(mornings.map((row) => row.dedupeKey)).to.deep.equal(['checkin-nudge:2026-12-01']);
            } finally {
                clock.restore();
            }
        });
    });

    describe('the tick', () => {
        it('does nothing with the flag off', async () => {
            delete process.env.HABIT_HOURLY_MORNING_PASS_ENABLED;
            const connect = sinon.stub(Store.db.write, 'connect');

            const counters = await runHourlyMorningTick(new Date('2026-11-29T23:05:00Z'));

            expect(counters.ran).to.equal(false);
            expect(connect.called).to.equal(false);
        });

        it('skips the pass when another pod holds the advisory lock, and releases its client', async () => {
            process.env.HABIT_HOURLY_MORNING_PASS_ENABLED = 'true';
            const release = sinon.stub();
            const query = sinon.stub().resolves({ rows: [{ locked: false }] });
            sinon.stub(Store.db.write, 'connect').resolves({ query, release } as any);
            const read = sinon.stub(Store.userHabits, 'getActiveForReminders').resolves([] as any);

            const counters = await runHourlyMorningTick(new Date('2026-11-29T23:05:00Z'));

            expect(counters.ran).to.equal(false);
            expect(read.called).to.equal(false);
            expect(query.calledWithMatch(/pg_try_advisory_lock/)).to.equal(true);
            expect(query.calledWithMatch(/pg_advisory_unlock/)).to.equal(false);
            expect(release.calledOnce).to.equal(true);
        });

        it('runs the pass under the lock and unlocks afterwards', async () => {
            process.env.HABIT_HOURLY_MORNING_PASS_ENABLED = 'true';
            buildFakeQueue();
            stubStores('Asia/Kolkata');
            const release = sinon.stub();
            const query = sinon.stub().resolves({ rows: [{ locked: true }] });
            sinon.stub(Store.db.write, 'connect').resolves({ query, release } as any);

            const counters = await runHourlyMorningTick(new Date('2026-11-29T23:05:00Z'));

            expect(counters.ran).to.equal(true);
            expect(counters.morningQueued).to.equal(1);
            expect(query.calledWithMatch(/pg_advisory_unlock/)).to.equal(true);
            expect(release.calledOnce).to.equal(true);
        });

        // The tick runs from a timer that awaits nothing, and users-service exits on an unhandled
        // rejection — so a failed connect must resolve, not reject, or one DB blip at :05 would
        // take down every pod together.
        it('resolves with an error counted when the pool cannot hand out a client', async () => {
            process.env.HABIT_HOURLY_MORNING_PASS_ENABLED = 'true';
            sinon.stub(Store.db.write, 'connect').rejects(new Error('timeout exceeded when trying to connect'));
            const read = sinon.stub(Store.userHabits, 'getActiveForReminders').resolves([] as any);

            const counters = await runHourlyMorningTick(new Date('2026-11-29T23:05:00Z'));

            expect(counters.ran).to.equal(false);
            expect(counters.errors).to.equal(1);
            expect(read.called).to.equal(false);
        });

        it('destroys the client rather than pooling it when the unlock fails', async () => {
            process.env.HABIT_HOURLY_MORNING_PASS_ENABLED = 'true';
            buildFakeQueue();
            stubStores('Asia/Kolkata');
            const release = sinon.stub();
            const query = sinon.stub();
            query.withArgs(sinon.match(/pg_try_advisory_lock/)).resolves({ rows: [{ locked: true }] });
            query.withArgs(sinon.match(/pg_advisory_unlock/)).rejects(new Error('connection terminated'));
            sinon.stub(Store.db.write, 'connect').resolves({ query, release } as any);

            const counters = await runHourlyMorningTick(new Date('2026-11-29T23:05:00Z'));

            expect(counters.ran).to.equal(true);
            expect(release.calledOnce).to.equal(true);
            // An argument to release() makes pg discard the connection, and the session lock with it.
            expect(release.firstCall.args[0]).to.be.instanceOf(Error);
        });
    });

    describe('locale reads', () => {
        it('reads each user\'s locale once for both the morning and the last-chance row', async () => {
            buildFakeQueue();
            stubStores('Asia/Kolkata');

            const counters = await runHourlyMorningPass({ now: new Date('2026-11-29T23:05:00Z') });

            expect(counters.morningQueued).to.equal(1);
            expect(counters.lastChanceQueued).to.equal(1);
            const localeReads = (Store.users.findUser as sinon.SinonStub).getCalls()
                .filter((call) => Array.isArray(call.args[1]) && call.args[1].includes('settingsLocale'));
            expect(localeReads).to.have.length(1);
        });
    });
});
