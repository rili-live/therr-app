import { expect } from 'chai';
import sinon from 'sinon';
import { GroupMemberRoles, GroupRequestStatuses } from 'therr-js-utilities/constants';
import * as internalRestRequestModule from 'therr-js-utilities/internal-rest-request';
import Store from '../../src/store';
import { deleteUserGroup, internalEndNonMemberAccess, updateUserGroup } from '../../src/handlers/userGroups';
import * as publishModule from '../../src/store/publishGroupAccessEnded';

const CALLER_ID = 'caller';
const GROUP_ID = 'group-1';
const ROW_ID = 'row-1';

const flush = () => new Promise((resolve) => { setImmediate(resolve); });

describe('ending live chat access when a membership ends (#3682)', () => {
    let publish: sinon.SinonStub;

    beforeEach(() => {
        publish = sinon.stub(publishModule, 'default').resolves();
    });

    afterEach(() => {
        sinon.restore();
    });

    const run = async (handler: any, req: any) => {
        const res: any = {};
        res.status = sinon.stub().returns(res);
        res.send = sinon.stub().returns(res);
        await handler({
            headers: { 'x-userid': CALLER_ID, 'x-localecode': 'en-us', 'x-brand-variation': 'habits' },
            ...req,
        }, res);
        await flush();
        return res.status.args[0][0];
    };

    const stubGroup = (isPublic: boolean) => sinon.stub(internalRestRequestModule, 'internalRestRequest')
        .resolves({ data: { id: GROUP_ID, authorId: 'author', isPublic } } as any);

    const leave = (rows: any[]) => {
        sinon.stub(Store.userGroups, 'delete').resolves(rows);
        return run(deleteUserGroup, { params: { id: GROUP_ID.toUpperCase() } });
    };

    const updateMember = (body: any) => {
        sinon.stub(Store.userGroups, 'getById').resolves({
            id: ROW_ID, groupId: GROUP_ID, userId: 'other', role: GroupMemberRoles.MEMBER, status: GroupRequestStatuses.APPROVED,
        });
        sinon.stub(Store.userGroups, 'get').resolves([{ role: GroupMemberRoles.ADMIN, status: GroupRequestStatuses.APPROVED }]);
        sinon.stub(Store.userGroups, 'update').resolves([{ id: ROW_ID }]);
        return run(updateUserGroup, { params: { id: ROW_ID }, body });
    };

    it('publishes for the person who leaves a private group, in the brand of the request', async () => {
        stubGroup(false);

        expect(await leave([{ id: ROW_ID, groupId: GROUP_ID }])).to.equal(201);
        expect(publish.args).to.deep.equal([[{ brandVariation: 'habits', groupId: GROUP_ID, userId: CALLER_ID }]]);
    });

    it('publishes for the removed member, not for the admin who removed them', async () => {
        stubGroup(false);

        expect(await updateMember({ status: GroupRequestStatuses.REMOVED })).to.equal(201);
        expect(publish.args).to.deep.equal([[{ brandVariation: 'habits', groupId: GROUP_ID, userId: 'other' }]]);
    });

    it('leaves a public group\'s chat alone, because anyone may read it', async () => {
        stubGroup(true);

        await leave([{ id: ROW_ID, groupId: GROUP_ID }]);
        expect(publish.called).to.be.eq(false);
    });

    it('publishes when it cannot tell whether the group is private', async () => {
        sinon.stub(internalRestRequestModule, 'internalRestRequest').rejects(new Error('messages-service is down'));

        expect(await leave([{ id: ROW_ID, groupId: GROUP_ID }])).to.equal(201);
        expect(publish.calledOnce).to.be.eq(true);
    });

    it('publishes nothing when no membership ended', async () => {
        stubGroup(false);

        await leave([]);
        await updateMember({ role: GroupMemberRoles.READ_ONLY });
        expect(publish.called).to.be.eq(false);
    });

    it('keeps the members, the invited and the creator when a group is made private (#3684)', async () => {
        const get = sinon.stub(Store.userGroups, 'get').resolves([{ userId: 'member' }, { userId: 'invited' }, { userId: CALLER_ID }]);

        expect(await run(internalEndNonMemberAccess, { body: { groupId: GROUP_ID } })).to.equal(202);
        expect(get.args[0]).to.deep.equal([
            { groupId: GROUP_ID, status: GroupRequestStatuses.APPROVED },
            { returning: 'simple', shouldIncludePending: true },
        ]);
        expect(publish.args).to.deep.equal([[{
            brandVariation: 'habits', groupId: GROUP_ID, keepUserIds: [CALLER_ID, 'member', 'invited'],
        }]]);
    });

    it('takes nobody out when the members can\'t be read', async () => {
        sinon.stub(Store.userGroups, 'get').rejects(new Error('timeout'));

        expect(await run(internalEndNonMemberAccess, { body: { groupId: GROUP_ID } })).to.equal(500);
        expect(publish.called).to.be.eq(false);
    });
});
