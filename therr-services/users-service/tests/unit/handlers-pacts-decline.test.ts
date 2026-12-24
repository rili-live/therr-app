/* eslint-disable @typescript-eslint/no-explicit-any */
import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { declinePact } from '../../src/handlers/pacts';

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

const decline = async () => {
    const captured: { statusCode?: number; body?: any } = {};
    const res: any = {
        status: (statusCode: number) => {
            captured.statusCode = statusCode;
            return { send: (payload: any) => { captured.body = payload; return payload; } };
        },
    };
    await declinePact({
        headers: { 'x-userid': INVITEE, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
        params: { id: PACT_ID },
    } as any, res, (() => undefined) as any);
    await flush();
    return captured;
};

const member = (userId: string, role: string, status: string) => ({
    userId, role, status, pactId: PACT_ID,
});

describe('declinePact — an invite on a pact nobody has joined yet', () => {
    let leave: sinon.SinonStub;
    let updatePact: sinon.SinonStub;
    let getMembers: sinon.SinonStub;
    let findUser: sinon.SinonStub;

    beforeEach(() => {
        sinon.stub(Store.notifications, 'markReadByAssociation').resolves([] as any);
        // Creator pushes are fire-and-forget; an empty lookup ends them without a send.
        findUser = sinon.stub(Store.users, 'findUser').resolves([] as any);
        sinon.stub(Store.pactJoinRequests, 'getAwaitingCapacityByPactAndRequester').resolves(undefined);
        sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves(member(INVITEE, 'partner', 'pending') as any);
        leave = sinon.stub(Store.pactMembers, 'leave').resolves({} as any);
        updatePact = sinon.stub(Store.pacts, 'update').resolves({ id: PACT_ID, status: 'abandoned' } as any);
        getMembers = sinon.stub(Store.pactMembers, 'getByPactId').resolves([
            member(CREATOR, 'creator', 'pending'),
            member(INVITEE, 'partner', 'pending'),
        ] as any);
        sinon.stub(Store.pacts, 'getById').resolves({
            id: PACT_ID, creatorUserId: CREATOR, partnerUserId: INVITEE, status: 'pending',
        } as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('ends the pact and closes the member row when nobody else was invited', async () => {
        const captured = await decline();

        expect(captured.statusCode).to.equal(200);
        expect(updatePact.calledOnceWithExactly(PACT_ID, { status: 'abandoned', endReason: 'abandoned_partner' })).to.equal(true);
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
        expect(updatePact.called).to.equal(false);
        expect(leave.calledOnceWithExactly(PACT_ID, INVITEE)).to.equal(true);
        expect(findUser.called, 'the creator is told').to.equal(true);
    });

    it('ends the pact when the other invitees have already said no', async () => {
        getMembers.resolves([
            member(CREATOR, 'creator', 'pending'),
            member(INVITEE, 'partner', 'pending'),
            member(OTHER_INVITEE, 'partner', 'left'),
        ]);

        await decline();

        expect(updatePact.calledOnce).to.equal(true);
        expect(leave.calledOnceWithExactly(PACT_ID, INVITEE)).to.equal(true);
    });

    it('changes nothing when the other invitees cannot be read', async () => {
        getMembers.rejects(new Error('statement timeout'));

        const captured = await decline();

        expect(captured.statusCode).to.equal(500);
        expect(updatePact.called).to.equal(false);
        expect(leave.called).to.equal(false);
    });
});
