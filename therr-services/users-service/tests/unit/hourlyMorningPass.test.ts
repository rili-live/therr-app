import { expect } from 'chai';
import { EventEmitter } from 'events';
import sinon from 'sinon';
import * as dailyStreakHelper from '../../src/handlers/helpers/dailyStreak';
import Store from '../../src/store';
import * as retentionEmailModule from '../../src/api/email/for-social/sendHabitRetentionEmail';
import { EmailNotSentError } from '../../src/api/email/sendEmail';
import runDailyHabitsDigest from '../../src/handlers/habitsDigest';
import {
    findUsersLeftToHourlyPass,
    getDayTwoEmailDates,
    getMorningPassLocalDates,
    isInMorningPassWindow,
    isPastMidnightAtDailyRun,
    isReachedByDailyRun,
    runHourlyMorningPass,
    runHourlyMorningTick,
} from '../../src/handlers/helpers/hourlyMorningPass';
import { getHostContext } from '../../src/constants/hostContext';
import { getLocalParts, getTimeZoneOffsetMinutes, REMINDER_JITTER_MINUTES } from '../../src/utilities/localReminderSchedule';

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
    sinon.stub(Store.users, 'getDeactivatedIds').resolves(new Set());
    sinon.stub(Store.userHabits, 'getActiveForReminders').resolves(habits as any);
    sinon.stub(Store.users, 'getHabitReminderPreferences')
        .resolves({ [USER]: { id: USER, settingsTimezone: timeZone } } as any);
    sinon.stub(Store.users, 'findUser').resolves([{ settingsLocale: 'en-us', firstName: 'Asha' }] as any);
    sinon.stub(Store.onboardingMessages, 'getRetentionProfiles').resolves([] as any);
    sinon.stub(Store.userHabits, 'getActiveCadencesForUsers').resolves([] as any);
    sinon.stub(Store.habitPauses, 'getUnpausablePairKeys').resolves(new Set<string>() as any);
    sinon.stub(Store.users, 'getListedTimeZones').callsFake((names) => Promise.resolve(new Set(names)));
    // Nothing left to settle before the reminders
    sinon.stub(Store.userDailyStreaks, 'getOrCreate').resolves({ lastEvaluatedDate: '2999-01-01' } as any);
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
                expect(call.args[3]?.at, 'read every active habit in the app').to.equal(now);
            });
            // 04:00 and its retry, then the two "Day 2" e-mail hours: 08:05 in Tokyo, 09:05 in Sakhalin (#3837).
            expect(read.getCalls().map((call) => call.args[3].localHour)).to.deep.equal([4, 5, 8, 9]);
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

    // #3833: at 14:00 UTC it is already night in Asia and Australia, so the daily run's push waits for
    // the next morning. It judged the day before, and the day in between was missing from what it said.
    describe('a daily-run nudge that would arrive the next day (#3833)', () => {
        // 01:00 on the 24th in Sydney; its 04:00 hour comes three hours later.
        const DIGEST_AT = new Date('2026-12-23T14:00:00Z');
        const HOURLY_AT = new Date('2026-12-23T17:05:00Z');
        let clock: sinon.SinonFakeTimers;

        // One freeze and a last check-in on the 22nd: the 23rd claims the freeze.
        const oneFreeze = (overrides: Record<string, any> = {}) => habitRow({
            lastCompletedDate: '2026-12-22', gracePeriodDays: 1, graceDaysUsed: 0, ...overrides,
        });

        const profile = (overrides: Record<string, any> = {}) => ({
            userId: USER,
            lastCheckinDate: '2026-12-22',
            firstCheckinDate: '2026-12-01',
            firstHabitStartedDate: '2026-12-01',
            lastCheckinWeekCompletions: [],
            ...overrides,
        });

        const stubDigestStores = () => {
            sinon.stub(Store.pacts, 'getExpiredPacts').resolves([] as any);
            sinon.stub(Store.pactMembers, 'getUnansweredInvitesForReminder').resolves([] as any);
            sinon.stub(Store.pacts, 'get').resolves([] as any);
            sinon.stub(Store.pacts, 'getActiveByUserAndHabitGoal').resolves([] as any);
            sinon.stub(Store.pacts, 'getCoveringByUserAndHabitGoal').resolves([] as any);
            sinon.stub(Store.habitPauses, 'getOverlapping').resolves([] as any);
            sinon.stub(Store.dailyStreakDays, 'getDatesFrozenByHabit').resolves(new Set<string>());
        };

        const runDigest = async () => {
            let body: any;
            await runDailyHabitsDigest(
                { headers: { 'x-brand-variation': 'habits', 'x-localecode': 'en-us' } } as any,
                { status: () => ({ send: (payload: any) => { body = payload; return payload; } }) } as any,
                (() => undefined) as any,
            );
            return body;
        };

        beforeEach(() => {
            process.env.HABIT_HOURLY_MORNING_PASS_ENABLED = 'true';
            clock = sinon.useFakeTimers({ now: DIGEST_AT.getTime(), toFake: ['Date'] });
        });

        afterEach(() => {
            clock.restore();
        });

        it('promises no freeze in Sydney that the day in between has claimed', async () => {
            const queue = buildFakeQueue();
            stubStores('Australia/Sydney', [oneFreeze()]);
            stubDigestStores();

            const counters = await runDigest();
            expect(queue.calls, 'the daily run took the key the hourly pass needs').to.have.length(0);
            expect(counters.nudgesLeftToHourlyPass).to.equal(1);

            await runHourlyMorningPass({ now: HOURLY_AT });
            expect(queue.rows.map((row) => row.dedupeKey)).to.deep.equal(['checkin-nudge:2026-12-24', 'last-chance:2026-12-24']);
            queue.rows.forEach((row) => expect(row.payload.freezesRemaining).to.equal(0));
        });

        // #3859: the pass runs hours before the daily run, which could still lend the promised freeze
        it('settles the daily streak first, and counts the freezes that are left', async () => {
            const queue = buildFakeQueue();
            stubStores('Australia/Sydney', [oneFreeze()]);
            stubDigestStores();
            const settle = sinon.stub(dailyStreakHelper, 'evaluateDailyStreak').resolves({ events: { freezeSaved: true } } as any);
            const reread = sinon.stub(Store.streaks, 'getByUserAndHabit')
                .resolves({ gracePeriodDays: 3, graceDaysUsed: 1 } as any);

            await runHourlyMorningPass({ now: HOURLY_AT });

            expect(settle.calledOnceWith(USER, '2026-12-23')).to.equal(true);
            expect(reread.calledWith(USER, GOAL)).to.equal(true);
            // Three, less the one lent, less the one the missed day has claimed
            expect(queue.rows[0].payload.freezesRemaining).to.equal(1);
        });

        it('still sends the reminder when settling fails', async () => {
            const queue = buildFakeQueue();
            stubStores('Australia/Sydney', [oneFreeze()]);
            stubDigestStores();
            sinon.stub(dailyStreakHelper, 'evaluateDailyStreak').rejects(new Error('db down'));

            await runHourlyMorningPass({ now: HOURLY_AT });

            expect(queue.rows.map((row) => row.dedupeKey)).to.include('checkin-nudge:2026-12-24');
        });

        it('changes nothing for a push that arrives on the day of the run', async () => {
            const queue = buildFakeQueue();
            stubStores('Europe/London', [oneFreeze()]);
            stubDigestStores();

            const counters = await runDigest();

            expect(counters.nudgesLeftToHourlyPass).to.equal(0);
            expect(queue.rows.map((row) => row.dedupeKey)).to.deep.equal(['checkin-nudge:2026-12-23', 'last-chance:2026-12-23']);
            expect(queue.rows[0].payload.freezesRemaining).to.equal(1);
        });

        it('queues the nudge as before with the hourly pass off', async () => {
            process.env.HABIT_HOURLY_MORNING_PASS_ENABLED = 'false';
            const queue = buildFakeQueue();
            stubStores('Australia/Sydney', [oneFreeze()]);
            stubDigestStores();

            await runDigest();

            expect(queue.rows[0].dedupeKey).to.equal('checkin-nudge:2026-12-23');
        });

        // Each of these would get no reminder at all if the daily run stepped aside.
        it('keeps a user whose zone the database does not list', async () => {
            const queue = buildFakeQueue();
            stubStores('Australia/Sydney', [oneFreeze()]);
            stubDigestStores();
            (Store.users.getListedTimeZones as sinon.SinonStub).resolves(new Set());

            await runDigest();

            expect(queue.rows[0].dedupeKey).to.equal('checkin-nudge:2026-12-24');
        });

        it('keeps everyone when the zones cannot be read', async () => {
            const queue = buildFakeQueue();
            stubStores('Australia/Sydney', [oneFreeze()]);
            stubDigestStores();
            (Store.users.getListedTimeZones as sinon.SinonStub).onFirstCall().rejects(new Error('read pool exhausted'));

            await runDigest();
            expect(queue.calls.filter((call) => call.dedupeKey === 'checkin-nudge:2026-12-24')).to.have.length(1);
        });

        it('leaves a user who has never checked in to the hourly pass, which sends the "Day 1" push once', async () => {
            const queue = buildFakeQueue();
            stubStores('Australia/Sydney', [oneFreeze({ currentStreak: 0, streakIsActive: false, lastCompletedDate: null })]);
            stubDigestStores();
            (Store.onboardingMessages.getRetentionProfiles as sinon.SinonStub).resolves([profile({
                lastCheckinDate: null, firstCheckinDate: null, firstHabitStartedDate: '2026-12-23',
            })]);
            sinon.stub(Store.userDeviceTokens, 'getTokensForUsers').resolves([{ userId: USER }] as any);
            sinon.stub(Store.onboardingMessages, 'claim').resolves(true as any);

            await runDigest();
            expect(queue.calls).to.have.length(0);
            const counters = await runHourlyMorningPass({ now: HOURLY_AT });

            expect(counters.firstCheckinQueued).to.equal(1);
            expect(queue.calls).to.have.length(1);
            expect(queue.calls[0].payload.messageVariant).to.equal('first-checkin');
        });

        it('keeps a pact habit the user does not track, which the hourly pass never reads', async () => {
            const queue = buildFakeQueue();
            stubStores('Australia/Sydney', []);
            stubDigestStores();
            (Store.pacts.get as sinon.SinonStub).resolves([{ id: 'pact-1', habitGoalId: GOAL, status: 'active' }]);
            sinon.stub(Store.pactMembers, 'getByPactId').resolves([{ userId: USER, status: 'active', joinedAt: '2026-12-01' }] as any);
            sinon.stub(Store.userHabits, 'getNotificationPreferencesForPairs').resolves([] as any);
            sinon.stub(Store.habitGoals, 'getById').resolves({ id: GOAL, name: 'Read', frequencyType: 'daily' } as any);
            sinon.stub(Store.habitCheckins, 'getByUserAndDate').resolves([] as any);
            sinon.stub(Store.streaks, 'getByUserAndHabit').resolves({
                userId: USER,
                habitGoalId: GOAL,
                currentStreak: 9,
                isActive: true,
                lastCompletedDate: '2026-12-22',
                gracePeriodDays: 1,
                graceDaysUsed: 0,
            } as any);

            await runDigest();

            const morning = queue.rows.find((row) => row.dedupeKey === 'checkin-nudge:2026-12-24');
            expect(morning?.payload.streakCount).to.equal(9);
            // Judged on the 23rd, so it can't say how many freezes are left on the 24th.
            expect(morning?.payload.freezesRemaining).to.equal(undefined);
        });

        it('gives a day-two user with a device the plain nudge: a "Day 2" push would arrive on day three', async () => {
            const queue = buildFakeQueue();
            stubStores('Australia/Sydney', [oneFreeze({ currentStreak: 1 })]);
            stubDigestStores();
            (Store.onboardingMessages.getRetentionProfiles as sinon.SinonStub).resolves([profile({ firstCheckinDate: '2026-12-22' })]);
            sinon.stub(Store.userDeviceTokens, 'getTokensForUsers').resolves([{ userId: USER }] as any);
            const claim = sinon.stub(Store.onboardingMessages, 'claim').resolves(true as any);

            await runDigest();
            await runHourlyMorningPass({ now: HOURLY_AT });

            expect(claim.called).to.equal(false);
            expect(queue.rows[0].dedupeKey).to.equal('checkin-nudge:2026-12-24');
            expect(queue.rows[0].payload.messageVariant).to.equal(undefined);
        });

        // #3835: first check-in on the 23rd, so the 24th is day two. The daily run of the 23rd has
        // nothing to say to them, and the one of the 24th runs at 02:00 on the 25th in Sydney.
        describe('the "Day 2" push (#3835)', () => {
            const PARTNER = 'aaaaaaaa-0000-4000-8000-0000000000c2';
            const NEXT_DIGEST_AT = new Date('2026-12-24T15:00:00Z');
            let claims: string[];

            const dayTwoHabit = (overrides: Record<string, any> = {}) => oneFreeze({
                currentStreak: 1, lastCompletedDate: '2026-12-23', currentStreakStartDate: '2026-12-23', ...overrides,
            });

            const stubDayTwo = (timeZone: string, devices: any[] = [{ userId: USER }], habits = [dayTwoHabit()]) => {
                stubStores(timeZone, habits);
                stubDigestStores();
                (Store.onboardingMessages.getRetentionProfiles as sinon.SinonStub).resolves([profile({
                    firstCheckinDate: '2026-12-23', lastCheckinDate: '2026-12-23', email: 'test@example.com',
                })]);
                sinon.stub(Store.userDeviceTokens, 'getTokensForUsers').resolves(devices as any);
                claims = [];
                sinon.stub(Store.onboardingMessages, 'claim').callsFake((userId, key) => {
                    const isNew = !claims.includes(key);
                    claims.push(key);
                    return Promise.resolve(isNew);
                });
            };

            const mornings = (queue: { rows: IEnqueueCall[] }) => queue.rows.filter((row) => row.dedupeKey.startsWith('checkin-nudge:'));

            it('goes out on the morning of day two in Sydney, naming the partner, and only once', async () => {
                const queue = buildFakeQueue();
                stubDayTwo('Australia/Sydney', undefined, [dayTwoHabit({ activePactId: 'pact-1' })]);
                sinon.stub(Store.pactMembers, 'getByPactId').resolves([
                    { userId: 'left', status: 'left' }, { userId: USER, status: 'active' }, { userId: PARTNER, status: 'active' },
                ] as any);
                (Store.users.findUser as sinon.SinonStub).withArgs({ id: PARTNER }).resolves([{ firstName: 'Mei' }]);

                const counters = await runHourlyMorningPass({ now: HOURLY_AT });
                await runHourlyMorningPass({ now: new Date(HOURLY_AT.getTime() + 60 * 60 * 1000) });
                clock.setSystemTime(NEXT_DIGEST_AT);
                await runDigest();

                expect(counters.dayTwoQueued).to.equal(1);
                expect(mornings(queue)).to.have.length(1);
                const [morning] = mornings(queue);
                expect(morning.type).to.equal('daily-habit-reminder');
                expect(morning.dedupeKey).to.equal('checkin-nudge:2026-12-24');
                expect(morning.payload).to.include({ messageVariant: 'day-two', checkinDate: '2026-12-24', partnerName: 'Mei' });
                expectWithinJitter(localHourOf('Australia/Sydney', morning.scheduledFor), 8);
            });

            it('is not taken by the plain nudge of a second habit the evening before', async () => {
                const queue = buildFakeQueue();
                stubDayTwo('Australia/Sydney', undefined, [
                    dayTwoHabit({ completedToday: true }),
                    dayTwoHabit({
                        habitGoalId: 'goal-second', currentStreak: 0, streakIsActive: false, lastCompletedDate: null,
                    }),
                ]);

                await runDigest();
                expect(queue.calls, 'the daily run took the key the "Day 2" push needs').to.have.length(0);
                await runHourlyMorningPass({ now: HOURLY_AT });

                expect(mornings(queue).map((row) => row.payload.messageVariant)).to.deep.equal(['day-two']);
            });

            ['Europe/London', 'Asia/Kolkata', 'America/Chicago'].forEach((timeZone) => {
                it(`stays with the daily run in ${timeZone}, which reaches them on day two`, async () => {
                    const queue = buildFakeQueue();
                    stubDayTwo(timeZone);

                    // Their own 04:00 hour on the 24th.
                    const at = Array.from({ length: 24 }, (_, hour) => new Date(Date.UTC(2026, 11, 23, 12 + hour, 5)))
                        .find((tick) => isInMorningPassWindow(timeZone, tick)) as Date;
                    const counters = await runHourlyMorningPass({ now: at });
                    expect(counters.leftToDailyRun).to.equal(1);
                    expect(queue.calls).to.have.length(0);

                    clock.setSystemTime(NEXT_DIGEST_AT);
                    await runDigest();
                    expect(mornings(queue).map((row) => row.payload)).to.have.length(1);
                    expect(mornings(queue)[0].payload).to.include({ messageVariant: 'day-two', checkinDate: '2026-12-24' });
                });
            });

            it('goes out in Manila when the first check-in came after the daily run of that evening', async () => {
                const queue = buildFakeQueue();
                stubDayTwo('Asia/Manila');
                const profiles = Store.onboardingMessages.getRetentionProfiles as sinon.SinonStub;
                const checkedIn = await profiles();
                profiles.resolves([profile({ lastCheckinDate: null, firstCheckinDate: null, firstHabitStartedDate: '2026-12-23' })]);

                clock.setSystemTime(new Date('2026-12-23T15:00:00Z')); // 23:00 in Manila, no check-in yet
                await runDigest();
                expect(queue.calls, 'a "Day 1" push would arrive on day two').to.have.length(0);

                profiles.resolves(checkedIn);
                await runHourlyMorningPass({ now: new Date('2026-12-23T20:05:00Z') }); // 04:05 on the 24th

                expect(mornings(queue).map((row) => row.payload.messageVariant)).to.deep.equal(['day-two']);
                expect(claims).to.deep.equal(['retention:day-two']);
            });

            it('goes out an hour later when the devices cannot be read at 04:00', async () => {
                const queue = buildFakeQueue();
                stubDayTwo('Australia/Sydney');
                (Store.userDeviceTokens.getTokensForUsers as sinon.SinonStub).onFirstCall().rejects(new Error('read pool exhausted'));

                await runHourlyMorningPass({ now: HOURLY_AT });
                expect(queue.calls).to.have.length(0);
                await runHourlyMorningPass({ now: new Date(HOURLY_AT.getTime() + 60 * 60 * 1000) });

                expect(mornings(queue).map((row) => row.payload.messageVariant)).to.deep.equal(['day-two']);
            });

            it('goes out an hour later when the check-in history cannot be read at 04:00', async () => {
                const queue = buildFakeQueue();
                stubDayTwo('Australia/Sydney');
                (Store.onboardingMessages.getRetentionProfiles as sinon.SinonStub).onFirstCall().rejects(new Error('read pool exhausted'));

                const counters = await runHourlyMorningPass({ now: HOURLY_AT });
                expect(counters.errors).to.equal(1);
                expect(queue.calls).to.have.length(0);
                await runHourlyMorningPass({ now: new Date(HOURLY_AT.getTime() + 60 * 60 * 1000) });

                expect(mornings(queue).map((row) => row.payload.messageVariant)).to.deep.equal(['day-two']);
            });

            it('counts as late when the run starts just before their quiet hours', () => {
                // 09:00 in Chicago is 21:00 in Dhaka.
                const reached = (settingsQuietHoursStart: string) => isReachedByDailyRun(
                    USER,
                    { settingsTimezone: 'Asia/Dhaka', settingsQuietHoursStart, settingsQuietHoursEnd: '08:00' },
                    '2026-12-24',
                );
                expect(reached('21:05')).to.equal(false);
                expect(reached('22:30')).to.equal(true);
            });

            it('sends the plain nudge and claims nothing when the devices cannot be read in either hour', async () => {
                const queue = buildFakeQueue();
                stubDayTwo('Australia/Sydney');
                (Store.userDeviceTokens.getTokensForUsers as sinon.SinonStub).rejects(new Error('read pool exhausted'));

                await runHourlyMorningPass({ now: HOURLY_AT });
                await runHourlyMorningPass({ now: new Date(HOURLY_AT.getTime() + 60 * 60 * 1000) });

                expect(mornings(queue)).to.have.length(1);
                expect(mornings(queue)[0].payload.messageVariant).to.equal(undefined);
                expect(claims).to.deep.equal([]);
            });

            it('never goes out from a daily run that would deliver it on day three', async () => {
                process.env.HABIT_HOURLY_MORNING_PASS_ENABLED = 'false';
                const queue = buildFakeQueue();
                stubDayTwo('Australia/Sydney');

                clock.setSystemTime(NEXT_DIGEST_AT);
                await runDigest();

                expect(mornings(queue)).to.have.length(1);
                expect(mornings(queue)[0].payload.checkinDate).to.equal('2026-12-25');
                expect(mornings(queue)[0].payload.messageVariant).to.equal(undefined);
                expect(claims).to.deep.equal([]);
            });
        });

        // #3837: the same person without a device. The daily run of the 24th e-mailed them at 02:00 on the 25th.
        describe('the "Day 2" e-mail (#3837)', () => {
            const PARTNER = 'aaaaaaaa-0000-4000-8000-0000000000c2';
            const NEXT_DIGEST_AT = new Date('2026-12-24T15:00:00Z');
            const EIGHT_AM_SYDNEY = new Date('2026-12-23T21:05:00Z');
            let claims: string[];
            let emails: { at: string; variant: string; config: any; params: any }[];
            let sendEmail: sinon.SinonStub;

            const dayTwoHabit = (overrides: Record<string, any> = {}) => oneFreeze({
                currentStreak: 1, lastCompletedDate: '2026-12-23', currentStreakStartDate: '2026-12-23', ...overrides,
            });

            const stubDayTwo = (timeZone: string | null, habits = [dayTwoHabit()]) => {
                stubStores(timeZone, habits);
                stubDigestStores();
                (Store.onboardingMessages.getRetentionProfiles as sinon.SinonStub).resolves([profile({
                    firstCheckinDate: '2026-12-23', lastCheckinDate: '2026-12-23', email: 'test@example.com',
                })]);
                sinon.stub(Store.userDeviceTokens, 'getTokensForUsers').resolves([] as any);
                claims = [];
                sinon.stub(Store.onboardingMessages, 'claim').callsFake((userId, key) => {
                    const isNew = !claims.includes(key);
                    claims.push(key);
                    return Promise.resolve(isNew);
                });
                emails = [];
                sendEmail = sinon.stub(retentionEmailModule, 'default').callsFake((variant: any, config: any, params: any) => {
                    emails.push({
                        at: new Date().toISOString(), variant, config, params,
                    });
                    return Promise.resolve({} as any);
                });
            };

            /** Every hourly tick and daily run from the first check-in's evening to the end of day three. */
            const runTwoDays = async () => {
                for (let at = Date.parse('2026-12-23T14:05:00Z'); at < Date.parse('2026-12-25T14:00:00Z'); at += 60 * 60 * 1000) {
                    clock.setSystemTime(at);
                    await runHourlyMorningPass({ now: new Date(at) }); // eslint-disable-line no-await-in-loop
                    if (new Date(at).getUTCHours() === 15) {
                        await runDigest(); // eslint-disable-line no-await-in-loop
                    }
                }
            };

            ['Australia/Sydney', 'Australia/Adelaide', 'Pacific/Auckland', 'Asia/Tokyo', 'Asia/Seoul'].forEach((timeZone) => {
                it(`goes out once, after 08:00 on day two, in ${timeZone}`, async () => {
                    buildFakeQueue();
                    stubDayTwo(timeZone);

                    await runTwoDays();

                    expect(emails.map(({ variant }) => variant)).to.deep.equal(['day-two']);
                    const sentAt = new Date(emails[0].at);
                    expect(isInMorningPassWindow(timeZone, sentAt, 8), emails[0].at).to.equal(true);
                    expect(sentAt.toLocaleDateString('en-CA', { timeZone })).to.equal('2026-12-24');
                });
            });

            ['Asia/Manila', 'Asia/Kolkata', 'Europe/London', 'America/Chicago', 'Pacific/Honolulu', null].forEach((timeZone) => {
                it(`stays with the daily run of day two in ${timeZone || 'no saved zone'}`, async () => {
                    buildFakeQueue();
                    stubDayTwo(timeZone);

                    await runTwoDays();

                    expect(emails.map(({ at }) => at)).to.deep.equal(['2026-12-24T15:05:00.000Z']);
                });
            });

            it('names the partner, links to Friends with Habits, and queues no push', async () => {
                const queue = buildFakeQueue();
                stubDayTwo('Australia/Sydney', [dayTwoHabit({ activePactId: 'pact-1' })]);
                sinon.stub(Store.pactMembers, 'getByPactId').resolves([{ userId: USER, status: 'active' }, { userId: PARTNER, status: 'active' }] as any);
                (Store.users.findUser as sinon.SinonStub).withArgs({ id: PARTNER }).resolves([{ firstName: 'Mei' }]);

                const counters = await runHourlyMorningPass({ now: EIGHT_AM_SYDNEY });

                expect(counters.dayTwoEmailed).to.equal(1);
                expect(counters.usersInWindow, 'the other counters describe the 04:00 hour').to.equal(0);
                expect(emails[0].params).to.include({ habitName: 'Read', partnerName: 'Mei' });
                expect(getHostContext(emails[0].config.agencyDomainName, emails[0].config.brandVariation).host).to.equal('habits.therr.com');
                expect(queue.calls).to.have.length(0);
            });

            it('does not name a partner who deactivated their account (#3845)', async () => {
                buildFakeQueue();
                stubDayTwo('Australia/Sydney', [dayTwoHabit({ activePactId: 'pact-1' })]);
                sinon.stub(Store.pactMembers, 'getByPactId').resolves([{ userId: USER, status: 'active' }, { userId: PARTNER, status: 'active' }] as any);
                (Store.users.findUser as sinon.SinonStub).withArgs({ id: PARTNER }).resolves([{ firstName: 'Mei' }]);
                (Store.users.getDeactivatedIds as sinon.SinonStub).resolves(new Set([PARTNER]));

                await runHourlyMorningPass({ now: EIGHT_AM_SYDNEY });

                expect(emails).to.have.length(1);
                expect(emails[0].params.partnerName).to.equal(undefined);
            });

            it('is not touched at 04:00, which queues and claims nothing for them', async () => {
                const queue = buildFakeQueue();
                stubDayTwo('Australia/Sydney');

                const counters = await runHourlyMorningPass({ now: HOURLY_AT });

                expect(counters.leftToDailyRun).to.equal(1);
                expect(queue.calls).to.have.length(0);
                expect(claims).to.deep.equal([]);
                expect(emails).to.have.length(0);
            });

            it('goes out at 09:00 when the devices cannot be read at 08:00', async () => {
                buildFakeQueue();
                stubDayTwo('Asia/Tokyo');
                (Store.userDeviceTokens.getTokensForUsers as sinon.SinonStub).onFirstCall().rejects(new Error('read pool exhausted'));

                const failed = await runHourlyMorningPass({ now: new Date('2026-12-23T23:05:00Z') });
                expect(failed.errors).to.equal(1);
                expect(emails).to.have.length(0);
                await runHourlyMorningPass({ now: new Date('2026-12-24T00:05:00Z') });

                expect(emails).to.have.length(1);
            });

            it('is not sent to someone with a device, who has checked in already, or who turned reminders off', async () => {
                buildFakeQueue();
                stubDayTwo('Australia/Sydney');
                const devices = Store.userDeviceTokens.getTokensForUsers as sinon.SinonStub;
                devices.resolves([{ userId: USER }]);
                await runHourlyMorningPass({ now: EIGHT_AM_SYDNEY });

                devices.resolves([]);
                const habits = Store.userHabits.getActiveForReminders as sinon.SinonStub;
                habits.resolves([dayTwoHabit({ completedToday: true })]);
                await runHourlyMorningPass({ now: EIGHT_AM_SYDNEY });

                habits.resolves([dayTwoHabit()]);
                (Store.users.getHabitReminderPreferences as sinon.SinonStub)
                    .resolves({ [USER]: { id: USER, settingsTimezone: 'Australia/Sydney', settingsPushHabitReminders: false } });
                await runHourlyMorningPass({ now: EIGHT_AM_SYDNEY });

                expect(emails).to.have.length(0);
                expect(claims).to.deep.equal([]);
            });

            it('counts an e-mail that could not be built or sent as an error', async () => {
                buildFakeQueue();
                stubDayTwo('Australia/Sydney');
                sendEmail.rejects(new Error('refused'));

                const counters = await runHourlyMorningPass({ now: EIGHT_AM_SYDNEY });

                expect(counters.dayTwoEmailed).to.equal(0);
                expect(counters.errors).to.equal(1);
            });

            it('goes out at 09:00 when SES refuses it at 08:00 (#3839)', async () => {
                buildFakeQueue();
                stubDayTwo('Australia/Sydney');
                sinon.stub(Store.onboardingMessages, 'releaseEmailClaim').callsFake(async (userId, key) => {
                    claims = claims.filter((claimed) => claimed !== key);
                });
                sendEmail.onFirstCall().rejects(new EmailNotSentError({ message: 'Maximum sending rate exceeded.', $metadata: { httpStatusCode: 429 } }));

                const refused = await runHourlyMorningPass({ now: EIGHT_AM_SYDNEY });
                const sent = await runHourlyMorningPass({ now: new Date(EIGHT_AM_SYDNEY.getTime() + 60 * 60 * 1000) });

                expect([refused.dayTwoEmailed, refused.errors]).to.deep.equal([0, 1]);
                expect([sent.dayTwoEmailed, sent.errors]).to.deep.equal([1, 0]);
                expect(emails).to.have.length(1);
            });

            it('never goes out from a daily run that is on day three, with the hourly pass off', async () => {
                process.env.HABIT_HOURLY_MORNING_PASS_ENABLED = 'false';
                buildFakeQueue();
                stubDayTwo('Australia/Sydney');

                clock.setSystemTime(NEXT_DIGEST_AT);
                await runDigest();

                expect(emails).to.have.length(0);
                expect(claims).to.deep.equal([]);
            });

            it('looks only where the daily run can be past midnight, and misses no such zone', () => {
                const allZones = (Intl as any).supportedValuesOf('timeZone') as string[];
                ['2026-12-23', '2026-07-08', '2026-03-10', '2026-10-28'].forEach((day) => {
                    // One zone per offset in use that day: the clock is all that counts here.
                    const noon = new Date(`${day}T12:00:00Z`);
                    const zones = [...new Map(allZones.map((zone) => [getTimeZoneOffsetMinutes(zone, noon), zone])).values()];
                    const late: string[] = [];
                    for (let hour = 0; hour < 24; hour += 1) {
                        const tick = new Date(`${day}T${String(hour).padStart(2, '0')}:05:00Z`);
                        [8, 9].forEach((localHour) => {
                            const read = getDayTwoEmailDates(tick, localHour);
                            zones.filter((zone) => isInMorningPassWindow(zone, tick, localHour)).forEach((zone) => {
                                const localToday = getLocalParts(zone, tick)?.date as string;
                                if (isPastMidnightAtDailyRun(zone, localToday)) {
                                    late.push(zone);
                                    expect(read, `${zone} at ${tick.toISOString()}`).to.include(localToday);
                                }
                            });
                        });
                    }
                    expect(late, day).to.not.have.length(0);
                });
                expect(getDayTwoEmailDates(new Date('2026-12-23T03:05:00Z'), 8), 'India').to.deep.equal([]);
            });
        });

        it('makes up a failed 04:00 tick an hour later, and adds nothing after one that worked', async () => {
            const queue = buildFakeQueue();
            stubStores('Australia/Sydney', [oneFreeze()]);
            stubDigestStores();
            await runDigest();

            const read = Store.userHabits.getActiveForReminders as sinon.SinonStub;
            read.rejects(new Error('read pool exhausted'));
            await runHourlyMorningPass({ now: HOURLY_AT });
            expect(queue.rows).to.have.length(0);

            read.resolves([oneFreeze()]);
            const anHourLater = new Date(HOURLY_AT.getTime() + 60 * 60 * 1000);
            await runHourlyMorningPass({ now: anHourLater });
            expect(queue.rows.map((row) => row.dedupeKey)).to.deep.equal(['checkin-nudge:2026-12-24', 'last-chance:2026-12-24']);

            await runHourlyMorningPass({ now: anHourLater });
            expect(queue.rows).to.have.length(2);
        });

        it('takes no second look in Hawaii, where the daily run comes between the two hours', async () => {
            const queue = buildFakeQueue();
            stubStores('Pacific/Honolulu');

            await runHourlyMorningPass({ now: new Date('2026-12-23T15:05:00Z') }); // 05:05 HST

            expect(queue.calls).to.have.length(0);
        });

        it('sends nothing to someone who counts as lapsed by then: the comeback ladder has them', async () => {
            // Two missed days on the 23rd, three on the 24th.
            const queue = buildFakeQueue();
            stubStores('Australia/Sydney', [oneFreeze({ lastCompletedDate: '2026-12-21', gracePeriodDays: 3 })]);
            stubDigestStores();
            (Store.onboardingMessages.getRetentionProfiles as sinon.SinonStub).resolves([profile({ lastCheckinDate: '2026-12-21' })]);

            await runDigest();
            await runHourlyMorningPass({ now: HOURLY_AT });

            expect(queue.calls).to.have.length(0);
        });

        it('leaves a user to the hourly pass only while their 04:00 hour is still to come', async () => {
            stubStores('Pacific/Kiritimati');
            const isLeft = async (timeZone: string, at: string) => (await findUsersLeftToHourlyPass(
                [{ userId: USER, timeZone, arrivalDate: '2026-12-24' }],
                '2026-12-23',
                new Date(at),
            )).has(USER);

            expect(await isLeft('Asia/Jakarta', '2026-12-23T15:00:00Z'), '22:00 the evening before').to.equal(true);
            expect(await isLeft('Pacific/Kiritimati', '2026-12-23T14:00:00Z'), '04:00').to.equal(true);
            expect(await isLeft('Pacific/Kiritimati', '2026-12-23T15:00:00Z'), '05:00').to.equal(false);
            expect(await isLeft('Not/AZone', '2026-12-23T15:00:00Z')).to.equal(false);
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
            sinon.stub(Store.db.write, 'connect').resolves({
                query, release, on: sinon.stub(), removeListener: sinon.stub(),
            } as any);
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
            sinon.stub(Store.db.write, 'connect').resolves({
                query, release, on: sinon.stub(), removeListener: sinon.stub(),
            } as any);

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

        // The connection sits idle while the pass runs, so nothing but this event says that it dropped.
        it('survives its connection dropping during the pass, and destroys the client (#3930)', async () => {
            process.env.HABIT_HOURLY_MORNING_PASS_ENABLED = 'true';
            const client: any = new EventEmitter(); // throws on an 'error' nobody listens to
            const dropped = new Error('Connection terminated unexpectedly');
            let isDropped = false;
            client.query = sinon.stub().callsFake(async () => {
                if (isDropped) throw new Error('Client has encountered a connection error and is not queryable');
                return { rows: [{ locked: true }] };
            });
            client.release = sinon.stub();
            sinon.stub(Store.db.write, 'connect').resolves(client);
            const read = sinon.stub(Store.userHabits, 'getActiveForReminders').callsFake(async () => {
                isDropped = true;
                client.emit('error', dropped);
                return [] as any;
            });

            const counters = await runHourlyMorningTick(new Date('2026-11-29T23:05:00Z'));

            expect(read.called).to.equal(true);
            expect(counters.errors).to.equal(0);
            expect(client.release.calledOnce).to.equal(true);
            expect(client.release.firstCall.args[0]).to.be.instanceOf(Error);
        });

        it('destroys the client rather than pooling it when the unlock fails', async () => {
            process.env.HABIT_HOURLY_MORNING_PASS_ENABLED = 'true';
            buildFakeQueue();
            stubStores('Asia/Kolkata');
            const release = sinon.stub();
            const query = sinon.stub();
            query.withArgs(sinon.match(/pg_try_advisory_lock/)).resolves({ rows: [{ locked: true }] });
            query.withArgs(sinon.match(/pg_advisory_unlock/)).rejects(new Error('connection terminated'));
            sinon.stub(Store.db.write, 'connect').resolves({
                query, release, on: sinon.stub(), removeListener: sinon.stub(),
            } as any);

            const counters = await runHourlyMorningTick(new Date('2026-11-29T23:05:00Z'));

            expect(counters.ran).to.equal(true);
            expect(release.calledOnce).to.equal(true);
            // An argument to release() makes pg discard the connection, and the session lock with it.
            expect(release.firstCall.args[0]).to.be.instanceOf(Error);
        });
    });

    describe('a failed read', () => {
        it('keeps the reminders in India, where no second look follows, when the check-in history cannot be read', async () => {
            const queue = buildFakeQueue();
            stubStores('Asia/Kolkata');
            (Store.onboardingMessages.getRetentionProfiles as sinon.SinonStub).onFirstCall().rejects(new Error('read pool exhausted'));

            await runHourlyMorningPass({ now: new Date('2026-12-23T23:05:00Z') }); // 04:35 IST
            await runHourlyMorningPass({ now: new Date('2026-12-24T00:05:00Z') }); // 05:35 IST

            expect(queue.rows.map((row) => row.dedupeKey)).to.deep.equal(['checkin-nudge:2026-12-24', 'last-chance:2026-12-24']);
        });

        it("for one person's habit leaves everyone else their reminder", async () => {
            const OTHER_USER = 'aaaaaaaa-0000-4000-8000-0000000000c9';
            const queue = buildFakeQueue();
            stubStores('Australia/Sydney', [
                habitRow({ userId: OTHER_USER, currentStreak: 0, soloGraceStartedAt: '2026-01-01T00:00:00Z' }),
                habitRow(),
            ]);
            (Store.users.getHabitReminderPreferences as sinon.SinonStub).resolves({
                [OTHER_USER]: { id: OTHER_USER, settingsTimezone: 'Australia/Sydney' },
                [USER]: { id: USER, settingsTimezone: 'Australia/Sydney' },
            });
            sinon.stub(Store.pactMembers, 'countDistinctInvitedByCreator').rejects(new Error('read pool exhausted'));

            const counters = await runHourlyMorningPass({ now: new Date('2026-12-23T17:05:00Z') }); // 04:05 AEDT

            expect(counters.errors).to.equal(1);
            expect(queue.rows.filter((row) => row.dedupeKey.startsWith('checkin-nudge:')).map((row) => row.userId)).to.deep.equal([USER]);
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
