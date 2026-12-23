import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations, PushNotifications } from 'therr-js-utilities/constants';
import { predictAndSendPushNotification } from '../../../src/handlers/notifications';

/**
 * "{name} joined your challenge" has to open that challenge. The body fields are an allow-list at
 * two hops (this handler, then the FCM data map), and a field missing from either is dropped with
 * no error — so this drives the real handler and reads what would reach the device.
 */
const sendAndCapture = async (body: Record<string, any>): Promise<any> => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
    const { Messaging } = require('firebase-admin/messaging');
    const original = Messaging.prototype.send;
    const sendStub = sinon.stub().resolves('message-id');
    Messaging.prototype.send = sendStub;
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    try {
        await predictAndSendPushNotification({
            headers: { 'x-brand-variation': BrandVariations.HABITS, 'x-localecode': 'en-us', 'x-userid': '' },
            body: {
                toUserDeviceToken: 'token-abc',
                toUserId: 'creator-1',
                type: PushNotifications.Types.challengeJoined,
                fromUser: { id: 'joiner-1', userName: 'sam' },
                habitName: 'No spend',
                ...body,
            },
        } as any, res, () => undefined);
    } finally {
        Messaging.prototype.send = original;
    }
    expect(res.status.firstCall.args[0]).to.equal(201);
    return sendStub.firstCall.args[0];
};

describe('predictAndSendPushNotification — challengeJoined', () => {
    it('carries the join token to the device', async () => {
        const message = await sendAndCapture({ joinToken: 'AbCdEf123456' });

        expect(message.data.joinToken).to.equal('AbCdEf123456');
        expect(message.data.type).to.equal(PushNotifications.Types.challengeJoined);
    });

    it('omits it for a row queued before the producer sent one', async () => {
        const message = await sendAndCapture({});

        expect(message.data).to.not.have.property('joinToken');
    });
});
