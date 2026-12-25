import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels, PushNotifications } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import translate from '../../src/utilities/translator';
import * as pushModule from '../../src/utilities/sendEmailAndOrPushNotification';
import { cancelBuddyRequest, findPactBuddy, getMyBuddyRequests } from '../../src/handlers/pactBuddies';
import {
    getBuddyMatchKey,
    getDeadBuddySlotReason,
    isBlockedEitherWay,
    MAX_SEARCHING_BUDDY_REQUESTS_PER_USER,
    PACT_BUDDY_IN_FLIGHT_GRACE_MS,
    PACT_BUDDY_MATCH_ATTEMPTS,
    PACT_BUDDY_REQUEST_EXPIRY_DAYS,
} from '../../src/utilities/pactBuddies';

/**
 * Pact buddies: one waiting slot per habit; the next person on the habit is seated in the waiter's
 * pact. The rules are pinned first, then what each path writes.
 */

const WAITER = 'aaaaaaaa-0000-4000-8000-0000000000b1';
const NEWCOMER = 'aaaaaaaa-0000-4000-8000-0000000000b2';
const HABIT_GOAL_ID = 'aaaaaaaa-0000-4000-8000-0000000000a1';
const WAITER_GOAL_ID = 'aaaaaaaa-0000-4000-8000-0000000000a2';
const PACT_ID = 'aaaaaaaa-0000-4000-8000-0000000000e1';
const SLOT_ID = 'aaaaaaaa-0000-4000-8000-0000000000d1';
const DAY_MS = 24 * 60 * 60 * 1000;

describe('pact buddies — rules', () => {
    describe('getBuddyMatchKey', () => {
        it('pairs on the template, so the same habit matches across languages', () => {
            const en = getBuddyMatchKey({ name: 'Read', sourceTemplateKey: 'read' });
            const es = getBuddyMatchKey({ name: 'Leer', sourceTemplateKey: 'read' });
            const template = getBuddyMatchKey({ name: 'Read', templateKey: 'read' });

            expect(en).to.equal('t:read');
            expect(es).to.equal(en);
            expect(template).to.equal(en);
        });

        it('pairs custom habits on their normalized name', () => {
            expect(getBuddyMatchKey({ name: '  Cold   Shower ' })).to.equal('n:cold shower');
            expect(getBuddyMatchKey({ name: 'cold shower' })).to.equal('n:cold shower');
        });

        it('keeps store-review accounts in a key space of their own', () => {
            expect(getBuddyMatchKey({ name: 'Read', sourceTemplateKey: 'read' }, true)).to.equal('test|t:read');
        });

        it('pairs nothing with a goal that has neither a template nor a name', () => {
            expect(getBuddyMatchKey({ name: '   ' })).to.equal(null);
        });
    });

    describe('getDeadBuddySlotReason', () => {
        const now = new Date();
        const slot = (overrides: any = {}) => ({
            request: { userId: WAITER, pactId: PACT_ID, createdAt: new Date(now.getTime() - DAY_MS) },
            pact: { creatorUserId: WAITER, status: 'pending', endDate: new Date(now.getTime() + 20 * DAY_MS) },
            seats: 1,
            waiterIsSoftDeleted: false,
            ...overrides,
        });

        it('accepts a slot that is exactly what the waiter left', () => {
            expect(getDeadBuddySlotReason(slot(), now)).to.equal(null);
        });

        it('lets a claim that is still attaching its pact finish, then calls it dead', () => {
            const fresh = { userId: WAITER, pactId: null, createdAt: new Date(now.getTime() - 1000) };
            const stale = { userId: WAITER, pactId: null, createdAt: new Date(now.getTime() - PACT_BUDDY_IN_FLIGHT_GRACE_MS - 1000) };

            expect(getDeadBuddySlotReason(slot({ request: fresh }), now)).to.equal(null);
            expect(getDeadBuddySlotReason(slot({ request: stale }), now)).to.equal('no-pact');
        });

        it('expires a wait older than the expiry window', () => {
            const old = { userId: WAITER, pactId: PACT_ID, createdAt: new Date(now.getTime() - (PACT_BUDDY_REQUEST_EXPIRY_DAYS + 1) * DAY_MS) };
            expect(getDeadBuddySlotReason(slot({ request: old }), now)).to.equal('too-old');
        });

        it('refuses a slot whose pact somebody joined another way', () => {
            expect(getDeadBuddySlotReason(slot({ seats: 2 }), now)).to.equal('pact-has-others');
            expect(getDeadBuddySlotReason(slot({ pact: { creatorUserId: WAITER, status: 'active' } }), now)).to.equal('pact-not-pending');
        });

        it('refuses a deleted waiter, a deleted pact, and a pact that changed hands', () => {
            expect(getDeadBuddySlotReason(slot({ waiterIsSoftDeleted: true }), now)).to.equal('waiter-deleted');
            expect(getDeadBuddySlotReason(slot({ pact: undefined }), now)).to.equal('pact-gone');
            expect(getDeadBuddySlotReason(slot({ pact: { creatorUserId: NEWCOMER, status: 'pending' } }), now)).to.equal('pact-changed-hands');
        });
    });

    it('treats a block on either side as no pairing', () => {
        expect(isBlockedEitherWay({ id: WAITER, blockedUsers: [NEWCOMER] }, { id: NEWCOMER })).to.equal(true);
        expect(isBlockedEitherWay({ id: WAITER }, { id: NEWCOMER, blockedUsers: [WAITER] })).to.equal(true);
        expect(isBlockedEitherWay({ id: WAITER, blockedUsers: [] }, { id: NEWCOMER, blockedUsers: null })).to.equal(false);
    });
});

const call = async (handler: any, {
    userId = NEWCOMER,
    params = {},
    body = { habitGoalId: HABIT_GOAL_ID },
    accessLevels = [],
}: any = {}) => {
    const captured: { statusCode?: number; body?: any } = {};
    const res = {
        status: (statusCode: number) => {
            captured.statusCode = statusCode;
            return { send: (payload: any) => { captured.body = payload; return payload; } };
        },
    } as any;
    await handler({
        headers: {
            'x-userid': userId,
            'x-username': userId === WAITER ? 'waiter_name' : 'newcomer_name',
            'x-localecode': 'en-us',
            'x-brand-variation': 'habits',
            'x-user-access-levels': JSON.stringify(accessLevels),
        },
        params,
        body,
        query: {},
    } as any, res, (() => undefined) as any);
    return captured;
};

describe('pact buddies — endpoints', () => {
    afterEach(() => sinon.restore());

    describe('POST /habits/pacts/buddies', () => {
        const waitingSlot = (overrides: any = {}) => ({
            id: SLOT_ID,
            userId: WAITER,
            habitGoalId: WAITER_GOAL_ID,
            pactId: PACT_ID,
            matchKey: 't:read',
            status: 'searching',
            createdAt: new Date(Date.now() - DAY_MS),
            ...overrides,
        });
        const waitingPact = (overrides: any = {}) => ({
            id: PACT_ID,
            creatorUserId: WAITER,
            habitGoalId: WAITER_GOAL_ID,
            status: 'pending',
            endDate: null,
            durationDays: 30,
            ...overrides,
        });

        let claimSlot: sinon.SinonStub;
        let claimMatch: sinon.SinonStub;
        let createPact: sinon.SinonStub;
        let createMember: sinon.SinonStub;
        let activatePact: sinon.SinonStub;
        let push: sinon.SinonStub;
        let endSearching: sinon.SinonStub;
        let revive: sinon.SinonStub;

        const stub = ({
            slots = [undefined],
            pact = waitingPact(),
            seats = 1,
            unfinished = [],
            searchingCount = 0,
            activeHabitCount = 0,
            trackedGoalIds = [],
            claimed = true,
            matched = true,
            users = [{ id: NEWCOMER, userName: 'newcomer_name' }, { id: WAITER, userName: 'waiter_name' }],
        }: any = {}) => {
            sinon.stub(Store.habitGoals, 'getByIdForUser').resolves({ id: HABIT_GOAL_ID, name: 'Read', sourceTemplateKey: 'read' });
            sinon.stub(Store.habitGoals, 'getById').resolves({ id: HABIT_GOAL_ID, name: 'Read', sourceTemplateKey: 'read' });
            const getSlot = sinon.stub(Store.pactBuddyRequests, 'getSearchingByMatchKey');
            slots.forEach((slot: any, i: number) => getSlot.onCall(i).resolves(slot));
            getSlot.resolves(slots[slots.length - 1]);
            sinon.stub(Store.pacts, 'getUnfinishedByUserAndHabitGoal').resolves(unfinished);
            sinon.stub(Store.pactBuddyRequests, 'countSearchingByUser').resolves(searchingCount);
            sinon.stub(Store.users, 'findUsers').callsFake(async ({ ids }: any) => users.filter((u: any) => ids.includes(u.id)));
            sinon.stub(Store.users, 'findUser').resolves([{ accessLevels: [], isUnclaimed: true, userName: 'newcomer_name' }] as any);
            sinon.stub(Store.userHabits, 'countActiveByUser').resolves(activeHabitCount);
            sinon.stub(Store.userHabits, 'countStartedSinceByUser').resolves(0);
            sinon.stub(Store.userHabits, 'getByUserAndHabit')
                .callsFake(async (_userId: string, goalId: string) => (trackedGoalIds.includes(goalId) ? { status: 'active' } as any : undefined));
            sinon.stub(Store.pacts, 'getById').resolves(pact);
            sinon.stub(Store.pacts, 'countSeats').resolves(seats);
            sinon.stub(Store.pacts, 'getOpenPacts').resolves([{ id: 'open-1' }, { id: 'open-2' }] as any);

            claimSlot = sinon.stub(Store.pactBuddyRequests, 'claimSlot').resolves(claimed ? {
                id: 'own-slot', userId: NEWCOMER, habitGoalId: HABIT_GOAL_ID, pactId: null, matchKey: 't:read', status: 'searching',
            } as any : undefined);
            sinon.stub(Store.pactBuddyRequests, 'attachPact').callsFake(async (id: string, pactId: string) => ({ id, pactId, status: 'searching' } as any));
            claimMatch = sinon.stub(Store.pactBuddyRequests, 'claimMatch').resolves(matched ? { ...waitingSlot(), status: 'matched' } as any : undefined);
            sinon.stub(Store.pactBuddyRequests, 'createMatched').resolves({ id: 'own-record', status: 'matched' } as any);
            endSearching = sinon.stub(Store.pactBuddyRequests, 'endSearching').resolves({} as any);

            createPact = sinon.stub(Store.pacts, 'create').resolves({ id: 'new-pact', status: 'pending', habitGoalId: HABIT_GOAL_ID } as any);
            createMember = sinon.stub(Store.pactMembers, 'create').resolves({} as any);
            activatePact = sinon.stub(Store.pacts, 'activate').resolves({ ...pact, status: 'active' });
            sinon.stub(Store.pactMembers, 'activate').resolves({} as any);
            sinon.stub(Store.streaks, 'getOrCreate').resolves({} as any);
            sinon.stub(Store.userHabits, 'getOrCreate').resolves({} as any);
            revive = sinon.stub(Store.userHabits, 'reviveArchivedByHabit').resolves(undefined as any);
            sinon.stub(Store.userConnections, 'getUserConnections').rejects(new Error('not under test'));
            push = sinon.stub(pushModule, 'default').resolves(undefined as any);
        };

        it('takes the slot and waits in a pact of its own when nobody is waiting', async () => {
            stub();
            const result = await call(findPactBuddy);

            expect(result.statusCode).to.equal(201);
            expect(result.body.status).to.equal('searching');
            expect(claimSlot.firstCall.args).to.deep.equal([NEWCOMER, HABIT_GOAL_ID, 't:read']);
            expect(createPact.firstCall.args[0]).to.include({ creatorUserId: NEWCOMER, habitGoalId: HABIT_GOAL_ID });
            expect(createPact.firstCall.args[0]).to.not.have.property('isOpen');
            expect(createMember.firstCall.args[0]).to.include({ userId: NEWCOMER, role: 'creator', status: 'active' });
            expect(result.body.buddyRequest.pactId).to.equal('new-pact');
            // Pointed at the related surface: open pacts on the same habit it could join meanwhile.
            expect(result.body.openPactCount).to.equal(2);
            expect(push.called).to.equal(false);
        });

        it('seats the newcomer in the waiter\'s pact and tells the waiter', async () => {
            stub({ slots: [waitingSlot()] });
            const result = await call(findPactBuddy);

            expect(result.statusCode).to.equal(200);
            expect(result.body.status).to.equal('matched');
            expect(result.body.buddy).to.deep.equal({ id: WAITER, userName: 'waiter_name' });
            expect(claimMatch.firstCall.args).to.deep.equal([SLOT_ID, NEWCOMER]);
            expect(createMember.firstCall.args[0]).to.include({ pactId: PACT_ID, userId: NEWCOMER, role: 'partner' });
            expect(activatePact.calledOnceWith(PACT_ID)).to.equal(true);
            expect(createPact.called).to.equal(false);

            const [, , extras] = push.firstCall.args;
            expect(extras).to.include({
                toUserId: WAITER,
                type: PushNotifications.Types.pactJoinApproved,
                pactJoinApprovedReason: 'buddyMatched',
                pactId: PACT_ID,
                habitName: 'Read',
            });
        });

        it('expires a dead slot and takes it, rather than pairing into it', async () => {
            // The pre-check and the first pass both see the dead slot; the second pass finds it gone.
            stub({ slots: [waitingSlot(), waitingSlot(), undefined], seats: 2 });
            const result = await call(findPactBuddy);

            expect(endSearching.firstCall.args).to.deep.equal([SLOT_ID, 'expired']);
            expect(claimMatch.called).to.equal(false);
            expect(result.statusCode).to.equal(201);
            expect(result.body.status).to.equal('searching');
        });

        it('pairs with whoever won the slot when its own claim loses the race', async () => {
            // Pre-check and first pass see nothing, the insert loses, and the second pass finds the winner.
            stub({ slots: [undefined, undefined, waitingSlot()], claimed: false });
            const result = await call(findPactBuddy);

            expect(claimSlot.calledOnce).to.equal(true);
            expect(result.statusCode).to.equal(200);
            expect(result.body.status).to.equal('matched');
        });

        it('answers a second ask on the same habit with the wait already running', async () => {
            stub({ slots: [waitingSlot({ userId: NEWCOMER, habitGoalId: HABIT_GOAL_ID })] });
            const result = await call(findPactBuddy);

            expect(result.statusCode).to.equal(200);
            expect(result.body.status).to.equal('searching');
            expect(claimSlot.called).to.equal(false);
            expect(claimMatch.called).to.equal(false);
        });

        it('never pairs two people when either has blocked the other', async () => {
            stub({
                slots: [waitingSlot()],
                users: [{ id: NEWCOMER, userName: 'newcomer_name' }, { id: WAITER, userName: 'waiter_name', blockedUsers: [NEWCOMER] }],
            });
            const result = await call(findPactBuddy);

            expect(result.statusCode).to.equal(409);
            // Not the retryable "busy": asking again pairs nobody while this waiter holds the slot.
            expect(result.body.reason).to.equal('unavailable');
            expect(result.body.message).to.equal(translate('en-us', 'errorMessages.pacts.buddyUnavailable'));
            expect(claimMatch.called).to.equal(false);
            expect(endSearching.called).to.equal(false);
        });

        it('answers "unavailable" when the caller is already in a pact on the waiter\'s own goal', async () => {
            stub({ slots: [waitingSlot()] });
            (Store.pacts.getUnfinishedByUserAndHabitGoal as any).callsFake(async (_userId: string, goalId: string) => (
                goalId === WAITER_GOAL_ID ? [{ id: 'theirs' }] : []
            ));
            const result = await call(findPactBuddy);

            expect(result.statusCode).to.equal(409);
            expect(result.body.reason).to.equal('unavailable');
            expect(claimMatch.called).to.equal(false);
        });

        it('answers the retryable "busy" when the slot cannot be settled in a few tries', async () => {
            stub({ claimed: false });
            const result = await call(findPactBuddy);

            expect(result.statusCode).to.equal(409);
            expect(result.body.reason).to.equal('busy');
            expect(claimSlot.callCount).to.equal(PACT_BUDDY_MATCH_ATTEMPTS);
        });

        it('refuses someone already in a pact on the habit', async () => {
            stub({ unfinished: [{ id: 'other' }] });
            const result = await call(findPactBuddy);

            expect(result.statusCode).to.equal(400);
            expect(claimSlot.called).to.equal(false);
        });

        it('caps how many habits one person can wait on', async () => {
            stub({ searchingCount: MAX_SEARCHING_BUDDY_REQUESTS_PER_USER });
            const result = await call(findPactBuddy);

            expect(result.statusCode).to.equal(400);
        });

        it('sends someone at the free-tier limit to the paywall before taking anything', async () => {
            stub({ activeHabitCount: 99 });
            const result = await call(findPactBuddy);

            expect(result.statusCode).to.equal(402);
            expect(claimSlot.called).to.equal(false);
            expect(claimMatch.called).to.equal(false);
        });

        it('lets someone at the limit wait for a buddy on a habit they already track', async () => {
            stub({ activeHabitCount: 99, trackedGoalIds: [HABIT_GOAL_ID] });
            const result = await call(findPactBuddy);

            expect(result.statusCode).to.equal(201);
            expect(result.body.status).to.equal('searching');
            expect(revive.calledOnceWithExactly(NEWCOMER, HABIT_GOAL_ID)).to.equal(true);
        });

        it('pairs someone at the limit who already tracks the waiter\'s habit', async () => {
            stub({ activeHabitCount: 99, trackedGoalIds: [WAITER_GOAL_ID], slots: [waitingSlot()] });

            expect((await call(findPactBuddy)).body.status).to.equal('matched');
        });

        it('still asks for a slot when the pairing would start the waiter\'s habit', async () => {
            stub({ activeHabitCount: 99, trackedGoalIds: [HABIT_GOAL_ID], slots: [waitingSlot()] });
            const result = await call(findPactBuddy);

            expect(result.statusCode).to.equal(402);
            expect(claimMatch.called).to.equal(false);
        });

        it('keys a store-review account apart from real people', async () => {
            stub();
            await call(findPactBuddy, { accessLevels: [AccessLevels.TEST_ACCOUNT] });

            expect(claimSlot.firstCall.args[2]).to.equal('test|t:read');
        });

        it('requires a habit goal id', async () => {
            const result = await call(findPactBuddy, { body: {} });
            expect(result.statusCode).to.equal(400);
        });
    });

    describe('GET /habits/pacts/buddies', () => {
        it('lists the caller\'s own waits', async () => {
            const getSearchingByUser = sinon.stub(Store.pactBuddyRequests, 'getSearchingByUser').resolves([{ id: SLOT_ID }] as any);
            const result = await call(getMyBuddyRequests, { userId: WAITER });

            expect(getSearchingByUser.firstCall.args).to.deep.equal([WAITER]);
            expect(result.body.requests).to.have.length(1);
            expect(result.body.maxSearching).to.equal(MAX_SEARCHING_BUDDY_REQUESTS_PER_USER);
        });
    });

    describe('DELETE /habits/pacts/buddies/:requestId', () => {
        it('lets the owner stop waiting', async () => {
            sinon.stub(Store.pactBuddyRequests, 'getById').resolves({ id: SLOT_ID, userId: WAITER, status: 'searching' } as any);
            const endSearching = sinon.stub(Store.pactBuddyRequests, 'endSearching').resolves({ id: SLOT_ID, status: 'cancelled' } as any);
            const result = await call(cancelBuddyRequest, { userId: WAITER, params: { requestId: SLOT_ID } });

            expect(result.statusCode).to.equal(200);
            expect(endSearching.firstCall.args).to.deep.equal([SLOT_ID, 'cancelled']);
        });

        it('refuses anyone else\'s request', async () => {
            sinon.stub(Store.pactBuddyRequests, 'getById').resolves({ id: SLOT_ID, userId: WAITER, status: 'searching' } as any);
            const result = await call(cancelBuddyRequest, { userId: NEWCOMER, params: { requestId: SLOT_ID } });

            expect(result.statusCode).to.equal(404);
        });
    });
});
