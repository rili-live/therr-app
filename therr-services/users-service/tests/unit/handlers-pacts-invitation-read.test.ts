import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations, Notifications } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as habitCapacityModule from '../../src/handlers/helpers/habitCapacity';
import * as pactMembershipModule from '../../src/handlers/helpers/pactMembership';
import { acceptPact, declinePact } from '../../src/handlers/pacts';

/**
 * #3025: a PACT_INVITATION row was only marked read when the invitee tapped it in the
 * notification list. Accepting or declining anywhere else (the push, the dashboard's pending
 * tab, the pact preview) left it unread forever, so the badge counted an answered invite.
 */

const CREATOR = 'aaaaaaaa-0000-4000-8000-00000000000a';
const PARTNER = 'bbbbbbbb-0000-4000-8000-00000000000b';
const PACT_ID = 'eeeeeeee-0000-4000-8000-00000000000e';

const flush = () => new Promise((resolve) => { setImmediate(resolve); });

const call = async (handler: any, userId: string) => {
    const captured: { statusCode?: number; body?: any } = {};
    const res: any = {
        status: (statusCode: number) => {
            captured.statusCode = statusCode;
            return { send: (payload: any) => { captured.body = payload; return payload; } };
        },
    };
    await handler({
        headers: { 'x-userid': userId, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
        params: { id: PACT_ID },
    } as any, res, (() => undefined) as any);
    await flush();
    return captured;
};

const expectedMark = [BrandVariations.HABITS, {
    userId: PARTNER,
    type: Notifications.Types.PACT_INVITATION,
    associationId: PACT_ID,
}];

describe('pact invitation notification is marked read on accept/decline (#3025)', () => {
    let markRead: sinon.SinonStub;

    beforeEach(() => {
        markRead = sinon.stub(Store.notifications, 'markReadByAssociation').resolves([] as any);
        // Creator notifications are fire-and-forget; an empty lookup ends them without a send.
        sinon.stub(Store.users, 'findUser').resolves([] as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    describe('acceptPact', () => {
        beforeEach(() => {
            sinon.stub(Store.pacts, 'getById').resolves({
                id: PACT_ID, creatorUserId: CREATOR, partnerUserId: PARTNER, status: 'pending',
            } as any);
            sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves({ role: 'partner', status: 'pending' } as any);
            sinon.stub(habitCapacityModule, 'checkHabitCapacityForGoal').resolves(undefined as any);
            sinon.stub(pactMembershipModule, 'activatePactMembership').resolves({ id: PACT_ID, status: 'active' } as any);
            sinon.stub(Store.userAchievements, 'updateAndCreateConsecutive').resolves({ created: [], updated: [] } as any);
        });

        it('marks the invitee\'s PACT_INVITATION rows for the pact read', async () => {
            const captured = await call(acceptPact, PARTNER);

            expect(captured.statusCode).to.equal(200);
            expect(markRead.calledOnceWithExactly(...expectedMark)).to.equal(true);
        });

        it('still answers 200 when marking the notification read fails', async () => {
            markRead.throws(new Error('unknown brand'));

            const captured = await call(acceptPact, PARTNER);

            expect(captured.statusCode).to.equal(200);
            expect(captured.body).to.deep.equal({ id: PACT_ID, status: 'active' });
        });
    });

    describe('declinePact', () => {
        it('marks the row read when a 1:1 invite is declined', async () => {
            sinon.stub(Store.pacts, 'getById').resolves({
                id: PACT_ID, creatorUserId: CREATOR, partnerUserId: PARTNER, status: 'pending',
            } as any);
            sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves(undefined);
            sinon.stub(Store.pacts, 'abandonDeclined').resolves({ id: PACT_ID, status: 'abandoned' } as any);

            const captured = await call(declinePact, PARTNER);

            expect(captured.statusCode).to.equal(200);
            expect(markRead.calledOnceWithExactly(...expectedMark)).to.equal(true);
        });

        it('marks the row read when declining a group pact someone else already activated', async () => {
            sinon.stub(Store.pacts, 'getById').resolves({
                id: PACT_ID, creatorUserId: CREATOR, partnerUserId: null, status: 'active',
            } as any);
            sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves({ role: 'partner', status: 'pending' } as any);
            sinon.stub(Store.pactMembers, 'leave').resolves({} as any);

            const captured = await call(declinePact, PARTNER);

            expect(captured.statusCode).to.equal(200);
            expect(markRead.calledOnceWithExactly(...expectedMark)).to.equal(true);
        });

        it('still answers 200 when marking the notification read fails', async () => {
            sinon.stub(Store.pacts, 'getById').resolves({
                id: PACT_ID, creatorUserId: CREATOR, partnerUserId: PARTNER, status: 'pending',
            } as any);
            sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves(undefined);
            sinon.stub(Store.pacts, 'abandonDeclined').resolves({ id: PACT_ID, status: 'abandoned' } as any);
            markRead.rejects(new Error('db down'));

            const captured = await call(declinePact, PARTNER);

            expect(captured.statusCode).to.equal(200);
        });
    });
});
