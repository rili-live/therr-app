import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import * as internalRestRequestModule from 'therr-js-utilities/internal-rest-request';
import Store from '../../src/store';
import { notifyGroupMembers } from '../../src/handlers/userGroups';
import * as pushModule from '../../src/utilities/sendEmailAndOrPushNotification';

/** A store-review account's group message must not push to real members of the group (#3073). */
describe('notifyGroupMembers and test accounts', () => {
    const REAL = { id: 'real-1', email: 'real@example.com', accessLevels: [AccessLevels.EMAIL_VERIFIED] };
    const TEST = { id: 'test-1', email: 'test@example.com', accessLevels: [AccessLevels.TEST_ACCOUNT] };

    const pushedUsers = async (accessLevels: string[]) => {
        const request = sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ data: { title: 'Group' } } as any);
        sinon.stub(Store.userGroups, 'get').resolves([{ userId: REAL.id }, { userId: TEST.id }]);
        sinon.stub(Store.users, 'findUsers').resolves([REAL, TEST]);
        sinon.stub(pushModule, 'resolveDeviceTokensForBrand').callsFake(async (_brand: any, users: any) => users
            .map((user: any) => ({ ...user, deviceMobileFirebaseToken: `token-${user.id}` })));

        await new Promise((resolve) => {
            const res: any = { status: () => res, send: resolve };
            notifyGroupMembers({
                headers: { 'x-userid': 'sender-1', 'x-user-access-levels': JSON.stringify(accessLevels) },
                body: { groupId: 'group-1' },
            }, res);
        });

        return request.getCalls()
            .filter((call) => call.args[1].url?.endsWith('/notifications/send-multiple'))
            .flatMap((call) => call.args[1].data.users);
    };

    afterEach(() => {
        sinon.restore();
    });

    it('pushes only to other test accounts when the sender is one', async () => {
        const users = await pushedUsers([AccessLevels.TEST_ACCOUNT]);
        expect(users.map((user) => user.id)).to.deep.equal([TEST.id]);
    });

    it('pushes to every member for a real sender, without forwarding access levels', async () => {
        const users = await pushedUsers([AccessLevels.EMAIL_VERIFIED]);
        expect(users.map((user) => user.id)).to.deep.equal([REAL.id, TEST.id]);
        users.forEach((user) => expect(user).to.not.have.property('accessLevels'));
    });
});
