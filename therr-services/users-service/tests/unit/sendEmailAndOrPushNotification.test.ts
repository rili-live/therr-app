/**
 * Brand-scoped push routing — the guard that decides which app a notification lands in.
 *
 * A device token identifies one app *install*. Therr and Friends with Habits ship from a
 * single Firebase project, so FCM accepts either app's token from either brand's service
 * account: a mis-addressed push does not error, it renders in the wrong app under the wrong
 * name. `resolveDeviceTokenForBrand` is the only thing that prevents it.
 *
 * These tests pin the post-backfill contract: the brand-scoped lookup is authoritative and
 * there is NO fallback to the shared `users.deviceMobileFirebaseToken` column. That fallback
 * is what delivered Friends with Habits evening check-ins to users' Therr installs — the
 * brand had no row, so routing reached for the shared column, which belongs to whichever
 * branded app registered last. `20260904000001_main.userDeviceTokens.backfill.js` migrated
 * the population it legitimately served into real rows; resolving to null for everyone else
 * is the point, not a gap.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import * as internalRestRequestModule from 'therr-js-utilities/internal-rest-request';
import Store from '../../src/store';
import sendEmailAndOrPushNotification, {
    resolveDeviceTokenForBrand,
    resolveDeviceTokensForBrand,
} from '../../src/utilities/sendEmailAndOrPushNotification';

describe('resolveDeviceTokenForBrand', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('queries userDeviceTokens with the requested brand', async () => {
        const stub = sinon.stub(Store.userDeviceTokens, 'getTokensForUser').resolves([
            { token: 'habits-device-token' } as any,
        ]);

        await resolveDeviceTokenForBrand('habits', 'user-1');

        expect(stub.calledOnce).to.equal(true);
        expect(stub.firstCall.args[0]).to.equal('habits');
        expect(stub.firstCall.args[1]).to.equal('user-1');
    });

    it('returns the brand-scoped token when one exists', async () => {
        sinon.stub(Store.userDeviceTokens, 'getTokensForUser').resolves([
            { token: 'habits-device-token' } as any,
        ]);

        const result = await resolveDeviceTokenForBrand('habits', 'user-1');

        expect(result).to.equal('habits-device-token');
    });

    it('returns null when this brand has no registration — never another brand\'s token', async () => {
        // THE regression under test. A user with a Therr install and no `habits` row must
        // resolve to nothing, so the send is skipped as 'no-device-token'. Returning any
        // token here delivers a Habits notification to the user's Therr app.
        const stub = sinon.stub(Store.userDeviceTokens, 'getTokensForUser');
        stub.withArgs('habits', 'user-1').resolves([]);
        stub.withArgs('therr', 'user-1').resolves([{ token: 'therr-device-token' } as any]);

        const result = await resolveDeviceTokenForBrand('habits', 'user-1');

        expect(result).to.equal(null);
    });

    it('returns null rather than a token when the store query throws', async () => {
        // A read-pool blip must not degrade into "send it somewhere". It is logged at
        // error level so an outage stays distinguishable from users with no device.
        sinon.stub(Store.userDeviceTokens, 'getTokensForUser').rejects(new Error('db down'));

        const result = await resolveDeviceTokenForBrand('habits', 'user-1');

        expect(result).to.equal(null);
    });

    it('rejects with the store error when the caller opts in with shouldThrowOnError', async () => {
        // The queue worker's opt-in (#3403): it must tell a failed read from "no device".
        sinon.stub(Store.userDeviceTokens, 'getTokensForUser').rejects(new Error('db down'));

        let caught: any;
        try {
            await resolveDeviceTokenForBrand('habits', 'user-1', { shouldThrowOnError: true });
        } catch (err) {
            caught = err;
        }

        expect(caught?.message).to.equal('db down');
    });

    it('still resolves null for no registration when shouldThrowOnError is set', async () => {
        sinon.stub(Store.userDeviceTokens, 'getTokensForUser').resolves([]);

        const result = await resolveDeviceTokenForBrand('habits', 'user-1', { shouldThrowOnError: true });

        expect(result).to.equal(null);
    });

    it('returns null without querying when brand is empty', async () => {
        // An absent brand is a caller bug. It used to resolve the shared legacy column,
        // which is exactly how a brandless producer leaked into the Therr app.
        const stub = sinon.stub(Store.userDeviceTokens, 'getTokensForUser');

        const result = await resolveDeviceTokenForBrand('', 'user-1');

        expect(stub.called).to.equal(false);
        expect(result).to.equal(null);
    });

    it('returns null without querying when toUserId is empty', async () => {
        const stub = sinon.stub(Store.userDeviceTokens, 'getTokensForUser');

        const result = await resolveDeviceTokenForBrand('habits', '');

        expect(stub.called).to.equal(false);
        expect(result).to.equal(null);
    });
});

describe('resolveDeviceTokensForBrand (multi-user fan-out)', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('queries userDeviceTokens once with all userIds (no N+1)', async () => {
        const stub = sinon.stub(Store.userDeviceTokens, 'getTokensForUsers').resolves([]);

        await resolveDeviceTokensForBrand('habits', [
            { id: 'user-1', deviceMobileFirebaseToken: 'legacy-1' },
            { id: 'user-2', deviceMobileFirebaseToken: 'legacy-2' },
            { id: 'user-3', deviceMobileFirebaseToken: 'legacy-3' },
        ]);

        expect(stub.calledOnce).to.equal(true);
        expect(stub.firstCall.args[0]).to.equal('habits');
        expect(stub.firstCall.args[1]).to.deep.equal(['user-1', 'user-2', 'user-3']);
    });

    it('replaces the legacy token with the brand-scoped one, and nulls the rest', async () => {
        sinon.stub(Store.userDeviceTokens, 'getTokensForUsers').resolves([
            { userId: 'user-1', token: 'habits-token-1' },
            { userId: 'user-3', token: 'habits-token-3' },
        ] as any);

        const result = await resolveDeviceTokensForBrand('habits', [
            { id: 'user-1', deviceMobileFirebaseToken: 'legacy-1' },
            { id: 'user-2', deviceMobileFirebaseToken: 'legacy-2' },
            { id: 'user-3', deviceMobileFirebaseToken: 'legacy-3' },
        ]);

        // user-2 has no habits registration. Their legacy token belongs to whichever
        // branded app registered last, so it must be dropped, not substituted — the
        // caller filters nulls out of the fan-out.
        expect(result[0].deviceMobileFirebaseToken).to.equal('habits-token-1');
        expect(result[1].deviceMobileFirebaseToken).to.equal(null);
        expect(result[2].deviceMobileFirebaseToken).to.equal('habits-token-3');
    });

    it('preserves all other user fields', async () => {
        sinon.stub(Store.userDeviceTokens, 'getTokensForUsers').resolves([
            { userId: 'user-1', token: 'habits-token-1' },
        ] as any);

        const result = await resolveDeviceTokensForBrand('habits', [
            {
                id: 'user-1',
                deviceMobileFirebaseToken: 'legacy-1',
                email: 'a@b.com',
                role: 'admin',
                shouldMuteNotifs: false,
            } as any,
        ]);

        // The fan-out caller passes additional fields (role, shouldMuteNotifs, etc.) that
        // push-notifications-service reads. The token swap must not strip them.
        expect(result[0]).to.deep.include({
            id: 'user-1',
            deviceMobileFirebaseToken: 'habits-token-1',
            email: 'a@b.com',
            role: 'admin',
            shouldMuteNotifs: false,
        });
    });

    it('drops the batch rather than falling back when the store query throws', async () => {
        sinon.stub(Store.userDeviceTokens, 'getTokensForUsers').rejects(new Error('db down'));

        const result = await resolveDeviceTokensForBrand('habits', [
            { id: 'user-1', deviceMobileFirebaseToken: 'legacy-1' },
            { id: 'user-2', deviceMobileFirebaseToken: 'legacy-2' },
        ]);

        // Delivering a group message to everyone's wrong app is worse than delivering it
        // to no one, and the sender is not waiting on the push.
        expect(result[0].deviceMobileFirebaseToken).to.equal(null);
        expect(result[1].deviceMobileFirebaseToken).to.equal(null);
    });

    it('nulls every token when brand is empty (no query)', async () => {
        const stub = sinon.stub(Store.userDeviceTokens, 'getTokensForUsers');

        const result = await resolveDeviceTokensForBrand('', [
            { id: 'user-1', deviceMobileFirebaseToken: 'legacy-1' },
        ]);

        expect(stub.called).to.equal(false);
        expect(result[0].deviceMobileFirebaseToken).to.equal(null);
    });

    it('returns empty input untouched (no query)', async () => {
        const stub = sinon.stub(Store.userDeviceTokens, 'getTokensForUsers');

        const result = await resolveDeviceTokensForBrand('habits', []);

        expect(stub.called).to.equal(false);
        expect(result).to.deep.equal([]);
    });
});

// The push fields are an allow-list, not a passthrough: a field the producer queues but this
// sender does not list is dropped before the push service sees it, and the copy falls back.
describe('sendEmailAndOrPushNotification (push payload)', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('forwards the cycle number, so an auto-continued pact names its real cycle', async () => {
        sinon.stub(Store.userDeviceTokens, 'getTokensForUser').resolves([{ token: 'token-1' }] as any);
        const requestStub = sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ data: {} } as any);
        const findUser = sinon.stub().resolves([{ email: 'a@example.com', isUnclaimed: false }]);

        await sendEmailAndOrPushNotification(findUser as any, {} as any, {
            toUserId: 'user-1',
            locale: 'en-us',
            type: 'pact-auto-continued' as any,
            brandVariation: 'habits',
            whiteLabelOrigin: '',
            pactId: 'pact-2',
            habitName: 'Read',
            durationDays: 30,
            cycleNumber: 4,
        } as any, { shouldSendPushNotification: true, shouldSendEmail: false });

        expect(requestStub.calledOnce).to.equal(true);
        const { data } = requestStub.firstCall.args[1] as any;
        expect(data.cycleNumber).to.equal(4);
        expect(data.durationDays).to.equal(30);
    });

    it('forwards the join token, so a "joined your challenge" tap opens the challenge', async () => {
        sinon.stub(Store.userDeviceTokens, 'getTokensForUser').resolves([{ token: 'token-1' }] as any);
        const requestStub = sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ data: {} } as any);
        const findUser = sinon.stub().resolves([{ email: 'a@example.com', isUnclaimed: false }]);

        await sendEmailAndOrPushNotification(findUser as any, {} as any, {
            toUserId: 'user-1',
            locale: 'en-us',
            type: 'challenge-joined' as any,
            brandVariation: 'habits',
            whiteLabelOrigin: '',
            habitName: 'No spend',
            joinToken: 'AbCdEf123456',
        } as any, { shouldSendPushNotification: true, shouldSendEmail: false });

        const { data } = requestStub.firstCall.args[1] as any;
        expect(data.joinToken).to.equal('AbCdEf123456');
    });

    // #3391: a tokenless push reached FCM, which rejects it ("Exactly one of topic, token or
    // condition is required"), and the push service's 502 was the most frequent push 5xx.
    it('skips the push call when the recipient has no device token for the brand', async () => {
        sinon.stub(Store.userDeviceTokens, 'getTokensForUser').resolves([]);
        const requestStub = sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ data: {} } as any);
        const findUser = sinon.stub().resolves([{ email: 'a@example.com', isUnclaimed: false }]);

        await sendEmailAndOrPushNotification(findUser as any, {} as any, {
            toUserId: 'invitee-1',
            locale: 'en-us',
            type: 'pact-invitation' as any,
            brandVariation: 'habits',
            whiteLabelOrigin: '',
        } as any, { shouldSendPushNotification: true, shouldSendEmail: false });

        expect(requestStub.called, 'no request to push-notifications-service').to.equal(false);
    });

    it('still sends the email when the push is skipped for a missing token', async () => {
        sinon.stub(Store.userDeviceTokens, 'getTokensForUser').resolves([]);
        const requestStub = sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ data: {} } as any);
        // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
        const emailModule = require('../../src/api/email/for-social/retention/sendPendingInviteEmail');
        const emailStub = sinon.stub(emailModule, 'default').resolves();
        const findUser = sinon.stub().resolves([{ email: 'a@example.com', isUnclaimed: false, settingsEmailInvites: true }]);

        await sendEmailAndOrPushNotification(findUser as any, {} as any, {
            toUserId: 'invitee-1',
            locale: 'en-us',
            fromUser: { id: 'sender-1', userName: 'sender' },
            type: 'new-connection-request' as any,
            retentionEmailType: 'new-connection-request' as any,
            brandVariation: 'habits',
            whiteLabelOrigin: '',
        } as any, { shouldSendPushNotification: true, shouldSendEmail: true });

        expect(requestStub.called).to.equal(false);
        expect(emailStub.calledOnce, 'the email still goes out').to.equal(true);
    });
});

// #3073: a store-review / QA account must never push or email a real user.
describe('sendEmailAndOrPushNotification (test-account actor)', () => {
    const testHeaders: any = {
        'x-userid': 'reviewer-1',
        'x-user-access-levels': JSON.stringify(['user.verified', 'user.test.account']),
    };
    const params: any = {
        toUserId: 'stranger-1',
        locale: 'en-us',
        type: 'pact-invitation',
        brandVariation: 'habits',
        whiteLabelOrigin: '',
    };

    afterEach(() => {
        sinon.restore();
    });

    it('sends nothing when a test account targets a non-test user', async () => {
        const lookup = sinon.stub(Store.users, 'getUserById').resolves([{ accessLevels: ['user.verified'] }] as any);
        sinon.stub(Store.userDeviceTokens, 'getTokensForUser').resolves([{ token: 'token-1' }] as any);
        const requestStub = sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ data: {} } as any);
        const findUser = sinon.stub().resolves([{ email: 'a@example.com', isUnclaimed: false }]);

        await sendEmailAndOrPushNotification(findUser as any, testHeaders, params, { shouldSendPushNotification: true, shouldSendEmail: true });

        expect(lookup.calledOnceWith('stranger-1')).to.equal(true);
        expect(findUser.called, 'the recipient is never resolved for sending').to.equal(false);
        expect(requestStub.called, 'no push request').to.equal(false);
    });

    it('still sends between two test accounts, so a two-device review works', async () => {
        sinon.stub(Store.users, 'getUserById').resolves([{ accessLevels: ['user.verified', 'user.test.account'] }] as any);
        sinon.stub(Store.userDeviceTokens, 'getTokensForUser').resolves([{ token: 'token-1' }] as any);
        const requestStub = sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ data: {} } as any);
        const findUser = sinon.stub().resolves([{ email: 'a@example.com', isUnclaimed: false }]);

        await sendEmailAndOrPushNotification(findUser as any, testHeaders, params, { shouldSendPushNotification: true, shouldSendEmail: false });

        expect(requestStub.calledOnce).to.equal(true);
    });

    it('does no extra lookup for an ordinary actor', async () => {
        const lookup = sinon.stub(Store.users, 'getUserById').resolves([]);
        sinon.stub(Store.userDeviceTokens, 'getTokensForUser').resolves([{ token: 'token-1' }] as any);
        const requestStub = sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ data: {} } as any);
        const findUser = sinon.stub().resolves([{ email: 'a@example.com', isUnclaimed: false }]);

        await sendEmailAndOrPushNotification(findUser as any, {
            'x-userid': 'user-1',
            'x-user-access-levels': JSON.stringify(['user.verified']),
        } as any, params, { shouldSendPushNotification: true, shouldSendEmail: false });

        expect(lookup.called).to.equal(false);
        expect(requestStub.calledOnce).to.equal(true);
    });
});

// #3850: pact messages are sent inline, so the queue worker's check for deactivated accounts never saw them.
describe('sendEmailAndOrPushNotification (deactivated recipient)', () => {
    const send = async (type: string, settingsIsAccountSoftDeleted: boolean | null) => {
        sinon.stub(Store.userDeviceTokens, 'getTokensForUser').resolves([{ token: 'token-1' }] as any);
        const requestStub = sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ data: {} } as any);
        const findUser = sinon.stub().resolves([{ email: 'a@example.com', isUnclaimed: false, settingsIsAccountSoftDeleted }]);

        await sendEmailAndOrPushNotification(findUser as any, {} as any, {
            toUserId: 'user-1',
            locale: 'en-us',
            type,
            brandVariation: 'habits',
            whiteLabelOrigin: '',
        } as any);

        expect(findUser.firstCall.args[1], 'the flag is read').to.include('settingsIsAccountSoftDeleted');
        return requestStub;
    };

    afterEach(() => {
        sinon.restore();
    });

    ['pact-invitation', 'pact-nudge', 'pact-accepted', 'pact-declined', 'pact-join-requested', 'pact-join-approved'].forEach((type) => {
        it(`sends no ${type}`, async () => {
            expect((await send(type, true)).called).to.equal(false);
        });
    });

    it('still sends to an account where the column is null', async () => {
        expect((await send('pact-invitation', null)).calledOnce).to.equal(true);
    });

    it('leaves social messages as they were', async () => {
        expect((await send('connection-request-accepted', true)).calledOnce).to.equal(true);
    });
});
