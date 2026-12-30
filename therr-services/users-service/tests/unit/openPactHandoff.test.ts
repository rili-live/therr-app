import { expect } from 'chai';
import sinon from 'sinon';
import {
    BrandVariations, HABITS_FREE_HABIT_LIMIT, Notifications, PushNotifications,
} from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { runOpenPactHandoffPass } from '../../src/handlers/helpers/openPactHandoff';
import { MAX_OPEN_PACT_MEMBERS } from '../../src/utilities/openPacts';

describe('open pacts — the handoff pass', () => {
    const NOW = new Date('2026-11-23T14:00:00Z');
    const context = { brandVariation: BrandVariations.HABITS };

    const PACT_ID = 'b7c2d1e0-0000-4000-8000-000000000002';
    const HABIT_GOAL_ID = 'c8d3e2f1-0000-4000-8000-000000000003';
    const CREATOR = 'a0000000-0000-4000-8000-00000000000c';
    const FIRST = 'a0000000-0000-4000-8000-000000000001';
    const SECOND = 'a0000000-0000-4000-8000-000000000002';
    const THIRD = 'a0000000-0000-4000-8000-000000000003';

    const candidate = (overrides: any = {}) => ({
        pactId: PACT_ID,
        creatorUserId: CREATOR,
        habitGoalName: 'Read',
        creatorLastActiveAt: new Date('2026-11-01T00:00:00Z'),
        creatorIsSoftDeleted: false,
        ...overrides,
    });

    const pendingPact = (overrides: any = {}) => ({
        id: PACT_ID,
        creatorUserId: CREATOR,
        habitGoalId: HABIT_GOAL_ID,
        status: 'pending',
        isOpen: true,
        endDate: null,
        ...overrides,
    });

    const joinRequest = (id: string, requesterUserId: string, requesterUserName: string) => ({
        id, pactId: PACT_ID, requesterUserId, requesterUserName, status: 'pending',
    });

    let queuePush: sinon.SinonStub;
    let readCandidates: sinon.SinonStub;
    let resolvePending: sinon.SinonStub;
    let revertApproval: sinon.SinonStub;
    let transferCreator: sinon.SinonStub;
    let updateMember: sinon.SinonStub;
    let createMember: sinon.SinonStub;
    let markUninvited: sinon.SinonStub;
    let activatePact: sinon.SinonStub;
    let expireStale: sinon.SinonStub;
    let expireHeld: sinon.SinonStub;
    let withdrawInvite: sinon.SinonStub;
    let markInviteRead: sinon.SinonStub;
    let getPendingByPact: sinon.SinonStub;
    let getUserConnections: sinon.SinonStub;
    const PARTNER = 'a0000000-0000-4000-8000-0000000000aa';

    const stub = ({
        candidates = [candidate()],
        pact = pendingPact(),
        requests = [joinRequest('req-1', FIRST, 'first'), joinRequest('req-2', SECOND, 'second')],
        seats = 1,
        members = { [CREATOR]: { status: 'active', role: 'creator' } } as Record<string, any>,
        atCapacity = [] as string[],
        tracksPactHabit = [] as string[],
        transferred = true,
        heldExpired = [] as any[],
        // Everyone has been active this week unless listed here.
        quiet = [] as string[],
    }: any = {}) => {
        readCandidates = sinon.stub(Store.pactJoinRequests, 'getPactsAwaitingHandoff').resolves(candidates);
        sinon.stub(Store.pacts, 'getById').resolves(pact);
        getPendingByPact = sinon.stub(Store.pactJoinRequests, 'getPendingByPact').resolves(requests);
        sinon.stub(Store.pactJoinRequests, 'getLastActiveAtByUser')
            .callsFake(async (_pactId: string, userIds: string[]) => Object.fromEntries(userIds.map((userId) => [
                userId,
                quiet.includes(userId) ? new Date('2026-11-01T00:00:00Z') : new Date('2026-11-22T00:00:00Z'),
            ])));
        sinon.stub(Store.pacts, 'countSeats').resolves(seats);
        sinon.stub(Store.pactMembers, 'getByPactAndUser').callsFake(async (_pactId: string, userId: string) => members[userId]);
        resolvePending = sinon.stub(Store.pactJoinRequests, 'resolvePending')
            .callsFake(async (id: string, status: string) => ({ id, status } as any));
        revertApproval = sinon.stub(Store.pactJoinRequests, 'revertApproval').resolves(undefined);
        transferCreator = sinon.stub(Store.pacts, 'transferCreator')
            .callsFake(async (_id: string, _from: string, to: string) => (transferred ? { ...pact, creatorUserId: to } : undefined));
        updateMember = sinon.stub(Store.pactMembers, 'updateByPactAndUser').resolves({} as any);
        createMember = sinon.stub(Store.pactMembers, 'create').resolves({} as any);
        markUninvited = sinon.stub(Store.pactMembers, 'markUninvited').resolves(undefined);
        activatePact = sinon.stub(Store.pacts, 'activate').callsFake(async () => ({ ...pact, status: 'active' }));
        sinon.stub(Store.pactMembers, 'activate').resolves({} as any);
        sinon.stub(Store.streaks, 'getOrCreate').resolves({} as any);
        sinon.stub(Store.userHabits, 'getOrCreate').resolves({} as any);
        sinon.stub(Store.userHabits, 'reviveArchivedByHabit').resolves(undefined as any);
        getUserConnections = sinon.stub(Store.userConnections, 'getUserConnections').rejects(new Error('not under test'));
        sinon.stub(Store.pactMembers, 'getByPactId').resolves(Object.entries(members)
            .map(([userId, member]: [string, any]) => ({ userId, ...member })) as any);
        sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([] as any);
        // Capacity: a free account, at its limit when listed in `atCapacity`.
        sinon.stub(Store.users, 'findUser').resolves([{ accessLevels: [], isUnclaimed: true }] as any);
        sinon.stub(Store.userHabits, 'countActiveByUser')
            .callsFake(async (userId: string) => (atCapacity.includes(userId) ? HABITS_FREE_HABIT_LIMIT : 0));
        sinon.stub(Store.userHabits, 'countStartedSinceByUser').resolves(0);
        sinon.stub(Store.userHabits, 'getByUserAndHabit').callsFake(async (userId: string, goalId: string) => (
            goalId === pact?.habitGoalId && tracksPactHabit.includes(userId) ? { status: 'active' } as any : undefined));
        expireStale = sinon.stub(Store.pactJoinRequests, 'expireStale').resolves(['old-1', 'old-2']);
        expireHeld = sinon.stub(Store.pactJoinRequests, 'expireAwaitingCapacity').resolves(heldExpired);
        withdrawInvite = sinon.stub(Store.pactMembers, 'withdrawPendingInvite').resolves({} as any);
        markInviteRead = sinon.stub(Store.notifications, 'markReadByAssociation').resolves([] as any);
        queuePush = sinon.stub().resolves('queued');
    };

    afterEach(() => {
        sinon.restore();
        delete process.env.HABIT_OPEN_PACT_HANDOFF_ENABLED;
    });

    it('looks for requests 2 days old on creators quiet for 7, on running pacts', async () => {
        stub({ candidates: [] });
        await runOpenPactHandoffPass(queuePush, context, NOW);

        const [requestBefore, inactiveBefore, statuses] = readCandidates.firstCall.args;
        expect(requestBefore.toISOString()).to.equal('2026-11-21T14:00:00.000Z');
        expect(inactiveBefore.toISOString()).to.equal('2026-11-16T14:00:00.000Z');
        expect(statuses).to.deep.equal(['pending', 'active']);
    });

    it('credits nobody with inviting the requesters it lets in (#3906)', async () => {
        stub();
        await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(markUninvited.args).to.deep.equal([[PACT_ID, SECOND]]);
    });

    it('makes the longest-waiting requester the host and lets the others in under them', async () => {
        stub();
        const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(counters).to.include({
            pactsEvaluated: 1, pactsHandedOff: 1, requestersApproved: 2, handoffErrors: 0,
        });
        expect(transferCreator.calledOnceWith(PACT_ID, CREATOR, FIRST)).to.equal(true);
        // The host's request is claimed before the pact moves, so a racing cancel resolves once.
        expect(resolvePending.firstCall.args).to.deep.equal(['req-1', 'approved']);
        expect(resolvePending.firstCall.calledBefore(transferCreator.firstCall)).to.equal(true);

        // The quiet creator leaves; the host takes a creator's seat.
        expect(updateMember.calledWith(PACT_ID, CREATOR, sinon.match({ role: 'partner', status: 'left' }))).to.equal(true);
        // Without a join date, days the pact won before they came would protect their streak.
        expect(createMember.firstCall.args[0]).to.include({
            pactId: PACT_ID, userId: FIRST, role: 'creator', status: 'active', joinedAt: NOW,
        });
        expect(createMember.secondCall.args[0]).to.include({
            pactId: PACT_ID, userId: SECOND, role: 'partner',
        });
        // The second requester is the pact's first partner, so the pact starts.
        expect(activatePact.calledOnceWith(PACT_ID)).to.equal(true);
    });

    it('tells the host the pact is theirs and the others who hosts it, once per request', async () => {
        stub();
        await runOpenPactHandoffPass(queuePush, context, NOW);

        // Host, the requester let in, and the creator it moved on from.
        expect(queuePush.callCount).to.equal(3);
        const [hostTo, hostType, hostKey, hostExtras] = queuePush.firstCall.args;
        expect(hostTo).to.equal(FIRST);
        expect(hostType).to.equal(PushNotifications.Types.pactJoinApproved);
        expect(hostKey).to.equal('open-pact-handoff:req-1');
        expect(hostExtras).to.deep.include({ pactId: PACT_ID, habitName: 'Read', pactJoinApprovedReason: 'handoffHost' });

        const [joinerTo, , joinerKey, joinerExtras] = queuePush.secondCall.args;
        expect(joinerTo).to.equal(SECOND);
        expect(joinerKey).to.equal('open-pact-handoff:req-2');
        expect(joinerExtras.pactJoinApprovedReason).to.equal('handoff');
        expect(joinerExtras.fromUser).to.deep.equal({ id: FIRST, userName: 'first' });
    });

    it('hands a pact with one requester to them and leaves it open for the next', async () => {
        stub({ requests: [joinRequest('req-1', FIRST, 'first')] });
        const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(counters).to.include({ pactsHandedOff: 1, requestersApproved: 1 });
        expect(transferCreator.calledOnce).to.equal(true);
        // Nobody joined, so the pact still waits for its first partner — under its new host.
        expect(activatePact.called).to.equal(false);
    });

    it('skips a requester at their habit limit and makes the next one the host', async () => {
        stub({ atCapacity: [FIRST] });
        const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(counters).to.include({ requestersAtCapacity: 1, pactsHandedOff: 1, requestersApproved: 1 });
        expect(transferCreator.calledOnceWith(PACT_ID, CREATOR, SECOND)).to.equal(true);
        // Their request stays pending for the new host to answer.
        expect(resolvePending.calledWith('req-1')).to.equal(false);
    });

    it('lets in a requester at their limit who already tracks the pact\'s habit', async () => {
        stub({ atCapacity: [FIRST], tracksPactHabit: [FIRST] });
        const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(counters).to.include({ pactsHandedOff: 1, requestersApproved: 2 });
        expect(transferCreator.calledOnceWith(PACT_ID, CREATOR, FIRST)).to.equal(true);
    });

    it('hands nothing off when nobody waiting can be let in', async () => {
        stub({ atCapacity: [FIRST, SECOND] });
        const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(counters).to.include({ pactsNoEligibleRequester: 1, pactsHandedOff: 0 });
        expect(transferCreator.called).to.equal(false);
        expect(queuePush.called).to.equal(false);
    });

    it('lets in no more people than there are seats, counting the one the creator frees', async () => {
        const many = [FIRST, SECOND, THIRD].map((userId, i) => joinRequest(`req-${i + 1}`, userId, `u${i + 1}`));
        // Full but for the creator's seat: only the host fits.
        stub({ requests: many, seats: MAX_OPEN_PACT_MEMBERS });
        const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(counters).to.include({ pactsHandedOff: 1, requestersApproved: 1 });
        expect(resolvePending.callCount).to.equal(1);
    });

    it('never considers a requester who has since deleted their account', async () => {
        stub();
        await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(getPendingByPact.firstCall.args).to.deep.equal([PACT_ID, { excludeSoftDeletedRequesters: true }]);
    });

    it('still lets in a requester already in the pact after the seats run out', async () => {
        const many = [FIRST, SECOND, THIRD].map((userId, i) => joinRequest(`req-${i + 1}`, userId, `u${i + 1}`));
        // Only the host fits, but THIRD already holds a seat (an invite they had not answered).
        stub({
            requests: many,
            seats: MAX_OPEN_PACT_MEMBERS,
            members: { [CREATOR]: { status: 'active', role: 'creator' }, [THIRD]: { status: 'pending', role: 'partner' } },
        });
        const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(counters).to.include({ pactsHandedOff: 1, requestersApproved: 2 });
        expect(resolvePending.calledWith('req-2')).to.equal(false);
        expect(resolvePending.calledWith('req-3', 'approved')).to.equal(true);
    });

    it('keeps the date a creator already out of the pact left it', async () => {
        stub({ members: { [CREATOR]: { status: 'left', role: 'creator' } } });
        await runOpenPactHandoffPass(queuePush, context, NOW);

        const creatorUpdate = updateMember.getCalls().find((call) => call.args[1] === CREATOR);
        expect(creatorUpdate?.args[2]).to.deep.equal({ role: 'partner' });
    });

    it('connects the new host to the partners already in a running pact', async () => {
        // A quiet partner cannot host, so a requester does and must be connected to them.
        stub({
            pact: pendingPact({ status: 'active' }),
            requests: [joinRequest('req-1', FIRST, 'first'), joinRequest('req-2', SECOND, 'second')],
            members: { [CREATOR]: { status: 'active', role: 'creator' }, [PARTNER]: { status: 'active', role: 'partner' } },
            quiet: [PARTNER],
        });
        await runOpenPactHandoffPass(queuePush, context, NOW);
        // Fire-and-forget: let the connection writes settle.
        await new Promise((resolve) => { setImmediate(resolve); });

        const pairs = getUserConnections.getCalls().map((call) => call.args[0]);
        expect(pairs).to.deep.include({ requestingUserId: FIRST, acceptingUserId: PARTNER });
        // Never to the creator who left, nor twice to a joiner activatePactMembership already connected.
        expect(pairs).to.not.deep.include({ requestingUserId: FIRST, acceptingUserId: CREATOR });
        expect(pairs.filter((p: any) => p.acceptingUserId === SECOND)).to.have.length(1);
    });

    describe('who hosts next', () => {
        const runningWithPartner = (extra: any = {}) => ({
            pact: pendingPact({ status: 'active' }),
            members: {
                [CREATOR]: { status: 'active', role: 'creator' },
                [PARTNER]: {
                    status: 'active', role: 'partner', userName: 'partner', joinedAt: '2026-10-01T00:00:00Z',
                },
            },
            ...extra,
        });

        it('promotes a partner already in the pact over any requester, and lets every requester in', async () => {
            stub(runningWithPartner());
            const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

            expect(counters).to.include({ pactsHandedOff: 1, partnersPromoted: 1, requestersApproved: 2 });
            expect(transferCreator.calledOnceWith(PACT_ID, CREATOR, PARTNER)).to.equal(true);
            // A promoted partner keeps the date they joined.
            expect(updateMember.calledWith(PACT_ID, PARTNER, { role: 'creator' })).to.equal(true);
            expect(resolvePending.calledWith('req-1', 'approved')).to.equal(true);
            expect(resolvePending.calledWith('req-2', 'approved')).to.equal(true);

            const hostPush = queuePush.getCalls().find((call) => call.args[0] === PARTNER);
            expect(hostPush?.args[2]).to.equal(`open-pact-handoff-host:${PACT_ID}:${CREATOR}:2026-11-23`);
            expect(hostPush?.args[3].pactJoinApprovedReason).to.equal('handoffHost');
            const joinerPush = queuePush.getCalls().find((call) => call.args[0] === FIRST);
            expect(joinerPush?.args[3].fromUser).to.deep.equal({ id: PARTNER, userName: 'partner' });
        });

        it('promotes the longest-standing active partner', async () => {
            const NEWER = 'a0000000-0000-4000-8000-0000000000bb';
            stub(runningWithPartner({
                members: {
                    [CREATOR]: { status: 'active', role: 'creator' },
                    [NEWER]: { status: 'active', role: 'partner', joinedAt: '2026-11-10T00:00:00Z' },
                    [PARTNER]: { status: 'active', role: 'partner', joinedAt: '2026-10-01T00:00:00Z' },
                },
            }));
            await runOpenPactHandoffPass(queuePush, context, NOW);

            expect(transferCreator.calledOnceWith(PACT_ID, CREATOR, PARTNER)).to.equal(true);
            const newerPush = queuePush.getCalls().find((call) => call.args[0] === NEWER);
            expect(newerPush?.args[3].pactJoinApprovedReason).to.equal('handoffPartner');
        });

        it('passes over a quiet partner for an active requester', async () => {
            stub(runningWithPartner({ quiet: [PARTNER] }));
            const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

            expect(counters).to.include({ partnersPromoted: 0 });
            expect(transferCreator.calledOnceWith(PACT_ID, CREATOR, FIRST)).to.equal(true);
        });

        it('keeps the join date of a host who was active in the pact with an old request still open', async () => {
            stub({
                pact: pendingPact({ status: 'active' }),
                members: {
                    [CREATOR]: { status: 'active', role: 'creator' },
                    [FIRST]: { status: 'active', role: 'partner', joinedAt: '2026-10-01T00:00:00Z' },
                },
            });
            await runOpenPactHandoffPass(queuePush, context, NOW);

            expect(transferCreator.calledOnceWith(PACT_ID, CREATOR, FIRST)).to.equal(true);
            const hostUpdate = updateMember.getCalls().find((call) => call.args[1] === FIRST);
            expect(hostUpdate?.args[2]).to.deep.equal({ role: 'creator' });
        });

        it('gives a host who had left, or had not answered an invite, a new join date', async () => {
            stub({
                pact: pendingPact({ status: 'active' }),
                members: {
                    [CREATOR]: { status: 'active', role: 'creator' },
                    [FIRST]: { status: 'left', role: 'partner', joinedAt: '2026-10-01T00:00:00Z' },
                },
            });
            await runOpenPactHandoffPass(queuePush, context, NOW);

            const hostUpdate = updateMember.getCalls().find((call) => call.args[1] === FIRST);
            expect(hostUpdate?.args[2]).to.deep.equal({ role: 'creator', status: 'active', joinedAt: NOW });
        });

        it('lets a quiet requester in as a partner but makes the next active one host', async () => {
            stub({ quiet: [FIRST] });
            const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

            expect(counters).to.include({ pactsHandedOff: 1, requestersApproved: 2 });
            expect(transferCreator.calledOnceWith(PACT_ID, CREATOR, SECOND)).to.equal(true);
            expect(resolvePending.firstCall.args).to.deep.equal(['req-2', 'approved']);
            expect(resolvePending.calledWith('req-1', 'approved')).to.equal(true);
        });

        it('counts asking to join this week as a requester being active', async () => {
            stub({
                quiet: [FIRST, SECOND],
                requests: [
                    { ...joinRequest('req-1', FIRST, 'first'), createdAt: new Date('2026-11-01T00:00:00Z') },
                    { ...joinRequest('req-2', SECOND, 'second'), createdAt: new Date('2026-11-20T00:00:00Z') },
                ],
            });
            await runOpenPactHandoffPass(queuePush, context, NOW);

            expect(transferCreator.calledOnceWith(PACT_ID, CREATOR, SECOND)).to.equal(true);
        });

        it('hands nothing off when nobody who could host has been active', async () => {
            stub({ quiet: [FIRST, SECOND] });
            const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

            expect(counters).to.include({ pactsNoActiveHost: 1, pactsHandedOff: 0 });
            expect(resolvePending.called).to.equal(false);
            expect(transferCreator.called).to.equal(false);
            expect(queuePush.called).to.equal(false);
        });
    });

    describe('telling the people the handoff happened to', () => {
        it('tells the former creator who hosts their pact now, once per handoff', async () => {
            stub();
            await runOpenPactHandoffPass(queuePush, context, NOW);

            const push = queuePush.getCalls().find((call) => call.args[0] === CREATOR);
            expect(push?.args[1]).to.equal(PushNotifications.Types.pactJoinApproved);
            expect(push?.args[2]).to.equal(`open-pact-handoff-formerCreator:${PACT_ID}:${CREATOR}:2026-11-23`);
            expect(push?.args[3]).to.deep.include({
                pactId: PACT_ID, habitName: 'Read', pactJoinApprovedReason: 'handoffFormerCreator',
            });
            expect(push?.args[3].fromUser).to.deep.equal({ id: FIRST, userName: 'first' });
        });

        it('does not tell a deleted account, nor a creator already out of the pact', async () => {
            stub({ candidates: [candidate({ creatorIsSoftDeleted: true })] });
            await runOpenPactHandoffPass(queuePush, context, NOW);
            expect(queuePush.getCalls().some((call) => call.args[0] === CREATOR)).to.equal(false);

            sinon.restore();
            stub({ members: { [CREATOR]: { status: 'left', role: 'creator' } } });
            await runOpenPactHandoffPass(queuePush, context, NOW);
            expect(queuePush.getCalls().some((call) => call.args[0] === CREATOR)).to.equal(false);
        });

        it('tells partners already in the pact who hosts it now', async () => {
            stub({
                pact: pendingPact({ status: 'active' }),
                members: { [CREATOR]: { status: 'active', role: 'creator' }, [PARTNER]: { status: 'active', role: 'partner' } },
                quiet: [PARTNER],
            });
            await runOpenPactHandoffPass(queuePush, context, NOW);

            const push = queuePush.getCalls().find((call) => call.args[0] === PARTNER);
            expect(push?.args[2]).to.equal(`open-pact-handoff-partner:${PACT_ID}:${CREATOR}:2026-11-23`);
            expect(push?.args[3].pactJoinApprovedReason).to.equal('handoffPartner');
            expect(push?.args[3].fromUser).to.deep.equal({ id: FIRST, userName: 'first' });
        });
    });

    it('leaves a pact alone when its creator came back or closed it since the read', async () => {
        stub({ pact: pendingPact({ isOpen: false }) });
        const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(counters).to.include({ pactsSkippedChanged: 1, pactsHandedOff: 0 });
        expect(resolvePending.called).to.equal(false);
    });

    it('puts the host request back when another run moved the pact first', async () => {
        stub({ transferred: false });
        const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(counters).to.include({ pactsSkippedChanged: 1, pactsHandedOff: 0 });
        expect(revertApproval.calledOnceWith('req-1')).to.equal(true);
        expect(updateMember.called).to.equal(false);
        expect(queuePush.called).to.equal(false);
    });

    it('expires stale requests after the handoff, 14 days back', async () => {
        stub();
        const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(counters.requestsExpired).to.equal(2);
        const [createdBefore, statuses] = expireStale.firstCall.args;
        expect(createdBefore.toISOString()).to.equal('2026-11-09T14:00:00.000Z');
        expect(statuses).to.deep.equal(['pending', 'active']);
        expect(expireStale.calledAfter(transferCreator)).to.equal(true);
    });

    it('withdraws the invite behind each approval held 7 days for the requester\'s capacity', async () => {
        stub({
            heldExpired: [
                { id: 'held-1', pactId: PACT_ID, requesterUserId: FIRST },
                { id: 'held-2', pactId: 'pact-2', requesterUserId: SECOND },
            ],
        });
        const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(counters.heldApprovalsExpired).to.equal(2);
        const [respondedBefore, statuses] = expireHeld.firstCall.args;
        expect(respondedBefore.toISOString()).to.equal('2026-11-16T14:00:00.000Z');
        expect(statuses).to.deep.equal(['pending', 'active']);
        expect(withdrawInvite.getCalls().map((c) => c.args)).to.deep.equal([[PACT_ID, FIRST], ['pact-2', SECOND]]);
        expect(markInviteRead.firstCall.args[1]).to.deep.include({
            userId: FIRST, type: Notifications.Types.PACT_INVITATION, associationId: PACT_ID,
        });
    });

    it('withdraws the remaining invites when one withdrawal fails', async () => {
        stub({
            heldExpired: [
                { id: 'held-1', pactId: PACT_ID, requesterUserId: FIRST },
                { id: 'held-2', pactId: 'pact-2', requesterUserId: SECOND },
            ],
        });
        withdrawInvite.onFirstCall().rejects(new Error('db blip'));
        const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(withdrawInvite.callCount).to.equal(2);
        expect(counters.handoffErrors).to.equal(1);
    });

    it('still expires stale requests with the handoff switched off', async () => {
        stub();
        process.env.HABIT_OPEN_PACT_HANDOFF_ENABLED = 'false';
        const counters = await runOpenPactHandoffPass(queuePush, context, NOW);

        expect(readCandidates.called).to.equal(false);
        expect(transferCreator.called).to.equal(false);
        expect(counters.requestsExpired).to.equal(2);
    });
});
