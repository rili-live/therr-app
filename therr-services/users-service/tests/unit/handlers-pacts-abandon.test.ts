import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations, PushNotifications } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as sendEmailAndOrPushModule from '../../src/utilities/sendEmailAndOrPushNotification';
import { abandonPact, completePact, removePactMember } from '../../src/handlers/pacts';

/**
 * `POST /habits/pacts/:id/abandon`.
 *
 * Three regressions:
 *
 *   - Abandoning deactivated every streak row linked to the pact, the partner's included.
 *     `habits.streaks` is one row per (user, habit) that carries across pacts, and nothing ever
 *     re-activated it — so the partner, who did nothing, silently lost that habit's freezes from
 *     their daily streak, its entry in /streaks/active and the digest's at-risk warning.
 *   - A group pact has no `partnerUserId`, so authorizing on the 1:1 columns alone answered
 *     403 to every group member who tried to leave.
 *   - A 1:1 pact the creator adds people to keeps its `partnerUserId`, so the first partner leaving
 *     ended the pact for everyone, and a removed partner could still end it.
 */

const CREATOR = 'aaaaaaaa-0000-4000-8000-00000000000a';
const PARTNER = 'bbbbbbbb-0000-4000-8000-00000000000b';
const GROUP_MEMBER = 'cccccccc-0000-4000-8000-00000000000c';
const STRANGER = 'dddddddd-0000-4000-8000-00000000000d';
const PACT_ID = 'eeeeeeee-0000-4000-8000-00000000000e';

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

const callHandler = async (userId: string, handler: any = abandonPact, params: Record<string, string> = {}) => {
    const { captured, res } = buildRes();
    await handler({
        headers: { 'x-userid': userId, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
        params: { id: PACT_ID, ...params },
    } as any, res, (() => undefined) as any);
    return captured;
};

describe('abandonPact', () => {
    let abandon: sinon.SinonStub;
    let leave: sinon.SinonStub;
    let getByPactId: sinon.SinonStub;
    let update: sinon.SinonStub;
    let deactivate: sinon.SinonStub;

    const stubPact = (pact: Record<string, any>) => {
        sinon.stub(Store.pacts, 'getById').resolves({
            id: PACT_ID, creatorUserId: CREATOR, status: 'active', ...pact,
        } as any);
    };

    beforeEach(() => {
        abandon = sinon.stub(Store.pacts, 'abandon').resolves({ id: PACT_ID, status: 'abandoned' } as any);
        leave = sinon.stub(Store.pactMembers, 'leave').resolves({} as any);
        getByPactId = sinon.stub(Store.pactMembers, 'getByPactId').resolves([]);
        update = sinon.stub(Store.pacts, 'update').resolves({} as any);
        sinon.stub(Store.streaks, 'getByPactId').resolves([{ id: 'streak-partner', userId: PARTNER }] as any);
        deactivate = sinon.stub(Store.streaks, 'deactivate').resolves({} as any);
        // Notifications are fire-and-forget; an empty lookup ends them without a send.
        sinon.stub(Store.users, 'findUser').resolves([] as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('ends a 1:1 pact without deactivating anyone\'s per-habit streak', async () => {
        stubPact({ partnerUserId: PARTNER });

        const captured = await callHandler(CREATOR);

        expect(captured.statusCode).to.equal(200);
        expect(abandon.calledOnceWith(PACT_ID, CREATOR, true)).to.equal(true);
        expect(leave.calledOnceWith(PACT_ID, CREATOR)).to.equal(true);
        expect(deactivate.called, 'deactivated a streak that carries across pacts').to.equal(false);
    });

    it('lets an active group member leave without ending the pact for everyone else', async () => {
        stubPact({ partnerUserId: null });
        getByPactId.resolves([{
            id: 'member-3', userId: GROUP_MEMBER, role: 'partner', status: 'active',
        }]);

        const captured = await callHandler(GROUP_MEMBER);

        expect(captured.statusCode).to.equal(200);
        expect(leave.calledOnceWith(PACT_ID, GROUP_MEMBER)).to.equal(true);
        expect(abandon.called, 'ended the pact for the remaining members').to.equal(false);
        expect(deactivate.called).to.equal(false);
    });

    describe('a host the pact passed to (#3730)', () => {
        const member = (userId: string, role = 'partner') => ({ userId, role, status: 'active' });

        it('leaves it to the next member, who is told in their language', async () => {
            stubPact({ partnerUserId: null, handedOverAt: new Date(), habitGoalId: 'goal-1' });
            getByPactId.resolves([member(CREATOR, 'creator'), member(PARTNER), member(GROUP_MEMBER)]);
            const passToNextMember = sinon.stub(Store.pacts, 'passToNextMember').resolves({
                id: PACT_ID, creatorUserId: PARTNER, habitGoalId: 'goal-1', status: 'active', handedOverAt: new Date(),
            });
            sinon.stub(Store.habitGoals, 'getById').resolves({ name: 'Read' } as any);
            sinon.stub(Store.users, 'findUsers').resolves([{ id: PARTNER, settingsLocale: 'fr-ca' }, { id: GROUP_MEMBER }] as any);
            const enqueue = sinon.stub(Store.notificationQueue, 'enqueue').resolves({ id: 'queued-1' } as any);

            const captured = await callHandler(CREATOR);
            await new Promise((resolve) => { setImmediate(resolve); });

            expect(captured.statusCode).to.equal(200);
            expect(captured.body.creatorUserId).to.equal(PARTNER);
            expect(passToNextMember.calledOnceWith(PACT_ID, CREATOR)).to.equal(true);
            expect(abandon.called, 'ended the pact for the others').to.equal(false);
            expect(enqueue.args.map(([, { userId, payload }]) => [userId, payload?.pactJoinApprovedReason, payload?.locale]))
                .to.deep.equal([[PARTNER, 'hostLeft', 'fr-ca'], [GROUP_MEMBER, 'handoffPartner', 'en-us']]);
        });

        it('does not end the pact when it changed in between', async () => {
            stubPact({ partnerUserId: null, handedOverAt: new Date() });
            getByPactId.resolves([member(CREATOR, 'creator'), member(PARTNER)]);
            sinon.stub(Store.pacts, 'passToNextMember').resolves(undefined);
            const getMember = sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves({ status: 'active' } as any);

            expect((await callHandler(CREATOR)).statusCode).to.equal(500);
            getMember.resolves({ status: 'left' } as any);
            expect((await callHandler(CREATOR)).statusCode, 'the same request, sent twice').to.equal(200);
            expect(abandon.called).to.equal(false);
        });

        it('ends it when nobody else is in it', async () => {
            stubPact({ partnerUserId: null, handedOverAt: new Date() });
            getByPactId.resolves([member(CREATOR, 'creator')]);

            expect((await callHandler(CREATOR)).statusCode).to.equal(200);
            expect(abandon.calledOnceWith(PACT_ID, CREATOR, true)).to.equal(true);
        });
    });

    it('tells the creator a member left, rather than that the pact was declined', async () => {
        stubPact({ partnerUserId: null });
        getByPactId.resolves([{
            id: 'member-3', userId: GROUP_MEMBER, role: 'partner', status: 'active',
        }]);
        const push = sinon.stub(sendEmailAndOrPushModule, 'default').resolves({} as any);

        await callHandler(GROUP_MEMBER);

        expect(push.callCount).to.equal(1);
        // Same type, so installed apps keep its tap route; the reason only selects the copy.
        expect(push.firstCall.args[2]).to.include({
            toUserId: CREATOR,
            type: PushNotifications.Types.pactDeclined,
            pactDeclineReason: 'memberLeft',
        });
    });

    it('names someone without a username by their first name in both pushes', async () => {
        (Store.users.findUser as sinon.SinonStub).resolves([{ userName: null, firstName: 'Sam' }]);
        stubPact({ partnerUserId: null });
        getByPactId.resolves([CREATOR, PARTNER, GROUP_MEMBER].map((id) => ({ userId: id, role: 'partner', status: 'active' })));
        const push = sinon.stub(sendEmailAndOrPushModule, 'default').resolves({} as any);

        await callHandler(GROUP_MEMBER); // leaves
        await callHandler(CREATOR); // ends it for the others

        expect(push.args.map(([, , { toUserId, fromUser }]) => [toUserId, fromUser?.userName]))
            .to.deep.equal([[CREATOR, 'Sam'], [PARTNER, 'Sam'], [GROUP_MEMBER, 'Sam']]);
    });

    it('still refuses someone with no active membership', async () => {
        stubPact({ partnerUserId: null });
        getByPactId.resolves([{
            id: 'member-4', userId: STRANGER, role: 'partner', status: 'left',
        }]);

        const captured = await callHandler(STRANGER);

        expect(captured.statusCode).to.equal(403);
        expect(leave.called).to.equal(false);
        expect(abandon.called).to.equal(false);
    });

    it('still refuses a pact that is not active', async () => {
        stubPact({ partnerUserId: PARTNER, status: 'pending' });

        const captured = await callHandler(PARTNER);

        expect(captured.statusCode).to.equal(400);
        expect(abandon.called).to.equal(false);
    });

    describe('a 1:1 pact the creator has added people to', () => {
        const row = (userId: string, status = 'active') => ({
            id: `member-${userId}`, userId, role: userId === CREATOR ? 'creator' : 'partner', status,
        });
        let push: sinon.SinonStub;

        beforeEach(() => {
            push = sinon.stub(sendEmailAndOrPushModule, 'default').resolves({} as any);
            stubPact({ partnerUserId: PARTNER });
        });

        it('goes on without the first partner when they leave', async () => {
            getByPactId.resolves([row(CREATOR), row(PARTNER), row(GROUP_MEMBER)]);

            const captured = await callHandler(PARTNER);

            expect(captured.statusCode).to.equal(200);
            expect(abandon.called, 'ended the pact for the remaining members').to.equal(false);
            expect(leave.calledOnceWith(PACT_ID, PARTNER)).to.equal(true);
            expect(update.calledOnceWith(PACT_ID, { partnerUserId: null })).to.equal(true);
            expect(push.callCount).to.equal(1);
            expect(push.firstCall.args[2]).to.include({ toUserId: CREATOR, pactDeclineReason: 'memberLeft' });
        });

        it('still ends when the first partner leaves and nobody else has joined', async () => {
            getByPactId.resolves([row(CREATOR), row(PARTNER), row(GROUP_MEMBER, 'pending')]);

            const captured = await callHandler(PARTNER);

            expect(captured.body.status).to.equal('abandoned');
            expect(abandon.calledOnceWith(PACT_ID, PARTNER, false)).to.equal(true);
            expect(update.called).to.equal(false);
            expect(push.callCount).to.equal(1);
            expect(push.firstCall.args[2]).to.include({ toUserId: CREATOR });
            expect(push.firstCall.args[2]).to.not.have.property('pactDeclineReason');
        });

        it('cannot be ended or completed by a partner who was removed', async () => {
            getByPactId.resolves([row(CREATOR), row(PARTNER, 'removed'), row(GROUP_MEMBER)]);
            const complete = sinon.stub(Store.pacts, 'complete').resolves({} as any);

            expect((await callHandler(PARTNER)).statusCode).to.equal(403);
            expect((await callHandler(PARTNER, completePact)).statusCode).to.equal(403);
            expect(abandon.called).to.equal(false);
            expect(complete.called).to.equal(false);
        });

        it('cannot be completed for everyone by a member the pact does not name', async () => {
            getByPactId.resolves([row(CREATOR), row(PARTNER), row(GROUP_MEMBER)]);
            const complete = sinon.stub(Store.pacts, 'complete').resolves({} as any);

            expect((await callHandler(GROUP_MEMBER, completePact)).statusCode).to.equal(403);
            expect(complete.called).to.equal(false);
        });

        it('tells every member still in it when the creator ends it', async () => {
            getByPactId.resolves([
                row(CREATOR), row(PARTNER), row(GROUP_MEMBER), row(STRANGER, 'left'),
            ]);

            await callHandler(CREATOR);

            expect(abandon.calledOnceWith(PACT_ID, CREATOR, true)).to.equal(true);
            expect(push.getCalls().map((call) => call.args[2].toUserId)).to.have.members([PARTNER, GROUP_MEMBER]);
            push.getCalls().forEach((call) => expect(call.args[2].pactDeclineReason).to.equal('groupEnded'));
        });

        it('keeps its members once it has ended, whose won days protect their streaks (#3832)', async () => {
            const remove = sinon.stub(Store.pactMembers, 'remove').resolves({} as any);
            sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves(row(PARTNER) as any);
            sinon.stub(Store.pactMembers, 'countActiveByPactId').resolves(3);
            const getById = Store.pacts.getById as sinon.SinonStub;
            getById.resolves({ ...await getById(PACT_ID), status: 'completed' });

            expect((await callHandler(CREATOR, removePactMember, { userId: PARTNER })).statusCode).to.equal(400);
            expect(remove.called).to.equal(false);
        });

        it('stops naming the first partner once the creator removes them', async () => {
            getByPactId.resolves([row(CREATOR), row(PARTNER, 'removed'), row(GROUP_MEMBER)]);
            sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves(row(PARTNER) as any);
            sinon.stub(Store.pactMembers, 'countActiveByPactId').resolves(3);
            const remove = sinon.stub(Store.pactMembers, 'remove').resolves({} as any);

            await callHandler(CREATOR, removePactMember, { userId: PARTNER });

            expect(remove.calledOnceWith(PACT_ID, PARTNER)).to.equal(true);
            expect(update.calledOnceWith(PACT_ID, { partnerUserId: null })).to.equal(true);
        });

        it('changes nothing for somebody made its host while they were leaving or being removed (#3871)', async () => {
            getByPactId.resolves([row(CREATOR), row(PARTNER), row(GROUP_MEMBER)]);
            leave.resolves(undefined);
            const getById = Store.pacts.getById as sinon.SinonStub;
            const read = await getById(PACT_ID);
            const handedToPartner = () => {
                getById.reset();
                getById.onFirstCall().resolves(read);
                getById.resolves({ ...read, creatorUserId: PARTNER });
            };

            handedToPartner();
            expect((await callHandler(PARTNER)).statusCode).to.equal(500);
            expect(leave.callCount).to.equal(1);

            sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves(row(PARTNER) as any);
            sinon.stub(Store.pactMembers, 'countActiveByPactId').resolves(3);
            const remove = sinon.stub(Store.pactMembers, 'remove').resolves(undefined as any);
            handedToPartner();
            expect((await callHandler(CREATOR, removePactMember, { userId: PARTNER })).statusCode).to.equal(403);
            expect(remove.callCount).to.equal(1);

            expect(update.called).to.equal(false);
            expect(push.called).to.equal(false);
        });

        it('still lets someone leave whose old row carries the wrong role', async () => {
            getByPactId.resolves([row(CREATOR), row(PARTNER), row(GROUP_MEMBER)]);
            leave.onFirstCall().resolves(undefined);

            expect((await callHandler(PARTNER)).statusCode).to.equal(200);
            expect(leave.secondCall.args).to.deep.equal([PACT_ID, PARTNER]);
        });
    });
});
