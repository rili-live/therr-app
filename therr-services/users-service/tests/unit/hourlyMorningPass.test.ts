import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import runDailyHabitsDigest from '../../src/handlers/habitsDigest';
import {
    findUsersLeftToHourlyPass,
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
    sinon.stub(Store.users, 'getListedTimeZones').callsFake((names) => Promise.resolve(new Set(names)));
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
            expect(read.getCalls().map((call) => call.args[3].localHour)).to.deep.equal([4, 5]);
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
            sinon.stub(Store.habitPauses, 'getOverlapping').resolves([] as any);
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

        it('keeps everyone when the zones, or the check-in history, cannot be read', async () => {
            const queue = buildFakeQueue();
            stubStores('Australia/Sydney', [oneFreeze()]);
            stubDigestStores();
            (Store.users.getListedTimeZones as sinon.SinonStub).onFirstCall().rejects(new Error('read pool exhausted'));

            await runDigest();
            expect(queue.calls.filter((call) => call.dedupeKey === 'checkin-nudge:2026-12-24')).to.have.length(1);

            (Store.onboardingMessages.getRetentionProfiles as sinon.SinonStub).rejects(new Error('read pool exhausted'));
            await runDigest();
            expect(queue.calls.filter((call) => call.dedupeKey === 'checkin-nudge:2026-12-24')).to.have.length(2);
        });

        it('keeps a user who has never checked in, whom the hourly pass skips', async () => {
            const queue = buildFakeQueue();
            stubStores('Australia/Sydney', [oneFreeze({ currentStreak: 0, streakIsActive: false, lastCompletedDate: null })]);
            stubDigestStores();
            (Store.onboardingMessages.getRetentionProfiles as sinon.SinonStub).resolves([profile({
                lastCheckinDate: null, firstCheckinDate: null, firstHabitStartedDate: '2026-12-23',
            })]);
            sinon.stub(Store.userDeviceTokens, 'getTokensForUsers').resolves([{ userId: USER }] as any);
            sinon.stub(Store.onboardingMessages, 'claim').resolves(true as any);

            await runDigest();
            await runHourlyMorningPass({ now: HOURLY_AT });

            expect(queue.calls).to.have.length(1);
            expect(queue.calls[0].payload.messageVariant).to.equal('first-checkin');
        });

        it('keeps a day-two user without a device, whose message is an e-mail', async () => {
            buildFakeQueue();
            stubStores('Australia/Sydney', [oneFreeze({ currentStreak: 1 })]);
            stubDigestStores();
            (Store.onboardingMessages.getRetentionProfiles as sinon.SinonStub).resolves([profile({
                firstCheckinDate: '2026-12-22', email: 'test@example.com',
            })]);
            sinon.stub(Store.userDeviceTokens, 'getTokensForUsers').resolves([] as any);
            const claim = sinon.stub(Store.onboardingMessages, 'claim').resolves(false as any);

            await runDigest();

            expect(claim.calledWith(USER, 'retention:day-two', 'email')).to.equal(true);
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
