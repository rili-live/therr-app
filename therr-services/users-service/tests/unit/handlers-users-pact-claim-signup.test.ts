import { expect } from 'chai';
import sinon from 'sinon';
import { createUser } from '../../src/handlers/users';
import Store from '../../src/store';
import * as authUserHelpers from '../../src/handlers/helpers/user';
import * as pactRedemption from '../../src/handlers/helpers/pactRedemption';
import * as recordFunnelMetricModule from '../../src/utilities/recordFunnelMetric';
import * as pushModule from '../../src/utilities/sendEmailAndOrPushNotification';

/**
 * Signing up through a pact invite joins the pact, and has to leave the same state behind as
 * accepting it in the app. It used to skip the tracking rows (#3739), so the new person got no
 * reminder until their first check-in and an inviter who had archived the habit never got it back.
 */

const NEW_USER = 'aaaaaaaa-0000-4000-8000-00000000000a';
const CREATOR = 'bbbbbbbb-0000-4000-8000-00000000000b';
const PACT_ID = 'pact-1';
const GOAL_ID = 'goal-1';

describe('createUser — signing up through a pact invite', () => {
    let getPact: sinon.SinonStub;
    let activatePact: sinon.SinonStub;
    let activateMember: sinon.SinonStub;
    let track: sinon.SinonStub;
    let revive: sinon.SinonStub;
    let streak: sinon.SinonStub;
    let push: sinon.SinonStub;

    const register = async () => {
        const res: any = { status: sinon.stub().returnsThis(), send: sinon.stub().returnsThis() };
        await createUser({
            headers: { 'x-localecode': 'en-us', 'x-brand-variation': 'habits', 'x-platform': 'mobile' },
            body: { email: 'new@example.com', inviteCode: 'PACT-AB23' },
        } as any, res, (() => undefined) as any);
        return res;
    };

    beforeEach(() => {
        sinon.stub(Store.users, 'findUser').resolves([]);
        sinon.stub(authUserHelpers, 'createUserHelper').resolves({ id: NEW_USER, email: 'new@example.com' } as any);
        sinon.stub(pactRedemption, 'isClaimCodePreVerified').resolves(true);
        sinon.stub(Store.pactMembers, 'findByClaim').resolves({
            id: 'member-1', pactId: PACT_ID, userId: NEW_USER, status: 'pending',
        } as any);
        getPact = sinon.stub(Store.pacts, 'getById').resolves({
            id: PACT_ID, creatorUserId: CREATOR, habitGoalId: GOAL_ID, status: 'pending',
        } as any);
        activatePact = sinon.stub(Store.pacts, 'activate').resolves({ id: PACT_ID, status: 'active' } as any);
        activateMember = sinon.stub(Store.pactMembers, 'activate').resolves({} as any);
        track = sinon.stub(Store.userHabits, 'getOrCreate').resolves({} as any);
        revive = sinon.stub(Store.userHabits, 'reviveArchivedByHabit').resolves(undefined);
        streak = sinon.stub(Store.streaks, 'getOrCreate').resolves({} as any);
        sinon.stub(Store.userConnections, 'getUserConnections').resolves([] as any);
        sinon.stub(Store.userConnections, 'createUserConnection').resolves([] as any);
        sinon.stub(recordFunnelMetricModule, 'default').resolves();
        push = sinon.stub(pushModule, 'default').resolves(undefined as any);
    });

    afterEach(() => sinon.restore());

    it('tracks the habit for the new person, and brings it back for the inviter', async () => {
        const res = await register();

        expect(res.status.firstCall.args[0]).to.equal(201);
        expect(activatePact.calledOnceWithExactly(PACT_ID)).to.equal(true);
        [NEW_USER, CREATOR].forEach((userId) => {
            expect(activateMember.calledWith(PACT_ID, userId)).to.equal(true);
            expect(streak.calledWith(userId, GOAL_ID, PACT_ID)).to.equal(true);
            expect(track.calledWith(userId, GOAL_ID)).to.equal(true);
            expect(revive.calledWith(userId, GOAL_ID)).to.equal(true);
        });
        expect(push.firstCall.args[2].toUserId).to.equal(CREATOR);
    });

    it('touches only the new person in a group pact already running', async () => {
        getPact.resolves({
            id: PACT_ID, creatorUserId: CREATOR, habitGoalId: GOAL_ID, status: 'active',
        } as any);
        await register();

        expect(activatePact.called).to.equal(false);
        expect(track.calledOnceWithExactly(NEW_USER, GOAL_ID)).to.equal(true);
        expect(revive.neverCalledWith(CREATOR, GOAL_ID)).to.equal(true);
    });

    it('does not bring a finished pact back to life', async () => {
        getPact.resolves({
            id: PACT_ID, creatorUserId: CREATOR, habitGoalId: GOAL_ID, status: 'abandoned',
        } as any);
        const res = await register();

        expect(res.status.firstCall.args[0]).to.equal(201);
        expect(activatePact.called).to.equal(false);
        expect(activateMember.called).to.equal(false);
        expect(track.called).to.equal(false);
    });
});
