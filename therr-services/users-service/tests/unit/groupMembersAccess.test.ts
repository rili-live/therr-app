import { expect } from 'chai';
import sinon from 'sinon';
import { GroupRequestStatuses } from 'therr-js-utilities/constants';
import * as internalRestRequestModule from 'therr-js-utilities/internal-rest-request';
import Store from '../../src/store';
import { getGroupMembers } from '../../src/handlers/userGroups';

const CALLER_ID = 'caller';
const GROUP_ID = 'group-1';

/** The member list follows the same rule as the group's chat (`getForumAccess` in messages-service). */
describe('who may see the members of a group', () => {
    const members = [{ userId: 'member', groupId: GROUP_ID, status: GroupRequestStatuses.APPROVED }];
    let findUsers: sinon.SinonStub;
    let lookUpGroup: sinon.SinonStub;

    beforeEach(() => {
        findUsers = sinon.stub(Store.users, 'findUsers').resolves([{ id: 'member', userName: 'sam' }]);
        lookUpGroup = sinon.stub(internalRestRequestModule, 'internalRestRequest');
    });

    afterEach(() => {
        sinon.restore();
    });

    const ask = async ({ ownStatus, group, headers }: { ownStatus?: string; group?: any; headers?: any }) => {
        sinon.stub(Store.userGroups, 'get').callsFake(async (conditions: any) => {
            // The real store leaves out a condition without a value, and then matches any member
            if (!('userId' in conditions) || !conditions.userId) return members;
            return ownStatus ? [{ userId: CALLER_ID, status: ownStatus }] : [];
        });
        if (group instanceof Error) {
            lookUpGroup.rejects(group);
        } else {
            lookUpGroup.resolves({ data: group } as any);
        }
        const res: any = {};
        res.status = sinon.stub().returns(res);
        res.send = sinon.stub().returns(res);
        await getGroupMembers({
            headers: headers || { 'x-userid': CALLER_ID, 'x-localecode': 'en-us', 'x-brand-variation': 'habits' },
            params: { id: GROUP_ID },
            query: {},
        }, res);
        return { status: res.status.firstCall.args[0], body: res.send.firstCall.args[0] };
    };

    [GroupRequestStatuses.APPROVED, GroupRequestStatuses.PENDING].forEach((ownStatus) => {
        it(`shows them to someone whose membership is ${ownStatus}, without looking up the group`, async () => {
            const { status, body } = await ask({ ownStatus });
            expect(status).to.equal(200);
            expect(body.userGroups).to.deep.equal([{ ...members[0], user: { id: 'member', userName: 'sam' } }]);
            expect(lookUpGroup.called).to.equal(false);
        });
    });

    it('shows them to anyone for a public group, and to the creator of a private one', async () => {
        expect((await ask({ group: { isPublic: true, authorId: 'other' } })).status).to.equal(200);
        sinon.restore();
        findUsers = sinon.stub(Store.users, 'findUsers').resolves([]);
        lookUpGroup = sinon.stub(internalRestRequestModule, 'internalRestRequest');
        expect((await ask({ group: { isPublic: false, authorId: CALLER_ID } })).status).to.equal(200);
    });

    const notFound: any = Object.assign(new Error('not found'), { response: { status: 404 } });
    ([
        ['a stranger, for a private group', { group: { isPublic: false, authorId: 'other' } }, 403],
        ['someone an admin removed', { ownStatus: GroupRequestStatuses.REMOVED, group: { isPublic: false, authorId: 'other' } }, 403],
        ['anyone, for a group that is not in this app', { group: notFound }, 403],
        ['a request without a user', { headers: {}, group: { isPublic: false } }, 403],
        ['a stranger, when the group cannot be looked up', { group: new Error('timeout') }, 500],
    ] as [string, any, number][]).forEach(([who, args, expected]) => {
        it(`refuses ${who}`, async () => {
            const { status, body } = await ask(args);
            expect(status).to.equal(expected);
            expect(body.userGroups).to.equal(undefined);
            expect(findUsers.called).to.equal(false);
        });
    });
});
