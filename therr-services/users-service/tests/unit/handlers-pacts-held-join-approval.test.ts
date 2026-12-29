import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as habitCapacityModule from '../../src/handlers/helpers/habitCapacity';
import * as pactMembershipModule from '../../src/handlers/helpers/pactMembership';
import { acceptPact, declinePact, removePactMember } from '../../src/handlers/pacts';
import { LeaderboardXpValues } from '../../src/utilities/leaderboardHelpers';

/**
 * An open-pact approval held because the requester had no free habit slot
 * (pactJoinRequests.ts § holdApprovalForCapacity) reaches the requester as a pending invite.
 * Accepting it charges a full slot — the requester asked for this seat themselves, so it gets no
 * invite guest seat — and settles the request; declining it withdraws only them.
 */

const CREATOR = 'aaaaaaaa-0000-4000-8000-00000000000a';
const REQUESTER = 'bbbbbbbb-0000-4000-8000-00000000000b';
const PACT_ID = 'eeeeeeee-0000-4000-8000-00000000000e';
const REQUEST_ID = 'request-1';

const flush = () => new Promise((resolve) => { setImmediate(resolve); });

const call = async (handler: any, { userId = REQUESTER, params = {} }: { userId?: string; params?: any } = {}) => {
    const captured: { statusCode?: number; body?: any } = {};
    const res: any = {
        status: (statusCode: number) => {
            captured.statusCode = statusCode;
            return { send: (payload: any) => { captured.body = payload; return payload; } };
        },
    };
    await handler({
        headers: { 'x-userid': userId, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
        params: { id: PACT_ID, ...params },
    } as any, res, (() => undefined) as any);
    await flush();
    return captured;
};

const heldRequest = {
    id: REQUEST_ID, pactId: PACT_ID, requesterUserId: REQUESTER, status: 'awaiting_capacity',
};

describe('pacts — accepting or declining an approval held for capacity', () => {
    let getHeld: sinon.SinonStub;
    let resolveHeld: sinon.SinonStub;

    beforeEach(() => {
        sinon.stub(Store.notifications, 'markReadByAssociation').resolves([] as any);
        // Creator pushes are fire-and-forget; an empty lookup ends them without a send.
        sinon.stub(Store.users, 'findUser').resolves([] as any);
        getHeld = sinon.stub(Store.pactJoinRequests, 'getAwaitingCapacityByPactAndRequester').resolves(heldRequest as any);
        resolveHeld = sinon.stub(Store.pactJoinRequests, 'resolveAwaitingCapacity')
            .callsFake(async (id: string, status: any) => ({ ...heldRequest, id, status }) as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    describe('acceptPact', () => {
        let checkCapacity: sinon.SinonStub;
        let activate: sinon.SinonStub;

        beforeEach(() => {
            sinon.stub(Store.pacts, 'getById').resolves({
                id: PACT_ID, creatorUserId: CREATOR, partnerUserId: null, status: 'active',
            } as any);
            sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves({ role: 'partner', status: 'pending' } as any);
            checkCapacity = sinon.stub(habitCapacityModule, 'checkHabitCapacityForGoal').resolves(undefined as any);
            activate = sinon.stub(pactMembershipModule, 'activatePactMembership').resolves({ id: PACT_ID, status: 'active' } as any);
            sinon.stub(Store.userAchievements, 'updateAndCreateConsecutive').resolves({ created: [], updated: [] } as any);
        });

        it('charges a full slot, without the guest seat an invite gets', async () => {
            await call(acceptPact);
            expect(checkCapacity.firstCall.args[0]).to.include({ userId: REQUESTER, guestSeat: false });
        });

        it('keeps the guest seat for an ordinary invite', async () => {
            getHeld.resolves(undefined);
            await call(acceptPact);
            expect(checkCapacity.firstCall.args[0]).to.include({ guestSeat: true });
            expect(resolveHeld.called).to.equal(false);
        });

        it('sends an at-limit requester to the paywall, marked as a held approval', async () => {
            checkCapacity.resolves({ error: 'habit-limit-reached', upgradeRequired: true, limit: 3 });
            const captured = await call(acceptPact);

            expect(captured.statusCode).to.equal(402);
            expect(captured.body).to.include({ error: 'habit-limit-reached', upgradeRequired: true, joinRequestHeld: true });
            expect(activate.called).to.equal(false);
            expect(resolveHeld.called).to.equal(false);
        });

        it('settles the request and pays both sides the join XP once they are in', async () => {
            const incrementPoints = sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([] as any);
            const captured = await call(acceptPact);
            await flush();

            expect(captured.statusCode).to.equal(200);
            expect(resolveHeld.firstCall.args).to.deep.equal([REQUEST_ID, 'approved']);
            const paid = incrementPoints.getCalls().map((c) => [c.args[1], c.args[3]]);
            expect(paid).to.deep.include.members([
                [REQUESTER, LeaderboardXpValues.openPactJoined],
                [CREATOR, LeaderboardXpValues.openPactMemberWelcomed],
            ]);
        });

        it('pays nothing when the hold was already settled elsewhere', async () => {
            resolveHeld.resolves(undefined);
            const incrementPoints = sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([] as any);
            const captured = await call(acceptPact);
            await flush();

            expect(captured.statusCode).to.equal(200);
            expect(incrementPoints.called).to.equal(false);
        });
    });

    describe('declinePact', () => {
        it('withdraws only the requester, never the pact, even one nobody else has joined', async () => {
            sinon.stub(Store.pacts, 'getById').resolves({
                id: PACT_ID, creatorUserId: CREATOR, partnerUserId: null, status: 'pending',
            } as any);
            sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves({ role: 'partner', status: 'pending' } as any);
            const leave = sinon.stub(Store.pactMembers, 'leave').resolves({} as any);
            const endPact = sinon.stub(Store.pacts, 'abandonDeclined').resolves({} as any);

            const captured = await call(declinePact);

            expect(captured.statusCode).to.equal(200);
            expect(leave.calledOnceWithExactly(PACT_ID, REQUESTER)).to.equal(true);
            expect(endPact.called).to.equal(false);
            expect(resolveHeld.firstCall.args).to.deep.equal([REQUEST_ID, 'cancelled']);
        });
    });

    describe('removePactMember', () => {
        let remove: sinon.SinonStub;
        let getMember: sinon.SinonStub;

        beforeEach(() => {
            sinon.stub(Store.pacts, 'getById').resolves({
                id: PACT_ID, creatorUserId: CREATOR, partnerUserId: null, status: 'active',
            } as any);
            getMember = sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves({ role: 'partner', status: 'pending' } as any);
            sinon.stub(Store.pactMembers, 'countActiveByPactId').resolves(3);
            sinon.stub(Store.pactMembers, 'getByPactId').resolves([] as any);
            remove = sinon.stub(Store.pactMembers, 'remove').resolves({} as any);
        });

        const removeRequester = () => call(removePactMember, { userId: CREATOR, params: { userId: REQUESTER } });

        it('ends the hold with the seat, so it cannot attach to a later invite', async () => {
            const captured = await removeRequester();

            expect(captured.statusCode).to.equal(200);
            expect(remove.calledOnceWith(PACT_ID, REQUESTER)).to.equal(true);
            expect(resolveHeld.args).to.deep.equal([[REQUEST_ID, 'cancelled']]);
        });

        it('still removes the member when ending the hold fails', async () => {
            resolveHeld.rejects(new Error('statement timeout'));
            const captured = await removeRequester();

            expect(captured.statusCode).to.equal(200);
            expect(remove.calledOnce).to.equal(true);
        });

        it('looks for no hold when removing an active member', async () => {
            getMember.resolves({ role: 'partner', status: 'active' } as any);
            const captured = await removeRequester();

            expect(captured.statusCode).to.equal(200);
            expect(getHeld.called).to.equal(false);
        });
    });
});
