import { expect } from 'chai';
import sinon from 'sinon';
import { HABITS_FREE_HABIT_LIMIT, HABITS_FREE_HABIT_STARTS_PER_WINDOW, PushNotifications } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { renewPact } from '../../src/handlers/pacts';
import * as dispatchPactInvitationModule from '../../src/utilities/dispatchPactInvitation';
import * as sendEmailAndOrPushModule from '../../src/utilities/sendEmailAndOrPushNotification';
import { isPactRenewable, selectRenewalInvitees } from '../../src/utilities/pactHelpers';

/**
 * Pact renewal — the fixed-cycle restart (docs/WORK_IN_PROGRESS.md § 2.6.3).
 *
 * The RCT meta-analysis behind this work measured a Hedges' g of 0.42 that
 * decayed to 0.15 at 12–24 week follow-up: gamified effects are real and they
 * fade, so the intervention has to be renewed on a cycle. Pacts already had the
 * cycle; nothing closed it.
 *
 * Three properties carry the whole feature, and each fails silently if broken:
 *
 *   1. The streak survives. `habits.streaks` is keyed (userId, habitGoalId) and
 *      never on pactId, so a renewal that touched it would take the user's
 *      strongest reason to keep going away on a day they did nothing wrong.
 *   2. Exactly one live pact per habit. Two parallel pacts on one goal get the
 *      check-in path crediting the same check-in twice.
 *   3. Partners are re-invited, not re-enrolled. A pact is a mutual commitment
 *      for a fixed number of days; one member tapping renew must not sign the
 *      others up for another 30.
 *
 * The eligibility and carry-over rules are exercised directly through the pure
 * helpers the handler uses, and the handler itself is driven against stubbed
 * stores so the assertions cover the code that actually runs.
 */

const RENEWER = 'aaaaaaaa-0000-4000-8000-00000000000a';
const PARTNER = 'bbbbbbbb-0000-4000-8000-00000000000b';
const SECOND_PARTNER = 'cccccccc-0000-4000-8000-00000000000c';
const PACT_ID = 'pact-1';
const HABIT_GOAL_ID = 'habit-goal-1';

const DAY_MS = 24 * 60 * 60 * 1000;
const yesterday = () => new Date(Date.now() - DAY_MS);
const tomorrow = () => new Date(Date.now() + DAY_MS);
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS);

describe('Pact renewal — eligibility', () => {
    it('allows renewing a completed or expired pact', () => {
        expect(isPactRenewable({ status: 'completed', endDate: yesterday() })).to.equal(true);
        expect(isPactRenewable({ status: 'expired', endDate: yesterday() })).to.equal(true);
    });

    // The sweep runs nightly. A user who finishes a pact and opens the app the
    // same evening must not be told their finished pact is "still running".
    it('allows renewing an active pact whose window has already passed', () => {
        expect(isPactRenewable({ status: 'active', endDate: yesterday() })).to.equal(true);
    });

    it('refuses to renew a pact that is still running', () => {
        expect(isPactRenewable({ status: 'active', endDate: tomorrow() })).to.equal(false);
    });

    // The `pactExpiring` push's Renew button. 0 of 14 expired pacts were renewed while the only
    // offer arrived after the cycle had closed; the warning three days earlier is when the habit
    // is still live. Only the renew handler opts in.
    it('allows an early renewal inside the final days, and only when asked for', () => {
        expect(isPactRenewable({ status: 'active', endDate: inDays(2) }, { allowEarly: true })).to.equal(true);
        expect(isPactRenewable({ status: 'active', endDate: inDays(2.9) }, { allowEarly: true })).to.equal(true);
        expect(isPactRenewable({ status: 'active', endDate: inDays(10) }, { allowEarly: true })).to.equal(false);
        expect(isPactRenewable({ status: 'active', endDate: null }, { allowEarly: true })).to.equal(false);
        expect(isPactRenewable({ status: 'pending', endDate: inDays(1) }, { allowEarly: true })).to.equal(false);
        expect(isPactRenewable({ status: 'active', endDate: inDays(2) })).to.equal(false);
    });

    it('refuses to renew a pending or abandoned pact', () => {
        expect(isPactRenewable({ status: 'pending', endDate: null })).to.equal(false);
        expect(isPactRenewable({ status: 'abandoned', endDate: yesterday() })).to.equal(false);
    });

    it('refuses to renew nothing', () => {
        expect(isPactRenewable(null)).to.equal(false);
        expect(isPactRenewable(undefined)).to.equal(false);
    });
});

describe('Pact renewal — who carries over', () => {
    it('carries over the members who were actually in the last cycle', () => {
        const invitees = selectRenewalInvitees([
            { userId: RENEWER, status: 'active' },
            { userId: PARTNER, status: 'active' },
            { userId: SECOND_PARTNER, status: 'completed' },
        ], RENEWER);
        expect(invitees).to.deep.equal([PARTNER, SECOND_PARTNER]);
    });

    // Re-inviting these would turn a renewal into a fresh round of asking
    // people who already said no, or who never answered the first time.
    it('leaves behind members who left, were removed, or never accepted', () => {
        const invitees = selectRenewalInvitees([
            { userId: PARTNER, status: 'left' },
            { userId: SECOND_PARTNER, status: 'removed' },
            { userId: 'dddddddd-0000-4000-8000-00000000000d', status: 'pending' },
        ], RENEWER);
        expect(invitees).to.deep.equal([]);
    });

    it('never invites the renewer, who joins as the new creator', () => {
        const invitees = selectRenewalInvitees([{ userId: RENEWER, status: 'active' }], RENEWER);
        expect(invitees).to.deep.equal([]);
    });

    it('dedupes a user appearing twice in the member list', () => {
        const invitees = selectRenewalInvitees([
            { userId: PARTNER, status: 'active' },
            { userId: PARTNER, status: 'completed' },
        ], RENEWER);
        expect(invitees).to.deep.equal([PARTNER]);
    });
});

describe('Pact renewal — handler', () => {
    let createdPact: any;
    let createdMembers: any[];
    let bulkMembers: any[];

    const buildRes = () => {
        const captured: { statusCode?: number; body?: any } = {};
        return {
            captured,
            res: {
                status: (statusCode: number) => {
                    captured.statusCode = statusCode;
                    return { send: (payload: any) => { captured.body = payload; return payload; } };
                },
            } as any,
        };
    };

    const stubStores = ({
        pact,
        members,
        livePacts = [],
        existingRenewal = undefined,
    }: { pact: any; members: any[]; livePacts?: any[]; existingRenewal?: any }) => {
        sinon.stub(Store.pacts, 'getById').resolves(pact);
        sinon.stub(Store.pactMembers, 'getByPactId')
            .onFirstCall().resolves(members)
            .onSecondCall()
            .resolves(members);
        sinon.stub(Store.pacts, 'getLatestRenewalOf').resolves(existingRenewal);
        sinon.stub(Store.pacts, 'getUnfinishedByUserAndHabitGoal').resolves(livePacts as any);
        sinon.stub(Store.habitGoals, 'getById').resolves({ id: HABIT_GOAL_ID, name: 'Morning run' } as any);
        sinon.stub(Store.habitGoals, 'incrementUsageCount').resolves({} as any);
        sinon.stub(Store.pacts, 'create').callsFake((params: any) => {
            createdPact = { id: 'pact-2', status: 'pending', ...params };
            return Promise.resolve(createdPact);
        });
        sinon.stub(Store.pacts, 'activate').callsFake(() => {
            createdPact = { ...createdPact, status: 'active' };
            return Promise.resolve(createdPact);
        });
        sinon.stub(Store.pacts, 'expire').resolves({} as any);
        sinon.stub(Store.pactMembers, 'create').callsFake((params: any) => {
            createdMembers.push(params);
            return Promise.resolve({ id: `member-${createdMembers.length}`, ...params });
        });
        sinon.stub(Store.pactMembers, 'createBulk').callsFake((rows: any[]) => {
            bulkMembers = rows;
            return Promise.resolve(rows.map((row, i) => ({ id: `bulk-${i}`, ...row })));
        });
        sinon.stub(Store.userHabits, 'getOrCreate').resolves({} as any);
        sinon.stub(Store.userHabits, 'reviveArchivedByHabit').resolves(undefined);
        sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves({ status: 'active' } as any);
        sinon.stub(Store.users, 'findUser').resolves([] as any);
        sinon.stub(Store.notifications, 'createNotification').resolves([] as any);
    };

    const endedPact = (overrides: any = {}) => ({
        id: PACT_ID,
        creatorUserId: RENEWER,
        partnerUserId: PARTNER,
        habitGoalId: HABIT_GOAL_ID,
        pactType: 'accountability',
        status: 'expired',
        durationDays: 30,
        endDate: yesterday(),
        consequenceType: null,
        consequenceDetails: null,
        ...overrides,
    });

    const run = async (pactId = PACT_ID, body: any = {}) => {
        const { captured, res } = buildRes();
        await renewPact({
            headers: { 'x-userid': RENEWER, 'x-localecode': 'en-us', 'x-brand-variation': 'habits' },
            params: { id: pactId },
            body,
        } as any, res, (() => undefined) as any);
        return captured;
    };

    beforeEach(() => {
        createdPact = undefined;
        createdMembers = [];
        bulkMembers = [];
    });

    afterEach(() => {
        sinon.restore();
    });

    it('creates a new pact on the same habit goal and never touches the streak', async () => {
        // Every way the streak row could be moved or ended. The renewal must
        // reach for none of them: the streak is keyed (userId, habitGoalId), so
        // carrying across the cycle boundary is what happens when nothing acts.
        const streakWrites = [
            sinon.stub(Store.streaks, 'resetStreak').resolves({} as any),
            sinon.stub(Store.streaks, 'update').resolves({} as any),
            sinon.stub(Store.streaks, 'deactivate').resolves({} as any),
        ];
        stubStores({
            pact: endedPact(),
            members: [
                { userId: RENEWER, status: 'active', role: 'creator' },
                { userId: PARTNER, status: 'active', role: 'partner' },
            ],
        });

        const { statusCode } = await run();

        expect(statusCode).to.equal(201);
        expect(createdPact.habitGoalId).to.equal(HABIT_GOAL_ID);
        expect(createdPact.creatorUserId).to.equal(RENEWER);
        // Inherits the length of the cycle being renewed.
        expect(createdPact.durationDays).to.equal(30);
        streakWrites.forEach((write) => expect(write.called).to.equal(false));
    });

    it('re-invites the previous partner as pending rather than re-enrolling them', async () => {
        stubStores({
            pact: endedPact(),
            members: [
                { userId: RENEWER, status: 'active', role: 'creator' },
                { userId: PARTNER, status: 'active', role: 'partner' },
            ],
        });

        await run();

        expect(createdMembers).to.have.length(1);
        expect(createdMembers[0]).to.include({ userId: RENEWER, role: 'creator', status: 'active' });
        expect(bulkMembers).to.have.length(1);
        expect(bulkMembers[0]).to.include({ userId: PARTNER, role: 'partner', status: 'pending' });
        // Pending invites mean the pact activates on the first acceptance, the
        // same path every other pact follows.
        expect(createdPact.status).to.equal('pending');
    });

    // The push alone never reached the in-app notification list, so a partner already signed in
    // had nothing there to act on.
    it('writes an in-app pact invitation for each re-invited partner', async () => {
        stubStores({
            pact: endedPact(),
            members: [
                { userId: RENEWER, status: 'active', role: 'creator' },
                { userId: PARTNER, status: 'active', role: 'partner' },
            ],
        });

        await run();

        const createNotification = Store.notifications.createNotification as sinon.SinonStub;
        expect(createNotification.callCount).to.equal(1);
        const [brand, params] = createNotification.firstCall.args;
        expect(brand).to.equal('habits');
        expect(params).to.include({
            userId: PARTNER,
            type: 'PACT_INVITATION',
            associationId: 'pact-2',
            messageLocaleKey: 'notifications.pactInvitation',
        });
        expect(params.messageParams).to.include({ habitName: 'Morning run', userId: RENEWER });
    });

    // The push renders "{userName} invited you to do {habitName} together", and its Accept button
    // accepts `pactId`. The invite sends used to pass neither: the body read "invited you to do
    // together" and Accept could only fall back to the pending tab.
    it('sends the invitation push with the pact and habit it is about', async () => {
        stubStores({
            pact: endedPact(),
            members: [
                { userId: RENEWER, status: 'active', role: 'creator' },
                { userId: PARTNER, status: 'active', role: 'partner' },
            ],
        });
        sinon.stub(dispatchPactInvitationModule, 'dispatchPactInvitation').resolves({ isOnBrand: true });
        const push = sinon.stub(sendEmailAndOrPushModule, 'default').resolves({} as any);

        await run();
        // The push is fire-and-forget behind the dispatch promise.
        await new Promise((resolve) => { setImmediate(resolve); });

        expect(push.callCount).to.equal(1);
        expect(push.firstCall.args[2]).to.include({
            toUserId: PARTNER,
            type: PushNotifications.Types.pactInvitation,
            pactId: 'pact-2',
            habitName: 'Morning run',
        });
        // `findUser` resolves no row here, so the inviter is named by the fallback, never blank.
        expect(push.firstCall.args[2].fromUser).to.deep.equal({ id: RENEWER, userName: 'Your partner' });
    });

    // The brand-scoped insert throws synchronously on a missing or unknown brand. Left uncaught,
    // that turned a renewal whose pact already existed into a 500.
    it('still renews when writing the in-app invitation throws synchronously', async () => {
        stubStores({
            pact: endedPact(),
            members: [
                { userId: RENEWER, status: 'active', role: 'creator' },
                { userId: PARTNER, status: 'active', role: 'partner' },
            ],
        });
        (Store.notifications.createNotification as sinon.SinonStub).throws(new Error('missing brand context'));

        const { statusCode } = await run();

        expect(statusCode).to.equal(201);
        expect(bulkMembers).to.have.length(1);
    });

    it('activates immediately when nobody is left to accept', async () => {
        stubStores({
            pact: endedPact({ partnerUserId: null }),
            members: [{ userId: RENEWER, status: 'active', role: 'creator' }],
        });

        await run();

        expect(bulkMembers).to.have.length(0);
        // Otherwise it would sit pending forever with no acceptance coming.
        expect(createdPact.status).to.equal('active');
    });

    it('refuses when the user already has a live pact for that habit', async () => {
        stubStores({
            pact: endedPact(),
            members: [{ userId: RENEWER, status: 'active', role: 'creator' }],
            livePacts: [{ id: 'pact-live' }],
        });

        const { statusCode } = await run();

        expect(statusCode).to.equal(409);
        expect(createdPact).to.equal(undefined);
    });

    it('refuses to renew a pact that is still running', async () => {
        stubStores({
            pact: endedPact({ status: 'active', endDate: inDays(10) }),
            members: [{ userId: RENEWER, status: 'active', role: 'creator' }],
        });

        const { statusCode } = await run();

        expect(statusCode).to.equal(409);
        expect(createdPact).to.equal(undefined);
    });

    it('renews early from the expiring warning, closing the current cycle', async () => {
        stubStores({
            pact: endedPact({ status: 'active', endDate: inDays(2) }),
            members: [{ userId: RENEWER, status: 'active', role: 'creator' }],
        });

        const { statusCode } = await run();

        expect(statusCode).to.equal(201);
        expect(createdPact.renewedFromPactId).to.equal(PACT_ID);
        expect((Store.pacts.expire as any).calledWith(PACT_ID)).to.equal(true);
    });

    it('refuses a renewal from someone who was never in the pact', async () => {
        stubStores({
            pact: endedPact({ creatorUserId: PARTNER, partnerUserId: SECOND_PARTNER }),
            members: [
                { userId: PARTNER, status: 'active', role: 'creator' },
                { userId: SECOND_PARTNER, status: 'active', role: 'partner' },
            ],
        });

        const { statusCode } = await run();

        expect(statusCode).to.equal(403);
        expect(createdPact).to.equal(undefined);
    });

    it('404s on a pact that does not exist', async () => {
        sinon.stub(Store.pacts, 'getById').resolves(undefined as any);

        const { statusCode } = await run('missing');

        expect(statusCode).to.equal(404);
    });

    // The new pact exists before the old one is closed: a failure closing the
    // old cycle must never leave the user with neither an old pact nor a new one.
    it('closes out an active-but-past-due pact it renewed', async () => {
        stubStores({
            pact: endedPact({ status: 'active', endDate: yesterday() }),
            members: [{ userId: RENEWER, status: 'active', role: 'creator' }],
        });

        await run();

        expect((Store.pacts.expire as any).calledWith(PACT_ID)).to.equal(true);
        expect(createdPact).to.not.equal(undefined);
    });

    // The live-pact guard reads `getUnfinishedByUserAndHabitGoal`, which filters on
    // status alone — so a past-due pact the nightly sweep has not reached yet
    // comes back as "active", including the one being renewed. Counting it made
    // renewing before the sweep return 409, killing the exact same-evening path
    // isPactRenewable was written to allow.
    it('renews a past-due pact the nightly sweep has not closed yet', async () => {
        const pastDue = endedPact({ status: 'active', endDate: yesterday() });
        stubStores({
            pact: pastDue,
            members: [{ userId: RENEWER, status: 'active', role: 'creator' }],
            // What the real store returns here: the pact being renewed itself.
            livePacts: [pastDue],
        });

        const { statusCode } = await run();

        expect(statusCode).to.equal(201);
        expect(createdPact).to.not.equal(undefined);
    });

    it('still refuses when another cycle on that habit is genuinely running', async () => {
        stubStores({
            pact: endedPact(),
            members: [{ userId: RENEWER, status: 'active', role: 'creator' }],
            livePacts: [{ id: 'pact-live', status: 'active', endDate: tomorrow() }],
        });

        const { statusCode } = await run();

        expect(statusCode).to.equal(409);
        expect(createdPact).to.equal(undefined);
    });

    it('takes a caller-supplied duration over the previous cycle length', async () => {
        stubStores({
            pact: endedPact({ durationDays: 30 }),
            members: [{ userId: RENEWER, status: 'active', role: 'creator' }],
        });

        await run(PACT_ID, { durationDays: 90 });

        expect(createdPact.durationDays).to.equal(90);
    });

    it('rejects a duration the pact rules do not allow', async () => {
        stubStores({
            pact: endedPact(),
            members: [{ userId: RENEWER, status: 'active', role: 'creator' }],
        });

        const { statusCode } = await run(PACT_ID, { durationDays: 17 });

        expect(statusCode).to.equal(400);
        expect(createdPact).to.equal(undefined);
    });

    it('records which cycle the renewal continues, and how many cycles deep it is', async () => {
        stubStores({
            pact: endedPact({ renewalCycleNumber: 2 }),
            members: [{ userId: RENEWER, status: 'active', role: 'creator' }],
        });

        await run();

        // Without this edge nothing distinguishes "two pacts on one habit" from
        // "one habit, third cycle", and the list renders both — which is what the
        // duplicate-pact reports were seeing.
        expect(createdPact.renewedFromPactId).to.equal(PACT_ID);
        expect(createdPact.renewalCycleNumber).to.equal(3);
    });

    it('counts a legacy pact with no recorded cycle number as the first one', async () => {
        stubStores({
            pact: endedPact(),
            members: [{ userId: RENEWER, status: 'active', role: 'creator' }],
        });

        await run();

        expect(createdPact.renewalCycleNumber).to.equal(2);
    });
});

/**
 * The duplicate-pact bug, and why the live-cycle guard could not catch it.
 *
 * A renewal that has partners is created `pending` and only becomes `active` on the first
 * acceptance. The guard read `status = 'active'`, so a pending renewal was invisible to it —
 * while the ended pact kept its re-commit CTA, because `isPactRenewable` still says yes.
 * Every further tap therefore created another parallel pending cycle on the same habit goal:
 * one tap per apparent duplicate in the list, with no error to hint at it.
 *
 * Two independent things close it, and the tests below hold both. Either alone would do on a
 * good day; the pair is what survives a stale client and a second member tapping at the same
 * moment.
 */
describe('Pact renewal — a second tap does not make a second pact', () => {
    let created: any;

    const buildRes = () => {
        const captured: { statusCode?: number; body?: any } = {};
        return {
            captured,
            res: {
                status: (statusCode: number) => {
                    captured.statusCode = statusCode;
                    return { send: (payload: any) => { captured.body = payload; return payload; } };
                },
            } as any,
        };
    };

    const endedPact = (overrides: any = {}) => ({
        id: PACT_ID,
        creatorUserId: RENEWER,
        partnerUserId: PARTNER,
        habitGoalId: HABIT_GOAL_ID,
        pactType: 'accountability',
        status: 'expired',
        durationDays: 30,
        endDate: yesterday(),
        ...overrides,
    });

    const run = async () => {
        const { captured, res } = buildRes();
        await renewPact({
            headers: { 'x-userid': RENEWER, 'x-localecode': 'en-us', 'x-brand-variation': 'habits' },
            params: { id: PACT_ID },
            body: {},
        } as any, res, (() => undefined) as any);
        return captured;
    };

    beforeEach(() => {
        created = undefined;
        sinon.stub(Store.pacts, 'getById').resolves(endedPact());
        sinon.stub(Store.pactMembers, 'getByPactId').resolves([
            { userId: RENEWER, status: 'active', role: 'creator' },
            { userId: PARTNER, status: 'active', role: 'partner' },
        ] as any);
        sinon.stub(Store.habitGoals, 'getById').resolves({ id: HABIT_GOAL_ID, name: 'Morning run' } as any);
        sinon.stub(Store.habitGoals, 'incrementUsageCount').resolves({} as any);
        sinon.stub(Store.pacts, 'create').callsFake((params: any) => {
            created = { id: 'pact-2', status: 'pending', ...params };
            return Promise.resolve(created);
        });
        sinon.stub(Store.pacts, 'activate').resolves({} as any);
        sinon.stub(Store.pacts, 'expire').resolves({} as any);
        sinon.stub(Store.pactMembers, 'create').resolves({ id: 'member-1' } as any);
        sinon.stub(Store.pactMembers, 'createBulk').callsFake(
            (rows: any[]) => Promise.resolve(rows.map((row, i) => ({ id: `bulk-${i}`, ...row }))),
        );
        sinon.stub(Store.userHabits, 'getOrCreate').resolves({} as any);
        sinon.stub(Store.userHabits, 'reviveArchivedByHabit').resolves(undefined);
        sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves({ status: 'active' } as any);
        sinon.stub(Store.users, 'findUser').resolves([] as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    // The primary fix. 200 rather than 409 because from the user's side the intent already
    // succeeded — they wanted another cycle on this habit and there is one. An error toast
    // here would be the app apologising for having done what was asked.
    it('answers 200 with the existing renewal instead of creating another', async () => {
        const alreadyRenewed = {
            id: 'pact-2',
            status: 'pending',
            habitGoalId: HABIT_GOAL_ID,
            renewedFromPactId: PACT_ID,
            renewalCycleNumber: 2,
        };
        sinon.stub(Store.pacts, 'getLatestRenewalOf').resolves(alreadyRenewed as any);
        sinon.stub(Store.pacts, 'getUnfinishedByUserAndHabitGoal').resolves([] as any);

        const { statusCode, body } = await run();

        expect(statusCode).to.equal(200);
        expect(body.id).to.equal('pact-2');
        expect((Store.pacts.create as any).called).to.equal(false);
        expect(created).to.equal(undefined);
    });

    // Both partners get the Renew button. Whoever taps second is a pending invitee of the first
    // one's renewal, and handing it back unchanged left them pending — the pair had both said
    // "renew" and the cycle still sat waiting for an invite to be accepted somewhere else.
    it('accepts the seat when the second partner taps renew', async () => {
        const pendingRenewal = {
            id: 'pact-2',
            status: 'pending',
            creatorUserId: PARTNER,
            habitGoalId: HABIT_GOAL_ID,
            renewedFromPactId: PACT_ID,
        };
        sinon.stub(Store.pacts, 'getLatestRenewalOf').resolves(pendingRenewal as any);
        sinon.stub(Store.pacts, 'getUnfinishedByUserAndHabitGoal').resolves([] as any);
        (Store.pactMembers.getByPactId as sinon.SinonStub).callsFake((pactId: string) => Promise.resolve(pactId === 'pact-2'
            ? [
                { userId: PARTNER, status: 'active', role: 'creator' },
                { userId: RENEWER, status: 'pending', role: 'partner' },
            ]
            : [
                { userId: RENEWER, status: 'active', role: 'creator' },
                { userId: PARTNER, status: 'active', role: 'partner' },
            ]) as any);
        (Store.pacts.activate as sinon.SinonStub).resolves({ ...pendingRenewal, status: 'active' } as any);
        const memberActivate = sinon.stub(Store.pactMembers, 'activate').resolves({} as any);
        sinon.stub(Store.streaks, 'getOrCreate').resolves({} as any);
        sinon.stub(Store.pactJoinRequests, 'getAwaitingCapacityByPactAndRequester').resolves(undefined);
        sinon.stub(Store.userConnections, 'getUserConnections').resolves([] as any);
        sinon.stub(Store.userConnections, 'createUserConnection').resolves([] as any);

        const { statusCode, body } = await run();

        expect(statusCode).to.equal(200);
        expect(body.status).to.equal('active');
        expect(memberActivate.calledWith('pact-2', RENEWER)).to.equal(true);
        expect(created).to.equal(undefined);
    });

    it('hands back an existing renewal untouched when the tapper already holds a seat in it', async () => {
        const activeRenewal = {
            id: 'pact-2', status: 'active', creatorUserId: RENEWER, habitGoalId: HABIT_GOAL_ID, renewedFromPactId: PACT_ID,
        };
        sinon.stub(Store.pacts, 'getLatestRenewalOf').resolves(activeRenewal as any);
        sinon.stub(Store.pacts, 'getUnfinishedByUserAndHabitGoal').resolves([] as any);
        const memberActivate = sinon.stub(Store.pactMembers, 'activate').resolves({} as any);

        const { statusCode } = await run();

        expect(statusCode).to.equal(200);
        expect(memberActivate.called).to.equal(false);
    });

    // The second line of defence, for the case the successor lookup cannot see: another
    // pact on the same habit goal that is not a renewal of this one. `pending` counts as
    // in-flight here even though the check-in credit path must never count it.
    it('refuses when a pending cycle on that habit is already in flight', async () => {
        sinon.stub(Store.pacts, 'getLatestRenewalOf').resolves(undefined);
        sinon.stub(Store.pacts, 'getUnfinishedByUserAndHabitGoal').resolves([
            { id: 'pact-other', status: 'pending', endDate: null },
        ] as any);

        const { statusCode } = await run();

        expect(statusCode).to.equal(409);
        expect(created).to.equal(undefined);
    });

    // A declined 1:1 renewal is `abandoned`, which `getLatestRenewalOf` skips — the cycle it
    // continued has to become re-committable again, or a partner's decline would strand the
    // habit with no way forward.
    it('lets a pact whose renewal was declined be re-committed again', async () => {
        sinon.stub(Store.pacts, 'getLatestRenewalOf').resolves(undefined);
        sinon.stub(Store.pacts, 'getUnfinishedByUserAndHabitGoal').resolves([] as any);

        const { statusCode } = await run();

        expect(statusCode).to.equal(201);
        expect(created.renewedFromPactId).to.equal(PACT_ID);
    });
});

/**
 * Renewing brings an archived habit back (#3739). Before, it stayed archived: a running pact with no
 * reminders and no place on the dashboard. Bringing it back takes a slot, so it is gated like a restore.
 */
describe('Pact renewal — a habit the renewer had archived', () => {
    let createPactRow: sinon.SinonStub;
    let revive: sinon.SinonStub;
    let countActive: sinon.SinonStub;
    let memberActivate: sinon.SinonStub;
    let getRenewal: sinon.SinonStub;
    let getMembers: sinon.SinonStub;
    let getTracking: sinon.SinonStub;

    const run = async () => {
        const captured: { statusCode?: number; body?: any } = {};
        await renewPact({
            headers: { 'x-userid': RENEWER, 'x-localecode': 'en-us', 'x-brand-variation': 'habits' },
            params: { id: PACT_ID },
            body: {},
        } as any, {
            status: (statusCode: number) => {
                captured.statusCode = statusCode;
                return { send: (payload: any) => { captured.body = payload; return payload; } };
            },
        } as any, (() => undefined) as any);
        return captured;
    };

    beforeEach(() => {
        getTracking = sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves({ status: 'archived' } as any);
        countActive = sinon.stub(Store.userHabits, 'countActiveByUser').resolves(HABITS_FREE_HABIT_LIMIT);
        // At the start limit throughout: bringing a habit back is not a new start.
        sinon.stub(Store.userHabits, 'countStartedSinceByUser').resolves(HABITS_FREE_HABIT_STARTS_PER_WINDOW);
        sinon.stub(Store.userHabits, 'getOrCreate').resolves({} as any);
        revive = sinon.stub(Store.userHabits, 'reviveArchivedByHabit').resolves({} as any);
        sinon.stub(Store.users, 'findUser').resolves([{ accessLevels: [] }] as any);
        sinon.stub(Store.pacts, 'getById').resolves({
            id: PACT_ID,
            creatorUserId: RENEWER,
            partnerUserId: PARTNER,
            habitGoalId: HABIT_GOAL_ID,
            pactType: 'accountability',
            status: 'expired',
            durationDays: 30,
            endDate: yesterday(),
        } as any);
        getMembers = sinon.stub(Store.pactMembers, 'getByPactId').resolves([{ userId: RENEWER, status: 'active', role: 'creator' }] as any);
        getRenewal = sinon.stub(Store.pacts, 'getLatestRenewalOf').resolves(undefined);
        sinon.stub(Store.pacts, 'getUnfinishedByUserAndHabitGoal').resolves([] as any);
        sinon.stub(Store.habitGoals, 'getById').resolves({ id: HABIT_GOAL_ID, name: 'Morning run' } as any);
        sinon.stub(Store.habitGoals, 'incrementUsageCount').resolves({} as any);
        createPactRow = sinon.stub(Store.pacts, 'create').resolves({ id: 'pact-2', status: 'pending', habitGoalId: HABIT_GOAL_ID } as any);
        sinon.stub(Store.pacts, 'activate').resolves({ id: 'pact-2', status: 'active' } as any);
        sinon.stub(Store.pactMembers, 'create').resolves({ id: 'member-1' } as any);
        memberActivate = sinon.stub(Store.pactMembers, 'activate').resolves({} as any);
        sinon.stub(Store.pactJoinRequests, 'getAwaitingCapacityByPactAndRequester').resolves(undefined);
        sinon.stub(Store.streaks, 'getOrCreate').resolves({} as any);
        sinon.stub(Store.userConnections, 'getUserConnections').resolves([] as any);
        sinon.stub(Store.userConnections, 'createUserConnection').resolves([] as any);
        sinon.stub(sendEmailAndOrPushModule, 'default').resolves(undefined as any);
    });

    afterEach(() => sinon.restore());

    it('brings the habit back when there is a free slot', async () => {
        countActive.resolves(HABITS_FREE_HABIT_LIMIT - 1);

        expect((await run()).statusCode).to.equal(201);
        expect(revive.calledOnceWithExactly(RENEWER, HABIT_GOAL_ID)).to.equal(true);
    });

    it('answers 402 with a message for the person, and creates nothing, when there is none', async () => {
        const { statusCode, body } = await run();

        expect(statusCode).to.equal(402);
        expect(body).to.include({ error: 'habit-limit-reached', upgradeRequired: true });
        expect(body.message).to.be.a('string').and.not.equal('');
        expect(createPactRow.called).to.equal(false);
        expect(revive.called).to.equal(false);
    });

    it('never gates a habit that is still tracked', async () => {
        getTracking.resolves({ status: 'active' } as any);
        countActive.resolves(HABITS_FREE_HABIT_LIMIT + 5);

        expect((await run()).statusCode).to.equal(201);
    });

    describe('when a partner already renewed, so the tap accepts their cycle', () => {
        beforeEach(() => {
            getRenewal.resolves({
                id: 'pact-2', status: 'pending', creatorUserId: PARTNER, habitGoalId: HABIT_GOAL_ID, renewedFromPactId: PACT_ID,
            } as any);
            getMembers.withArgs('pact-2').resolves([
                { userId: PARTNER, status: 'active', role: 'creator' },
                { userId: RENEWER, status: 'pending', role: 'partner' },
            ] as any);
        });

        it('gives them the guest seat, as accepting the invite would', async () => {
            expect((await run()).statusCode).to.equal(200);
            expect(revive.calledWith(RENEWER, HABIT_GOAL_ID)).to.equal(true);
        });

        it('leaves the invite pending past the guest seat', async () => {
            countActive.resolves(HABITS_FREE_HABIT_LIMIT + 1);

            expect((await run()).statusCode).to.equal(402);
            expect(memberActivate.called).to.equal(false);
        });
    });
    describe('when they are already in the next cycle', () => {
        beforeEach(() => {
            getRenewal.resolves({
                id: 'pact-2', status: 'active', creatorUserId: RENEWER, habitGoalId: HABIT_GOAL_ID, renewedFromPactId: PACT_ID,
            } as any);
            getMembers.withArgs('pact-2').resolves([{ userId: RENEWER, status: 'active', role: 'creator' }] as any);
        });

        it('brings the habit back when there is a free slot', async () => {
            countActive.resolves(HABITS_FREE_HABIT_LIMIT - 1);

            expect((await run()).statusCode).to.equal(200);
            expect(revive.calledOnceWithExactly(RENEWER, HABIT_GOAL_ID)).to.equal(true);
        });

        it('answers 402 rather than a false success when there is none', async () => {
            expect((await run()).statusCode).to.equal(402);
            expect(revive.called).to.equal(false);
        });
    });
});
