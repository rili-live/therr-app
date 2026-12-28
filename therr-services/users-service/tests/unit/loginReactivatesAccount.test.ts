/**
 * Signing in is the only way back for a deactivated account (#3849). While it stays deactivated it
 * gets no reminders and no queued pushes (#3845), so a sign-in that left the flag set would lose
 * the person every one of them without a word.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import { login, loginWithVerifiedPhone, phoneAccountLookup } from '../../src/handlers/auth';
import Store from '../../src/store';
import TherrEventEmitter from '../../src/api/TherrEventEmitter';
import * as userHelpers from '../../src/utilities/userHelpers';
import * as authUserHelpers from '../../src/handlers/helpers/user';
import * as inviteAcceptance from '../../src/handlers/helpers/inviteAcceptance';
import * as recordFunnelMetricModule from '../../src/utilities/recordFunnelMetric';

const PHONE = '+13175551234';
const account = (overrides: any = {}) => ({
    id: 'user-abc',
    email: 'test@test.com',
    userName: 'tester',
    phoneNumber: PHONE,
    accessLevels: [AccessLevels.EMAIL_VERIFIED],
    loginCount: 4,
    settingsIsAccountSoftDeleted: false,
    ...overrides,
});
const DEACTIVATED = account({ settingsIsAccountSoftDeleted: true });

describe('signing in reactivates a deactivated account (#3849)', () => {
    let res: any;
    let updateUser: sinon.SinonStub;
    let byPhone: sinon.SinonStub;
    const headers = { 'x-localecode': 'en-us', 'x-brand-variation': 'habits' };

    /** What the number holds, active and deactivated, answered the way the store does. */
    const stubPhone = (accounts: any[]) => {
        byPhone = sinon.stub(Store.users, 'getAllByPhoneNumber').callsFake(
            (_phone: string, _returning?: any, isDeactivated = false) => Promise.resolve(
                accounts.filter((row) => row.settingsIsAccountSoftDeleted === isDeactivated),
            ),
        );
    };

    const signIn = async (user: any, isValid = true) => {
        sinon.stub(Store.users, 'getUserByConditions').resolves([user]);
        sinon.stub(authUserHelpers, 'validateCredentials').resolves([isValid, user, undefined] as any);
        await login({ headers, body: { userName: 'tester', password: 'x', isSSO: false } } as any, res, (() => undefined) as any);
    };

    beforeEach(() => {
        res = { status: sinon.stub().returnsThis(), send: sinon.stub().returnsThis() };
        updateUser = sinon.stub(Store.users, 'updateUser').resolves([account()]);
        sinon.stub(TherrEventEmitter, 'runThoughtDistributorAlgorithm').resolves({} as any);
        sinon.stub(Store.userOrganizations, 'get').resolves([] as any);
        sinon.stub(Store.users, 'upsertBrandVariation').resolves([] as any);
        sinon.stub(userHelpers, 'createUserToken').returns('id-token' as any);
        sinon.stub(userHelpers, 'createRefreshToken').returns({ token: 'refresh-token' } as any);
        sinon.stub(inviteAcceptance, 'acceptInvitesOnFirstLogin').resolves();
        sinon.stub(recordFunnelMetricModule, 'default').resolves();
    });

    afterEach(() => sinon.restore());

    it('clears the flag on a successful login', async () => {
        await signIn(DEACTIVATED);

        expect(updateUser.calledOnce).to.equal(true);
        expect(updateUser.firstCall.args[0].settingsIsAccountSoftDeleted).to.equal(false);
        expect(updateUser.firstCall.args[1]).to.deep.equal({ id: 'user-abc' });
    });

    it('changes nothing when the password is wrong', async () => {
        await signIn(DEACTIVATED, false);

        expect(res.status.firstCall.args[0]).to.equal(401);
        expect(res.send.firstCall.args[0].message).to.equal('Incorrect username/password combination');
        expect(updateUser.called).to.equal(false);
    });

    it('does not write the flag for an active account', async () => {
        await signIn(account());

        expect(updateUser.firstCall.args[0]).to.not.have.property('settingsIsAccountSoftDeleted');
    });

    it('leaves a blocked account deactivated', async () => {
        await signIn(account({ settingsIsAccountSoftDeleted: true, isBlocked: true }));

        expect(updateUser.firstCall.args[0]).to.not.have.property('settingsIsAccountSoftDeleted');
    });

    it('finds and reactivates a deactivated account by its verified phone number', async () => {
        stubPhone([DEACTIVATED]);

        await loginWithVerifiedPhone({ headers, body: { phoneNumber: PHONE } } as any, res, (() => undefined) as any);

        expect(updateUser.firstCall.args[0].settingsIsAccountSoftDeleted).to.equal(false);
    });

    it('signs in to the active account when the number also has a deactivated one', async () => {
        stubPhone([DEACTIVATED, account({ id: 'new-account' })]);

        await loginWithVerifiedPhone({ headers, body: { phoneNumber: PHONE } } as any, res, (() => undefined) as any);

        expect(updateUser.firstCall.args[1]).to.deep.equal({ id: 'new-account' });
        expect(updateUser.firstCall.args[0]).to.not.have.property('settingsIsAccountSoftDeleted');
    });

    it('lists a deactivated account to a sign-in, but not to a sign-up', async () => {
        stubPhone([DEACTIVATED]);

        await phoneAccountLookup({ headers, body: { phoneNumber: PHONE, isSignIn: true } } as any, res, (() => undefined) as any);
        await phoneAccountLookup({ headers, body: { phoneNumber: PHONE } } as any, res, (() => undefined) as any);

        expect(res.send.firstCall.args[0].accountCount).to.equal(1);
        expect(res.send.secondCall.args[0].accountCount).to.equal(0);
        expect(byPhone.callCount).to.equal(3);
    });
});
