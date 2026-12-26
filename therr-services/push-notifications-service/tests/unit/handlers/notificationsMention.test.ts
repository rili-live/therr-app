import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations, PushNotifications } from 'therr-js-utilities/constants';
import { predictAndSendMultiPushNotification, predictAndSendPushNotification } from '../../../src/handlers/notifications';

/** Both handlers forward only the fields they name, so `isMention` has to reach the text on the device (#3761). */
const capture = async (handler: any, brand: BrandVariations, body: Record<string, any>): Promise<any> => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
    const { Messaging } = require('firebase-admin/messaging');
    const original = Messaging.prototype.send;
    const sendStub = sinon.stub().resolves('message-id');
    Messaging.prototype.send = sendStub;
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    try {
        await handler({ headers: { 'x-brand-variation': brand, 'x-localecode': 'en-us', 'x-userid': 'sender' }, body }, res, () => undefined);
    } finally {
        Messaging.prototype.send = original;
    }
    return sendStub.firstCall.args[0].data;
};

describe('pushes for being tagged in a chat', () => {
    it('says so in pact chat', async () => {
        const data = await capture(predictAndSendPushNotification, BrandVariations.HABITS, {
            toUserDeviceToken: 'token-abc',
            toUserId: 'user-1',
            type: PushNotifications.Types.pactMessage,
            fromUserName: 'sam',
            messagePreview: 'are you in, @pat?',
            isMention: true,
        });

        expect(data.notificationBody).to.equal('sam mentioned you: are you in, @pat?');
    });

    it('says so in a group chat, in the language of the person tagged', async () => {
        const data = await capture(predictAndSendMultiPushNotification, BrandVariations.THERR, {
            users: [{ id: 'user-1', deviceMobileFirebaseToken: 'token-abc', settingsLocale: 'es' }],
            type: PushNotifications.Types.newGroupMessage,
            groupDetails: { id: 'group-1', name: 'Runners' },
            fromUserDetails: { id: 'sender', userName: 'sam' },
            isMention: true,
        });

        expect(data.notificationBody).to.equal('sam te mencionó en Runners');
        expect(data.groupId).to.equal('group-1');
    });
});
