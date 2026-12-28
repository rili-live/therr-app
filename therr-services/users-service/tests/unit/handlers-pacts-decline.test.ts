/* eslint-disable @typescript-eslint/no-explicit-any */
import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { acceptPact, declinePact } from '../../src/handlers/pacts';

/**
 * Declining an invite nobody had accepted yet ended the pact but left the member row `pending`.
 * The app reads such a row as an open invite, so it went on offering Accept on a pact the server
 * refuses (seen in production on 2026-12-18: one decline, then four refused accepts). And when
 * several people were invited, the first decline ended the pact for all of them.
 */

const CREATOR = 'aaaaaaaa-0000-4000-8000-00000000000a';
const INVITEE = 'bbbbbbbb-0000-4000-8000-00000000000b';
const OTHER_INVITEE = 'cccccccc-0000-4000-8000-00000000000c';
const PACT_ID = 'eeeeeeee-0000-4000-8000-00000000000e';

const flush = () => new Promise((resolve) => { setImmediate(resolve); });

const call = async (handler: any) => {
    const captured: { statusCode?: number; body?: any } = {};
    const res: any = {
        status: (statusCode: number) => {
            captured.statusCode = statusCode;
            return { send: (payload: any) => { captured.body = payload; return payload; } };
        },
    };
    await handler({
        headers: { 'x-userid': INVITEE, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
        params: { id: PACT_ID },
    } as any, res, (() => undefined) as any);
    await flush();
    return captured;
};

const decline = () => call(declinePact);

const member = (userId: string, role: string, status: string) => ({
    userId, role, status, pactId: PACT_ID,
});

describe('declinePact — an invite on a pact nobody has joined yet', () => {
    let leave: sinon.SinonStub;
    let updatePact: sinon.SinonStub;
    let endPact: sinon.SinonStub;
    let getPact: sinon.SinonStub;
    let getMember: sinon.SinonStub;
    let getLinkSeat: sinon.SinonStub;
    let getMembers: sinon.SinonStub;
    let findUser: sinon.SinonStub;

    beforeEach(() => {
        sinon.stub(Store.notifications, 'markReadByAssociation').resolves([] as any);
        // Creator pushes are fire-and-forget; an empty lookup ends them without a send.
        findUser = sinon.stub(Store.users, 'findUser').resolves([] as any);
        sinon.stub(Store.pactJoinRequests, 'getAwaitingCapacityByPactAndRequester').resolves(undefined);
        getMember = sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves(member(INVITEE, 'partner', 'pending') as any);
        leave = sinon.stub(Store.pactMembers, 'leave').resolves({} as any);
        updatePact = sinon.stub(Store.pacts, 'update').resolves({ id: PACT_ID } as any);
        endPact = sinon.stub(Store.pacts, 'abandonDeclined').resolves({ id: PACT_ID, status: 'abandoned' } as any);
        getLinkSeat = sinon.stub(Store.pactLinkSeats, 'getOpenByPactId').resolves(undefined);
        getMembers = sinon.stub(Store.pactMembers, 'getByPactId').resolves([
            member(CREATOR, 'creator', 'pending'),
            member(INVITEE, 'partner', 'pending'),
        ] as any);
        getPact = sinon.stub(Store.pacts, 'getById').resolves({
            id: PACT_ID, creatorUserId: CREATOR, partnerUserId: INVITEE, status: 'pending',
        } as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('ends the pact and closes the member row when nobody else was invited', async () => {
        const captured = await decline();

        expect(captured.statusCode).to.equal(200);
        expect(endPact.calledOnceWithExactly(PACT_ID, 'pending')).to.equal(true);
        expect(leave.calledOnceWithExactly(PACT_ID, INVITEE)).to.equal(true);
    });

    it('still answers 200 when closing the member row fails, because the pact has ended', async () => {
        leave.rejects(new Error('statement timeout'));

        const captured = await decline();

        expect(captured.statusCode).to.equal(200);
        expect(captured.body.status).to.equal('abandoned');
    });

    it('keeps the pact for another invitee who has not answered', async () => {
        getMembers.resolves([
            member(CREATOR, 'creator', 'pending'),
            member(INVITEE, 'partner', 'pending'),
            member(OTHER_INVITEE, 'partner', 'pending'),
        ]);

        const captured = await decline();

        expect(captured.statusCode).to.equal(200);
        expect(endPact.called).to.equal(false);
        expect(leave.calledOnceWithExactly(PACT_ID, INVITEE)).to.equal(true);
        expect(findUser.called, 'the creator is told').to.equal(true);
        // Installed apps offer Accept to whoever this column names
        expect(updatePact.calledOnceWithExactly(PACT_ID, { partnerUserId: null })).to.equal(true);
    });

    it('keeps the pact while a share link is unclaimed, or while it is open to anyone', async () => {
        getLinkSeat.resolves({ id: 'seat-1' } as any);
        expect((await decline()).statusCode).to.equal(200);
        expect(endPact.called).to.equal(false);

        getLinkSeat.resolves(undefined);
        getPact.resolves({
            id: PACT_ID, creatorUserId: CREATOR, partnerUserId: null, status: 'pending', isOpen: true,
        });
        expect((await decline()).statusCode).to.equal(200);
        expect(endPact.called).to.equal(false);
        expect(leave.calledTwice).to.equal(true);
    });

    it('does not end a pact that someone accepted while this decline was running', async () => {
        endPact.resolves(undefined);

        const captured = await decline();

        expect(captured.statusCode).to.equal(200);
        expect(leave.calledOnceWithExactly(PACT_ID, INVITEE)).to.equal(true);
    });

    it('refuses a second answer from someone who already declined, though the pact still names them', async () => {
        getMember.resolves(member(INVITEE, 'partner', 'left'));

        expect((await decline()).statusCode).to.equal(400);
        expect((await call(acceptPact)).statusCode).to.equal(400);
        expect(findUser.called, 'the creator is not told again').to.equal(false);
    });

    it('ends the pact when the other invitees have already said no', async () => {
        getMembers.resolves([
            member(CREATOR, 'creator', 'pending'),
            member(INVITEE, 'partner', 'pending'),
            member(OTHER_INVITEE, 'partner', 'left'),
        ]);

        await decline();

        expect(endPact.calledOnce).to.equal(true);
        expect(leave.calledOnceWithExactly(PACT_ID, INVITEE)).to.equal(true);
    });

    it('changes nothing when the other invitees cannot be read', async () => {
        getMembers.rejects(new Error('statement timeout'));

        const captured = await decline();

        expect(captured.statusCode).to.equal(500);
        expect(endPact.called).to.equal(false);
        expect(leave.called).to.equal(false);
    });
});
