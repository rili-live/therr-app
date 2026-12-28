import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import runDailyHabitsDigest from '../../src/handlers/habitsDigest';
import { getTodayDateString, normalizeDateString } from '../../src/utilities/streakHelpers';

/**
 * Habits daily digest — dedup, proven by running it twice.
 *
 * The digest used to send inline, which made "at most once per day" a property
 * of there being exactly one Cloud Scheduler job rather than of the code — a
 * convention root CLAUDE.md had to carry as a standing warning. It now queues
 * through `enqueueNotification`, so the guarantee is the UNIQUE
 * (brandVariation, userId, dedupeKey) constraint on `main.notificationQueue`.
 *
 * That only holds if every dedupe key the handler writes is stamped with the
 * period it belongs to and with everything else that makes the notification
 * distinct. Both are easy to get wrong in a way nothing else notices: a key
 * containing `Date.now()` silently disables dedup, and a key that omits the
 * member who missed silently *over*-dedupes, swallowing a real second
 * notification. So these tests run the real handler twice against a fake queue
 * that enforces the same constraint Postgres does, and assert on the keys.
 */

const TODAY = getTodayDateString();
const YESTERDAY = normalizeDateString(new Date(Date.now() - (24 * 60 * 60 * 1000)));

const PACT_ID = 'pact-1';
const HABIT_GOAL_ID = 'habit-goal-1';
// A slips, B slips, C is up to date. Three members is the minimum that
// distinguishes a per-slipping-member key from a per-pact one: C must receive a
// notification about A *and* one about B.
const MEMBER_A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const MEMBER_B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const MEMBER_C = 'cccccccc-0000-4000-8000-00000000000c';

interface IEnqueueCall {
    brand: string;
    userId: string;
    type: string;
    dedupeKey: string;
    payload: Record<string, any>;
}

/**
 * Stands in for NotificationQueueStore.enqueue, including the part that
 * matters: ON CONFLICT DO NOTHING against (brandVariation, userId, dedupeKey),
 * which returns no row for a duplicate. `calls` records every *attempt* so a
 * second run can be told apart from a run that decided to notify nothing.
 */
const buildFakeQueue = () => {
    const inserted = new Set<string>();
    const calls: IEnqueueCall[] = [];

    const stub = sinon.stub(Store.notificationQueue, 'enqueue')
        .callsFake((brand: any, args: any) => {
            calls.push({
                brand: String(brand),
                userId: args.userId,
                type: args.type,
                dedupeKey: args.dedupeKey,
                payload: args.payload || {},
            });
            const constraintKey = `${brand}|${args.userId}|${args.dedupeKey}`;
            if (inserted.has(constraintKey)) {
                return Promise.resolve(undefined);
            }
            inserted.add(constraintKey);
            return Promise.resolve({ id: `row-${inserted.size}` } as any);
        });

    return {
        stub,
        calls,
        insertedCount: () => inserted.size,
        callsSince: (index: number) => calls.slice(index),
    };
};

const stubDigestReads = () => {
    // The evening "last chance" slot is off for these suites. Whether it
    // produces a row depends on the wall-clock time in the recipient's zone, so
    // leaving it on would make every count below pass in the morning and fail
    // after 19:30 — the worst kind of flake, because it reads as a real
    // regression. It has its own file, which pins the clock:
    // handlers-habits-digest-last-chance.test.ts.
    //
    // Set here, per test, rather than in a mocha root hook: root hooks are
    // global across every file in the run, so one would fight the last-chance
    // suite's own setup depending on file order.
    process.env.HABIT_LAST_CHANCE_REMINDERS_ENABLED = 'false';

    // The weekly recap is off for the same reason. It goes out on the
    // recipient's local Monday, so on a Monday every run here gains a
    // `weekly-recap` row per user and the counts below are off by one. Its
    // rules are covered, against pinned dates, in weeklyRecap.test.ts.
    process.env.HABIT_WEEKLY_RECAPS_ENABLED = 'false';

    // The expiry sweep runs before the active-pact read. Nothing is past its
    // endDate in this fixture, so the sweep is a no-op here — it has its own
    // tests below.
    sinon.stub(Store.habitPauses, 'getOverlapping').resolves([]);
    sinon.stub(Store.dailyStreakDays, 'getDatesFrozenByHabit').resolves(new Set<string>());
    sinon.stub(Store.pacts, 'getExpiredPacts').resolves([] as any);
    // Reads the real database when not stubbed: an unanswered invite in the local dev DB adds a row to every run.
    sinon.stub(Store.pactMembers, 'getUnansweredInvitesForReminder').resolves([] as any);
    // No live successor by default: an expired pact ends (or auto-continues) normally.
    sinon.stub(Store.pacts, 'getLatestRenewalOf').resolves(undefined);
    sinon.stub(Store.pacts, 'expire').resolves({} as any);

    sinon.stub(Store.pacts, 'get').resolves([{
        id: PACT_ID,
        habitGoalId: HABIT_GOAL_ID,
        status: 'active',
        // Inside the 3-day warning window, so pactExpiring fires too.
        endDate: new Date(Date.now() + (2 * 24 * 60 * 60 * 1000)).toISOString(),
    }] as any);

    sinon.stub(Store.pactMembers, 'getByPactId').resolves([MEMBER_A, MEMBER_B, MEMBER_C].map((userId) => ({
        userId,
        status: 'active',
        // Well before yesterday, so nobody is exempted as a brand-new member.
        joinedAt: '2026-01-01T00:00:00.000Z',
    }))) as any;

    sinon.stub(Store.habitGoals, 'getById').resolves({ name: 'Morning run' } as any);

    // A and B checked in on neither day; C is current on both.
    sinon.stub(Store.habitCheckins, 'getByUserAndDate')
        .callsFake((userId: any) => Promise.resolve(
            userId === MEMBER_C ? [{ status: 'completed' }] as any : [],
        ));

    sinon.stub(Store.streaks, 'getByUserAndHabit')
        .resolves({ isActive: true, currentStreak: 5 } as any);

    sinon.stub(Store.users, 'findUser').resolves([{ firstName: 'Alex' }] as any);

    // No stored timezone or quiet hours — the default for every user in
    // production today, which sends both slots through the America/Chicago
    // fallback and keeps delivery exactly where it was before per-user
    // scheduling landed. See localReminderSchedule.test.ts for the zones.
    sinon.stub(Store.users, 'getHabitReminderPreferences').resolves({} as any);

    // The daily-reminder pass reads its own spine off habits.user_habits. This
    // fixture is about the pact-driven half, so it contributes nothing —
    // handlers-habits-digest-reminders.test.ts covers the pass itself.
    sinon.stub(Store.users, 'getDeactivatedIds').resolves(new Set());
    sinon.stub(Store.userHabits, 'getActiveForReminders').resolves([] as any);
};

const runDigest = async (headers: Record<string, string> = { 'x-brand-variation': 'habits', 'x-localecode': 'en-us' }) => {
    let body: any;
    const res: any = {
        status: () => ({ send: (payload: any) => { body = payload; return payload; } }),
    };
    await runDailyHabitsDigest({ headers } as any, res, (() => undefined) as any);
    return body;
};

describe('Habits digest — queues instead of sending', () => {
    let queue: ReturnType<typeof buildFakeQueue>;

    beforeEach(() => {
        queue = buildFakeQueue();
        stubDigestReads();
    });

    afterEach(() => {
        sinon.restore();
    });

    it('queues every notification the run decides on, under the habits brand', async () => {
        const counters = await runDigest();

        // 3 x pactExpiring + 2 x streakAtRisk (C checked in today) + 4 x
        // partnerMissedDay (A and B each missed; two other members apiece).
        expect(queue.insertedCount()).to.equal(9);
        expect(counters.pactExpiringSent).to.equal(3);
        expect(counters.streakAtRiskSent).to.equal(2);
        expect(counters.partnerMissedSent).to.equal(4);
        expect(counters.deduped).to.equal(0);
        expect(counters.errors).to.equal(0);

        queue.calls.forEach((call) => {
            expect(call.brand, call.dedupeKey).to.equal(BrandVariations.HABITS);
        });
    });

    it('writes period-stamped dedupe keys with no time-varying component', async () => {
        await runDigest();

        const keysByType = queue.calls.reduce((acc: Record<string, string[]>, call) => {
            acc[call.type] = (acc[call.type] || []).concat(call.dedupeKey);
            return acc;
        }, {});

        expect(keysByType['pact-expiring']).to.deep.equal(Array(3).fill(`pact-expiring:${PACT_ID}:${TODAY}`));
        // Check-in nudges are rolled up per user, so the key names the day and
        // nothing else — the recipient is already half of the unique
        // constraint, and a per-habit key is what produced duplicates.
        expect(keysByType['streak-at-risk']).to.deep.equal(Array(2).fill(`checkin-nudge:${TODAY}`));
        // Keyed on who slipped, not on who hears about it — the recipient is
        // already half of the unique constraint.
        expect(new Set(keysByType['partner-missed-day'])).to.deep.equal(new Set([
            `partner-missed-day:${PACT_ID}:${MEMBER_A}:${YESTERDAY}`,
            `partner-missed-day:${PACT_ID}:${MEMBER_B}:${YESTERDAY}`,
        ]));

        // A key carrying a clock reading would be unique on every run, which
        // turns dedup off without failing anything else.
        queue.calls.forEach((call) => {
            // `pact-ended` is the one type whose key carries no date, because a
            // pact ends exactly once and a date would let two sweeps of the same
            // pact announce it twice. It is asserted on its own below.
            if (call.type === 'pact-ended') {
                expect(call.dedupeKey, call.dedupeKey).to.match(/^pact-ended:[\w-]+$/);
                return;
            }
            // Zero or more id segments — a rolled-up key names only the day,
            // because the recipient is already half of the unique constraint.
            expect(call.dedupeKey, call.dedupeKey).to.match(/^[a-z-]+(:[\w-]+)*:\d{4}-\d{2}-\d{2}$/);
        });
    });

    it('tells the member who is current about both partners who slipped', async () => {
        await runDigest();

        const forMemberC = queue.calls.filter((call) => call.userId === MEMBER_C && call.type === 'partner-missed-day');
        // Two distinct notifications, not one — a key that omitted the slipping
        // member would collapse these into a single row.
        expect(forMemberC).to.have.length(2);
        expect(new Set(forMemberC.map((call) => call.dedupeKey)).size).to.equal(2);
    });

    it('carries the copy variables and the locale the worker needs on the payload', async () => {
        await runDigest();

        const streakRow = queue.calls.find((call) => call.type === 'streak-at-risk') as IEnqueueCall;
        expect(streakRow.payload.habitName).to.equal('Morning run');
        expect(streakRow.payload.streakCount).to.equal(5);
        expect(streakRow.payload.pactId).to.equal(PACT_ID);
        // The row outlives the request, so the send-time locale has to travel with it.
        expect(streakRow.payload.locale).to.equal('en-us');
    });

    it("stamps each row with its recipient's settingsLocale, not the scheduler's header locale", async () => {
        // The automator calls with `x-localecode: en-us` for everyone. Before
        // this, that header was stamped on every row, so an `es` user got
        // English pushes with nothing failing anywhere.
        const storedLocales: Record<string, string> = { [MEMBER_A]: 'es', [MEMBER_B]: 'fr-ca' };
        (Store.users.findUser as any).restore();
        sinon.stub(Store.users, 'findUser').callsFake((params: any) => Promise.resolve([{
            firstName: 'Alex',
            settingsLocale: storedLocales[params?.id] || null,
        }]) as any);

        await runDigest({ 'x-brand-variation': 'habits', 'x-localecode': 'en-us' });

        const rowsFor = (userId: string) => queue.calls.filter((call) => call.userId === userId);
        expect(rowsFor(MEMBER_A).length).to.be.greaterThan(0);
        expect(rowsFor(MEMBER_B).length).to.be.greaterThan(0);
        expect(rowsFor(MEMBER_C).length).to.be.greaterThan(0);
        rowsFor(MEMBER_A).forEach((call) => expect(call.payload.locale).to.equal('es'));
        rowsFor(MEMBER_B).forEach((call) => expect(call.payload.locale).to.equal('fr-ca'));
        // No stored locale falls back to en-us.
        rowsFor(MEMBER_C).forEach((call) => expect(call.payload.locale).to.equal('en-us'));
    });

    it('falls back to en-us when the recipient locale read fails, rather than dropping the row', async () => {
        (Store.users.findUser as any).restore();
        sinon.stub(Store.users, 'findUser').rejects(new Error('read pool exhausted'));

        await runDigest({ 'x-brand-variation': 'habits', 'x-localecode': 'es' });

        expect(queue.calls.length).to.be.greaterThan(0);
        queue.calls.forEach((call) => expect(call.payload.locale).to.equal('en-us'));
    });

    it('files under habits when the trigger sends no brand header, never under an empty brand', async () => {
        // The queue column has no default and the worker only claims known
        // brands, so a row written under '' would sit pending forever.
        await runDigest({ 'x-localecode': 'en-us' });

        expect(queue.calls.length).to.be.greaterThan(0);
        queue.calls.forEach((call) => {
            expect(call.brand).to.equal(BrandVariations.HABITS);
        });
    });
});

describe('Habits digest — running it twice is a no-op', () => {
    let queue: ReturnType<typeof buildFakeQueue>;

    beforeEach(() => {
        queue = buildFakeQueue();
        stubDigestReads();
    });

    afterEach(() => {
        sinon.restore();
    });

    it('inserts nothing on the second run and reports every decision as deduped', async () => {
        const first = await runDigest();
        const callsAfterFirst = queue.calls.length;

        const second = await runDigest();

        // The handler still evaluates everything — dedup is the queue's job, not
        // a short-circuit here — so it attempts the same 9 enqueues again.
        expect(queue.callsSince(callsAfterFirst)).to.have.length(9);
        // And every one of them conflicts.
        expect(queue.insertedCount()).to.equal(9);

        expect(second.pactExpiringSent).to.equal(0);
        expect(second.streakAtRiskSent).to.equal(0);
        expect(second.partnerMissedSent).to.equal(0);
        expect(second.deduped).to.equal(9);
        expect(second.errors).to.equal(0);

        // Same work decided on both times; only the disposition differs.
        expect(first.pactsEvaluated).to.equal(second.pactsEvaluated);
    });

    /**
     * The sweep's announcement.
     *
     * The sweep used to close pacts silently, which meant the one moment
     * renewal is legal — `isPactRenewable` is false until a pact is past its
     * endDate — was also the one moment nobody was told. These tests pin the
     * three properties that are invisible when they break: that it fires at
     * all, that its key cannot fire twice for the same pact, and that the
     * payload carries what the renew action needs.
     */
    describe('announcing the pacts it ends', () => {
        const STALE_PACT = 'stale-1';

        const stubExpiringSweep = () => {
            (Store.pacts.getExpiredPacts as any).restore();
            (Store.pacts.expire as any).restore();
            sinon.stub(Store.pacts, 'getExpiredPacts').resolves([{
                id: STALE_PACT,
                habitGoalId: HABIT_GOAL_ID,
                durationDays: 30,
            }] as any);
            sinon.stub(Store.pacts, 'expire').resolves({} as any);
        };

        it('queues one pactEnded per active member, carrying the renewal payload', async () => {
            sinon.restore();
            const sweepQueue = buildFakeQueue();
            stubDigestReads();
            stubExpiringSweep();

            const counters = await runDigest();

            const ended = sweepQueue.calls.filter((call) => call.type === 'pact-ended');
            expect(ended).to.have.length(3);
            expect(counters.pactEndedSent).to.equal(3);
            expect(new Set(ended.map((call) => call.userId))).to.deep.equal(
                new Set([MEMBER_A, MEMBER_B, MEMBER_C]),
            );

            ended.forEach((call) => {
                // Without pactId the renew button resolves to nothing; without
                // durationDays the copy renders "0 days in".
                expect(call.payload.pactId).to.equal(STALE_PACT);
                expect(call.payload.durationDays).to.equal(30);
                expect(call.payload.habitName).to.equal('Morning run');
                expect(call.brand).to.equal(BrandVariations.HABITS);
            });
        });

        it('announces a pact exactly once, however many times the digest runs', async () => {
            sinon.restore();
            const sweepQueue = buildFakeQueue();
            stubDigestReads();
            stubExpiringSweep();

            const first = await runDigest();
            const second = await runDigest();

            // A date-stamped key would insert a second row tomorrow for a pact
            // that only ever ends once — and `getExpiredPacts` keeps returning
            // it until `expire` lands, so a same-day retry would double-send.
            expect(first.pactEndedSent).to.equal(3);
            expect(second.pactEndedSent).to.equal(0);

            const endedKeys = new Set(
                sweepQueue.calls.filter((c) => c.type === 'pact-ended').map((c) => c.dedupeKey),
            );
            expect(endedKeys).to.deep.equal(new Set([`pact-ended:${STALE_PACT}`]));
        });

        it('does not announce a pact whose expiry write failed', async () => {
            sinon.restore();
            const sweepQueue = buildFakeQueue();
            stubDigestReads();
            (Store.pacts.getExpiredPacts as any).restore();
            (Store.pacts.expire as any).restore();
            sinon.stub(Store.pacts, 'getExpiredPacts').resolves([{
                id: STALE_PACT,
                habitGoalId: HABIT_GOAL_ID,
                durationDays: 30,
            }] as any);
            sinon.stub(Store.pacts, 'expire').rejects(new Error('write pool exhausted'));

            const counters = await runDigest();

            // The pact is still `active`, so the renew handler would refuse it.
            // Announcing an ending that did not persist offers a CTA that 4xxs,
            // and the no-date dedupe key means the correct announcement on the
            // next run would then be swallowed as a duplicate.
            expect(counters.pactEndedSent).to.equal(0);
            expect(counters.errors).to.equal(1);
            expect(sweepQueue.calls.filter((call) => call.type === 'pact-ended')).to.have.length(0);
        });
    });

    it('sweeps pacts whose window has passed into expired', async () => {
        sinon.restore();
        buildFakeQueue();
        stubDigestReads();
        (Store.pacts.getExpiredPacts as any).restore();
        (Store.pacts.expire as any).restore();
        sinon.stub(Store.pacts, 'getExpiredPacts').resolves([
            { id: 'stale-1' }, { id: 'stale-2' },
        ] as any);
        const expire = sinon.stub(Store.pacts, 'expire').resolves({} as any);

        const counters = await runDigest();

        expect(counters.pactsExpired).to.equal(2);
        expect(expire.callCount).to.equal(2);
        expect(counters.errors).to.equal(0);
    });

    // The sweep runs before the active-pact read specifically so a pact cannot
    // be warned that it expires in zero days on the same run that ends it.
    it('sweeps before reading the active set', async () => {
        sinon.restore();
        buildFakeQueue();
        stubDigestReads();
        (Store.pacts.expire as any).restore();
        const expire = sinon.stub(Store.pacts, 'expire').resolves({} as any);

        await runDigest();

        // `get` is the active-pact read; both are stubs on the same object, so
        // sinon's call ordering is the real execution order.
        expect((Store.pacts.getExpiredPacts as any).calledBefore(Store.pacts.get as any)).to.equal(true);
        expect(expire.called).to.equal(false);
    });

    // A pact left un-swept is exactly the behaviour every run before this one
    // had — worth a wasted read, never worth failing the digest over.
    it('counts a failed sweep as an error and still runs the digest', async () => {
        sinon.restore();
        const failQueue = buildFakeQueue();
        stubDigestReads();
        (Store.pacts.getExpiredPacts as any).restore();
        sinon.stub(Store.pacts, 'getExpiredPacts').rejects(new Error('read pool exhausted'));

        const counters = await runDigest();

        expect(counters.pactsExpired).to.equal(0);
        expect(counters.errors).to.equal(1);
        // The notifications still went out.
        expect(failQueue.insertedCount()).to.equal(9);
    });

    it('reports a broken queue as errors, never as dedup', async () => {
        // The distinction matters because it is the only one available remotely:
        // therr-messaging-automator reads "all *Sent zero + deduped > 0" as "already
        // ran today". If a failing enqueue counted as a dedup, a missing
        // main.notificationQueue table — the exact state before the migration runs —
        // would report as a healthy re-run while notifying nobody.
        queue.stub.restore();
        sinon.stub(Store.notificationQueue, 'enqueue').rejects(new Error('relation "notificationQueue" does not exist'));

        const counters = await runDigest();

        expect(counters.deduped).to.equal(0);
        expect(counters.errors).to.equal(9);
        expect(counters.pactExpiringSent).to.equal(0);
        expect(counters.streakAtRiskSent).to.equal(0);
        expect(counters.partnerMissedSent).to.equal(0);
    });

    it('files under habits even when the caller sends another brand header', async () => {
        await runDigest();
        const callsAfterFirst = queue.calls.length;

        await runDigest({ 'x-brand-variation': 'therr', 'x-localecode': 'en-us' });

        // The habits schema carries no brandVariation column — it belongs to
        // Friends with Habits outright — so there is no such thing as another
        // brand's copy of these pacts. Honouring the header would file the same
        // habit reminders in the therr partition of main.notificationQueue, where
        // brandVariation leads the UNIQUE constraint: they would dedupe against
        // the wrong keys and be claimed by the wrong app's worker.
        //
        // So the second run must behave exactly like any other re-run of the day:
        // same brand, same keys, nothing inserted.
        const secondRunCalls = queue.callsSince(callsAfterFirst);
        expect(secondRunCalls).to.have.length(9);
        secondRunCalls.forEach((call) => {
            expect(call.brand, call.dedupeKey).to.equal(BrandVariations.HABITS);
        });
        expect(queue.insertedCount()).to.equal(9);

        // (That brandVariation leads the dedupe constraint at all is asserted
        // where it lives, in notificationQueueStore.test.ts.)
    });
});

/**
 * Auto-continue at the end of a cycle (#3271). Every pact used to end at day 30 and renewal put the
 * partner back to pending, so 0 of 19 expired pacts were ever renewed. A pact whose members all
 * checked in during the final week now starts its next cycle with everyone still active.
 */
describe('Habits digest — auto-continuing pacts whose members all showed up', () => {
    const ENDED_PACT = 'ended-1';
    const NEXT_PACT = 'next-1';
    const endDate = new Date(Date.now() - 2 * 60 * 60 * 1000);

    let queue: ReturnType<typeof buildFakeQueue>;
    let completedCount: sinon.SinonStub;
    let trackingRow: sinon.SinonStub;
    let createPact: sinon.SinonStub;
    let createMembers: sinon.SinonStub;
    let activatePact: sinon.SinonStub;

    beforeEach(() => {
        queue = buildFakeQueue();
        stubDigestReads();
        (Store.pacts.getExpiredPacts as any).restore();
        sinon.stub(Store.pacts, 'getExpiredPacts').resolves([{
            id: ENDED_PACT,
            habitGoalId: HABIT_GOAL_ID,
            creatorUserId: MEMBER_A,
            durationDays: 30,
            renewalCycleNumber: 1,
            pactType: 'accountability',
            status: 'active',
            endDate: endDate.toISOString(),
        }] as any);
        completedCount = sinon.stub(Store.habitCheckins, 'getCompletedCountForPeriod').resolves(2);
        trackingRow = sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves({ status: 'active' } as any);
        createPact = sinon.stub(Store.pacts, 'create').resolves({ id: NEXT_PACT, durationDays: 30, renewalCycleNumber: 2 } as any);
        createMembers = sinon.stub(Store.pactMembers, 'createBulk').resolves([] as any);
        activatePact = sinon.stub(Store.pacts, 'activate')
            .resolves({
                id: NEXT_PACT, status: 'active', durationDays: 30, renewalCycleNumber: 2,
            } as any);
    });

    afterEach(() => {
        sinon.restore();
        delete process.env.HABIT_PACT_AUTO_CONTINUE_ENABLED;
    });

    it('starts the next cycle with every member active, from the old end date, and expires the old one', async () => {
        const counters = await runDigest();

        expect(counters.pactsAutoContinued).to.equal(1);
        expect(createPact.firstCall.args[0]).to.include({
            creatorUserId: MEMBER_A,
            habitGoalId: HABIT_GOAL_ID,
            renewedFromPactId: ENDED_PACT,
            renewalCycleNumber: 2,
            durationDays: 30,
        });
        const members = createMembers.firstCall.args[0];
        expect(members.map((m: any) => m.userId)).to.deep.equal([MEMBER_A, MEMBER_B, MEMBER_C]);
        members.forEach((m: any) => expect(m.status).to.equal('active'));
        expect(members[0].role).to.equal('creator');
        expect(activatePact.calledWith(NEXT_PACT)).to.equal(true);
        expect(activatePact.firstCall.args[1].getTime()).to.equal(endDate.getTime());
        expect((Store.pacts.expire as any).calledWith(ENDED_PACT)).to.equal(true);
    });

    it('announces "cycle N started" once per member instead of pactEnded', async () => {
        const counters = await runDigest();

        const continued = queue.calls.filter((call) => call.type === 'pact-auto-continued');
        expect(continued).to.have.length(3);
        expect(counters.pactAutoContinuedSent).to.equal(3);
        continued.forEach((call) => {
            expect(call.dedupeKey).to.equal(`pact-auto-continued:${ENDED_PACT}`);
            expect(call.payload).to.include({ pactId: NEXT_PACT, cycleNumber: 2, durationDays: 30 });
        });
        expect(queue.calls.filter((call) => call.type === 'pact-ended')).to.have.length(0);
    });

    it('keeps today\'s behaviour when any member skipped the final week', async () => {
        completedCount.callsFake((userId: string) => Promise.resolve(userId === MEMBER_B ? 0 : 3));

        const counters = await runDigest();

        expect(createPact.called).to.equal(false);
        expect(counters.pactsAutoContinued).to.equal(0);
        expect(queue.calls.filter((call) => call.type === 'pact-ended')).to.have.length(3);
    });

    it('ends the pact, offering Renew to everyone, when a member archived the habit (#3742)', async () => {
        trackingRow.callsFake((userId: string) => Promise.resolve({ status: userId === MEMBER_B ? 'archived' : 'active' }));

        const counters = await runDigest();

        expect(createPact.called).to.equal(false);
        expect(counters.pactsAutoContinued).to.equal(0);
        expect((Store.pacts.expire as any).calledWith(ENDED_PACT)).to.equal(true);
        expect(queue.calls.filter((call) => call.type === 'pact-ended')).to.have.length(3);
    });

    it('ends a pact a member already renewed by hand without offering a renewal it would refuse', async () => {
        (Store.pacts.getLatestRenewalOf as any).resolves({ id: 'manual-renewal' });

        const counters = await runDigest();

        expect(createPact.called).to.equal(false);
        expect((Store.pacts.expire as any).calledWith(ENDED_PACT)).to.equal(true);
        expect(counters.pactsSupersededExpired).to.equal(1);
        expect(queue.calls.filter((call) => call.type === 'pact-ended')).to.have.length(0);
        expect(queue.calls.filter((call) => call.type === 'pact-auto-continued')).to.have.length(0);
    });

    it('on a re-run after an expiry that did not persist, ends the old pact quietly', async () => {
        // Run 1 built the successor and announced it; its expire() failed, so the old pact is
        // swept again. Its members are in cycle 2: no pactEnded, and nothing created twice.
        (Store.pacts.getLatestRenewalOf as any).resolves({ id: NEXT_PACT, status: 'active' });

        await runDigest();

        expect(createPact.called).to.equal(false);
        expect((Store.pacts.expire as any).calledWith(ENDED_PACT)).to.equal(true);
        expect(queue.calls.filter((call) => call.type === 'pact-ended')).to.have.length(0);
    });

    it('rolls back a half-built successor and ends the pact as before when seating members fails', async () => {
        createMembers.rejects(new Error('insert failed'));
        const deletePact = sinon.stub(Store.pacts, 'delete').resolves({ id: NEXT_PACT } as any);

        const counters = await runDigest();

        expect(deletePact.calledWith(NEXT_PACT, MEMBER_A)).to.equal(true);
        expect(counters.pactsAutoContinued).to.equal(0);
        // With the successor gone, the renew offer in pactEnded is one renewPact will honour.
        expect(queue.calls.filter((call) => call.type === 'pact-ended')).to.have.length(3);
    });

    it('rolls back the successor when activating it fails', async () => {
        activatePact.rejects(new Error('update failed'));
        const deletePact = sinon.stub(Store.pacts, 'delete').resolves({ id: NEXT_PACT } as any);

        await runDigest();

        expect(deletePact.calledWith(NEXT_PACT, MEMBER_A)).to.equal(true);
        expect(queue.calls.filter((call) => call.type === 'pact-auto-continued')).to.have.length(0);
    });

    it('does not continue a pact with only one active member left', async () => {
        (Store.pactMembers.getByPactId as any).resolves([{ userId: MEMBER_A, status: 'active' }, { userId: MEMBER_B, status: 'left' }]);

        await runDigest();

        expect(createPact.called).to.equal(false);
    });

    it('can be switched off', async () => {
        process.env.HABIT_PACT_AUTO_CONTINUE_ENABLED = 'false';

        await runDigest();

        expect(createPact.called).to.equal(false);
    });

    it('reads check-ins over the final seven days of the cycle', async () => {
        await runDigest();

        const [, goalId, start, end] = completedCount.firstCall.args;
        expect(goalId).to.equal(HABIT_GOAL_ID);
        expect(end).to.equal(normalizeDateString(endDate));
        expect(start).to.equal(normalizeDateString(new Date(endDate.getTime() - 7 * 24 * 60 * 60 * 1000)));
    });
});
