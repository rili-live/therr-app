import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as habitCapacityModule from '../../src/handlers/helpers/habitCapacity';
import * as pactMembershipModule from '../../src/handlers/helpers/pactMembership';
import { claimPactInvite, createPactLinkSeat } from '../../src/handlers/pacts';
import { MAX_OPEN_PACT_MEMBERS } from '../../src/utilities/openPacts';

/**
 * A pact seat behind a share link (#3009): the creator reserves it, and whoever claims the token
 * first joins as an ordinary invitee.
 */

const CREATOR = 'aaaaaaaa-0000-4000-8000-00000000000a';
const FRIEND = 'bbbbbbbb-0000-4000-8000-00000000000b';
const PACT_ID = 'eeeeeeee-0000-4000-8000-00000000000e';
const TOKEN = '2a8f9c1e-7b3d-4a2e-9f11-6c5d4e3b2a10';
const DAY_MS = 24 * 60 * 60 * 1000;

const call = async (handler: any, userId: string, req: any = {}) => {
    const captured: { statusCode?: number; body?: any } = {};
    const res: any = {
        status: (statusCode: number) => {
            captured.statusCode = statusCode;
            return { send: (payload: any) => { captured.body = payload; return payload; } };
        },
    };
    await handler({
        headers: { 'x-userid': userId, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
        params: {},
        ...req,
    } as any, res, (() => undefined) as any);
    await new Promise((resolve) => { setImmediate(resolve); });
    return captured;
};

const pendingPact = {
    id: PACT_ID, creatorUserId: CREATOR, partnerUserId: null, status: 'pending', habitGoalId: 'goal-1',
};
const openSeat = {
    id: 'seat-1', pactId: PACT_ID, token: TOKEN, expiresAt: new Date(Date.now() + DAY_MS), claimedAt: null, claimedByUserId: null,
};

describe('Pacts handler — share-link seats (#3009)', () => {
    let getPact: sinon.SinonStub;
    let countSeats: sinon.SinonStub;

    beforeEach(() => {
        getPact = sinon.stub(Store.pacts, 'getById').resolves(pendingPact as any);
        countSeats = sinon.stub(Store.pacts, 'countSeats').resolves(1);
    });

    afterEach(() => sinon.restore());

    describe('createPactLinkSeat', () => {
        let reserve: sinon.SinonStub;
        const create = (userId = CREATOR) => call(createPactLinkSeat, userId, { params: { id: PACT_ID } });

        beforeEach(() => {
            reserve = sinon.stub(Store.pactLinkSeats, 'reserve').resolves({ ...openSeat, wasCreated: true } as any);
        });

        it('returns a claim link on the habits host', async () => {
            const { statusCode, body } = await create();

            expect(statusCode).to.equal(201);
            expect(body.token).to.equal(TOKEN);
            expect(body.url).to.equal(`https://habits.therr.com/claim-pact/${TOKEN}`);
            expect(reserve.firstCall.args[2].getTime()).to.be.closeTo(Date.now() + 14 * DAY_MS, 60 * 1000);
            expect(reserve.firstCall.args[3]).to.equal(CREATOR);
        });

        it('answers 200 with the same link when the pact already has one', async () => {
            reserve.resolves({ ...openSeat, wasCreated: false } as any);

            expect((await create()).statusCode).to.equal(200);
        });

        it('refuses anyone but the creator', async () => {
            expect((await create(FRIEND)).statusCode).to.equal(403);
            expect(reserve.called).to.equal(false);
        });

        it('refuses a pact that is full or over', async () => {
            countSeats.resolves(MAX_OPEN_PACT_MEMBERS);
            expect((await create()).statusCode).to.equal(400);

            countSeats.resolves(1);
            getPact.resolves({ ...pendingPact, status: 'completed' } as any);
            expect((await create()).statusCode).to.equal(400);
            expect(reserve.called).to.equal(false);
        });
    });

    describe('claimPactInvite with a link seat', () => {
        let getSeat: sinon.SinonStub;
        let getMember: sinon.SinonStub;
        let claimSeat: sinon.SinonStub;
        let release: sinon.SinonStub;
        let invite: sinon.SinonStub;
        let activate: sinon.SinonStub;
        let checkCapacity: sinon.SinonStub;
        const claim = (userId = FRIEND, token = TOKEN) => call(claimPactInvite, userId, { body: { token } });

        beforeEach(() => {
            sinon.stub(Store.pactMembers, 'findByClaim').resolves(undefined);
            getSeat = sinon.stub(Store.pactLinkSeats, 'getByToken').resolves(openSeat as any);
            claimSeat = sinon.stub(Store.pactLinkSeats, 'claim').resolves({ ...openSeat, claimedAt: new Date() } as any);
            release = sinon.stub(Store.pactLinkSeats, 'release').resolves(openSeat as any);
            getMember = sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves(undefined as any);
            invite = sinon.stub(Store.pactMembers, 'invitePartnersBulk').callsFake(async () => {
                getMember.resolves({ role: 'partner', status: 'pending' } as any);
                return [{ id: 'member-1' }];
            });
            sinon.stub(Store.pactMembers, 'update').resolves({} as any);
            sinon.stub(Store.pacts, 'getByIdWithDetails').resolves(pendingPact as any);
            // The accept that follows.
            sinon.stub(Store.notifications, 'markReadByAssociation').resolves([] as any);
            sinon.stub(Store.users, 'findUser').resolves([] as any);
            sinon.stub(Store.userAchievements, 'updateAndCreateConsecutive').resolves({ created: [], updated: [] } as any);
            sinon.stub(Store.pactJoinRequests, 'getAwaitingCapacityByPactAndRequester').resolves(undefined);
            checkCapacity = sinon.stub(habitCapacityModule, 'checkHabitCapacityForGoal').resolves(undefined as any);
            activate = sinon.stub(pactMembershipModule, 'activatePactMembership').resolves({ id: PACT_ID, status: 'active' } as any);
        });

        it('puts whoever claims it into the pact, through the invitee accept path', async () => {
            const { statusCode, body } = await claim();

            expect(statusCode).to.equal(200);
            expect(body.status).to.equal('active');
            expect(claimSeat.calledOnceWithExactly('seat-1', FRIEND)).to.equal(true);
            expect(invite.calledOnceWithExactly(PACT_ID, [FRIEND])).to.equal(true);
            expect(checkCapacity.firstCall.args[0]).to.include({ userId: FRIEND, guestSeat: true });
            expect(activate.firstCall.args[1]).to.equal(FRIEND);
        });

        it('answers 410 past the expiry', async () => {
            getSeat.resolves({ ...openSeat, expiresAt: new Date(Date.now() - 1000) } as any);

            expect((await claim()).statusCode).to.equal(410);
            expect(claimSeat.called).to.equal(false);
        });

        it('refuses a seat someone else took, including one lost in a race', async () => {
            getSeat.resolves({ ...openSeat, claimedAt: new Date() } as any);
            expect((await claim()).statusCode).to.equal(400);

            getSeat.resolves(openSeat as any);
            claimSeat.resolves(undefined);
            expect((await claim()).statusCode).to.equal(400);
            expect(invite.called).to.equal(false);
        });

        it('does not spend the seat on the creator or an active member', async () => {
            expect((await claim(CREATOR)).statusCode).to.equal(200);
            getMember.resolves({ role: 'partner', status: 'active' } as any);
            expect((await claim()).statusCode).to.equal(200);

            expect(claimSeat.called).to.equal(false);
            expect(activate.called).to.equal(false);
        });

        it('does not let a removed member back in', async () => {
            getMember.resolves({ role: 'partner', status: 'removed' } as any);

            expect((await claim()).statusCode).to.equal(400);
            expect(claimSeat.called).to.equal(false);
        });

        it('leaves the invite waiting when the free tier is full, and accepts it on a retry', async () => {
            checkCapacity.resolves({ error: 'habit-limit-reached' });
            expect((await claim()).statusCode).to.equal(402);

            checkCapacity.resolves(undefined);
            getSeat.resolves({ ...openSeat, claimedAt: new Date(), claimedByUserId: FRIEND } as any);
            expect((await claim()).statusCode).to.equal(200);
            expect(claimSeat.callCount).to.equal(1);
        });

        it('gives the seat back when the member row cannot be written', async () => {
            invite.rejects(new Error('write failed'));

            expect((await claim()).statusCode).to.equal(500);
            expect(release.calledOnceWithExactly('seat-1', FRIEND)).to.equal(true);
        });

        it('refuses a full or finished pact', async () => {
            countSeats.resolves(MAX_OPEN_PACT_MEMBERS);
            expect((await claim()).statusCode).to.equal(400);
            expect(claimSeat.called).to.equal(false);
        });

        it('404s an unknown token, and a malformed one without querying', async () => {
            getSeat.resolves(undefined);
            expect((await claim()).statusCode).to.equal(404);

            getSeat.resetHistory();
            expect((await claim(FRIEND, 'not-a-uuid')).statusCode).to.equal(404);
            expect(getSeat.called).to.equal(false);
        });
    });
});
