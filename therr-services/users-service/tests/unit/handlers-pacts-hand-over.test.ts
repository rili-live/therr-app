import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as inviteAcceptance from '../../src/handlers/helpers/inviteAcceptance';
import * as handoverNotifications from '../../src/handlers/helpers/handoverNotifications';
import * as pactMemberStats from '../../src/handlers/helpers/pactMemberStats';
import * as pledgeMisses from '../../src/handlers/helpers/pledgeMisses';
import * as savings from '../../src/handlers/helpers/savings';
import * as pactChat from '../../src/handlers/pactChat';
import { getPact, handOverPact } from '../../src/handlers/pacts';

/** `PUT /habits/pacts/:id/host`: the host picks who runs the pact next and stays in it (#3871). */

const HOST = 'aaaaaaaa-0000-4000-8000-00000000000a';
const MEMBER = 'bbbbbbbb-0000-4000-8000-00000000000b';
const INVITED = 'cccccccc-0000-4000-8000-00000000000c';
const PACT_ID = 'eeeeeeee-0000-4000-8000-00000000000e';

const callHandler = async (handler: any, userId: string, body?: any) => {
    const captured: { statusCode?: number; body?: any } = {};
    const res = {
        status: (statusCode: number) => {
            captured.statusCode = statusCode;
            return { send: (payload: any) => { captured.body = payload; return payload; } };
        },
    };
    await handler({
        headers: { 'x-userid': userId, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
        params: { id: PACT_ID },
        body,
    }, res, () => undefined);
    return captured;
};

describe('handing a pact to another member', () => {
    const pact = {
        id: PACT_ID, creatorUserId: HOST, status: 'active', habitGoalId: 'goal-1', habitGoalName: 'Read',
    };
    let getPactById: sinon.SinonStub;
    let handToMember: sinon.SinonStub;
    let notify: sinon.SinonStub;
    let connect: sinon.SinonStub;

    beforeEach(() => {
        getPactById = sinon.stub(Store.pacts, 'getByIdWithDetails').resolves(pact);
        sinon.stub(Store.pactMembers, 'getByPactId').resolves([
            { userId: HOST, role: 'creator', status: 'active' },
            { userId: MEMBER, role: 'partner', status: 'active' },
            { userId: INVITED, role: 'partner', status: 'pending' },
        ]);
        handToMember = sinon.stub(Store.pacts, 'handToMember').resolves({
            id: PACT_ID, creatorUserId: MEMBER, status: 'active', habitGoalId: 'goal-1',
        });
        notify = sinon.stub(handoverNotifications, 'notifyPactHandedOver').resolves();
        connect = sinon.stub(inviteAcceptance, 'ensureCompletedUserConnection').resolves(null);
        sinon.stub(pactMemberStats, 'attachMemberStatsToPact').callsFake(async (value: any) => value);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('makes the member host, keeps the former host in it, and tells people the host stayed', async () => {
        const { statusCode, body } = await callHandler(handOverPact, HOST, { userId: MEMBER });

        expect(statusCode).to.equal(200);
        expect(handToMember.calledOnceWith(PACT_ID, HOST, MEMBER)).to.equal(true);
        expect(body).to.include({ creatorUserId: MEMBER, habitGoalName: 'Read' });
        expect(body.members.map((m: any) => [m.userId, m.role, m.status])).to.deep.equal([
            [HOST, 'partner', 'active'], [MEMBER, 'creator', 'active'], [INVITED, 'partner', 'pending'],
        ]);
        expect(notify.calledOnce).to.equal(true);
        expect(notify.firstCall.args[1]).to.equal(HOST);
        expect(notify.firstCall.args[4]).to.deep.equal({ isHostStaying: true });
        expect(connect.args, 'connected to the active members only').to.deep.equal([[MEMBER, HOST, { isBrokenKept: true }]]);
    });

    it('refuses anyone but the host', async () => {
        expect((await callHandler(handOverPact, MEMBER, { userId: MEMBER })).statusCode).to.equal(403);
        expect(handToMember.called).to.equal(false);
    });

    [
        ['someone only invited', { userId: INVITED }],
        ['themselves', { userId: HOST }],
        ['a stranger', { userId: 'dddddddd-0000-4000-8000-00000000000d' }],
        ['nobody', {}],
    ].forEach(([who, body]) => {
        it(`refuses to hand it to ${who}`, async () => {
            expect((await callHandler(handOverPact, HOST, body)).statusCode).to.equal(400);
            expect(handToMember.called).to.equal(false);
        });
    });

    it('refuses a pact that is not running', async () => {
        getPactById.resolves({ ...pact, status: 'completed' });
        expect((await callHandler(handOverPact, HOST, { userId: MEMBER })).statusCode).to.equal(400);
    });

    it('tells nobody when the pact changed in between', async () => {
        handToMember.resolves(undefined);
        expect((await callHandler(handOverPact, HOST, { userId: MEMBER })).statusCode).to.equal(409);
        expect(notify.called).to.equal(false);
    });

    describe('when members were last active', () => {
        const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000 - 1000);
        let getLastActive: sinon.SinonStub;

        beforeEach(() => {
            sinon.stub(savings, 'withSavingsProgress').callsFake(async (value: any) => value);
            sinon.stub(pactChat, 'attachUnreadMessageCounts').callsFake(async (value: any) => value);
            sinon.stub(pledgeMisses, 'withPledgeOutcomes').callsFake(async (value: any) => value);
            getLastActive = sinon.stub(Store.pactJoinRequests, 'getLastActiveAtByUser').resolves({ [MEMBER]: daysAgo(3) });
        });

        const daysByMember = ({ body }: any) => body.members.map((m: any) => m.daysSinceActive);

        it('is sent to the host, for active members only', async () => {
            expect(daysByMember(await callHandler(getPact, HOST))).to.deep.equal([undefined, 3, undefined]);
            expect(getLastActive.firstCall.args).to.deep.equal([PACT_ID, [MEMBER]]);
        });

        it('is not sent to anyone else', async () => {
            expect(daysByMember(await callHandler(getPact, MEMBER))).to.deep.equal([undefined, undefined, undefined]);
            expect(getLastActive.called).to.equal(false);
        });

        it('does not stop the pact from opening when it cannot be read', async () => {
            getLastActive.rejects(new Error('replica down'));
            const response = await callHandler(getPact, HOST);
            expect(response.statusCode).to.equal(200);
            expect(daysByMember(response)).to.deep.equal([undefined, undefined, undefined]);
        });
    });
});
