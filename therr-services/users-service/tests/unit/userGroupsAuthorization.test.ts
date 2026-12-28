import { expect } from 'chai';
import sinon from 'sinon';
import { GroupMemberRoles, GroupRequestStatuses } from 'therr-js-utilities/constants';
import * as internalRestRequestModule from 'therr-js-utilities/internal-rest-request';
import Store from '../../src/store';
import { createUserGroup, updateUserGroup } from '../../src/handlers/userGroups';
import UserGroupsStore from '../../src/store/UserGroupsStore';
import * as notifyModule from '../../src/utilities/notifyUserOfUpdate';

const CALLER_ID = 'caller';
const GROUP_ID = 'group-1';
const ROW_ID = 'row-1';

const run = async (handler: any, req: any) => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    await handler({ headers: { 'x-userid': CALLER_ID, 'x-localecode': 'en-us' }, ...req }, res);
    return { status: res.status.args[0][0], body: res.send.args[0][0] };
};

describe('updateUserGroup authorization', () => {
    afterEach(() => {
        sinon.restore();
    });

    /** `target` is the row being changed; `caller` is the caller's own row in that group, if any. */
    const update = async (target: any, caller: any, body: any) => {
        sinon.stub(Store.userGroups, 'getById').resolves(target && { id: ROW_ID, groupId: GROUP_ID, ...target });
        const get = sinon.stub(Store.userGroups, 'get').resolves(caller ? [caller] : []);
        const write = sinon.stub(Store.userGroups, 'update').resolves([{ id: ROW_ID }]);
        sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ data: { id: GROUP_ID, authorId: 'author' } } as any);
        const result = await run(updateUserGroup, { params: { id: ROW_ID }, body });
        return { ...result, get, write };
    };

    const member = { userId: 'other', role: GroupMemberRoles.MEMBER, status: GroupRequestStatuses.APPROVED };
    const ownInvite = { userId: CALLER_ID, role: GroupMemberRoles.MEMBER, status: GroupRequestStatuses.PENDING };

    it('refuses a caller who is not in the group', async () => {
        const { status, write } = await update(member, undefined, { status: GroupRequestStatuses.REMOVED });
        expect(status).to.equal(403);
        expect(write.called).to.be.eq(false);
    });

    it('refuses a plain member, and an admin whose own membership is not approved', async () => {
        const plain = await update(member, { role: GroupMemberRoles.MEMBER, status: GroupRequestStatuses.APPROVED }, { role: GroupMemberRoles.READ_ONLY });
        expect(plain.status).to.equal(403);
        expect(plain.write.called).to.be.eq(false);
        sinon.restore();

        const pending = await update(member, { role: GroupMemberRoles.ADMIN, status: GroupRequestStatuses.PENDING }, { role: GroupMemberRoles.READ_ONLY });
        expect(pending.status).to.equal(403);
        expect(pending.write.called).to.be.eq(false);
    });

    it('refuses making yourself an admin, alone or along with accepting an invite', async () => {
        const alone = await update({ ...ownInvite, status: GroupRequestStatuses.APPROVED }, undefined, { role: GroupMemberRoles.ADMIN });
        expect(alone.status).to.equal(403);
        sinon.restore();

        const withAccept = await update(ownInvite, undefined, { role: GroupMemberRoles.ADMIN, status: GroupRequestStatuses.APPROVED });
        expect(withAccept.status).to.equal(403);
        expect(withAccept.write.called).to.be.eq(false);
    });

    it('refuses approving yourself after a removal', async () => {
        const { status, write } = await update({ ...ownInvite, status: GroupRequestStatuses.REMOVED }, undefined, { status: GroupRequestStatuses.APPROVED });
        expect(status).to.equal(403);
        expect(write.called).to.be.eq(false);
    });

    it('lets the invited person accept their own invite', async () => {
        const { status, write } = await update(ownInvite, undefined, { status: GroupRequestStatuses.APPROVED });
        expect(status).to.equal(201);
        expect(write.args[0]).to.deep.equal([ROW_ID, { role: undefined, status: GroupRequestStatuses.APPROVED }]);
    });

    it('lets an approved admin of that group change a member, but not its creator', async () => {
        const admin = { role: GroupMemberRoles.ADMIN, status: GroupRequestStatuses.APPROVED };
        const allowed = await update(member, admin, { role: GroupMemberRoles.READ_ONLY });
        expect(allowed.status).to.equal(201);
        // The caller's role is read in the row's own group, not in just any group
        expect(allowed.get.args[0][0]).to.deep.equal({ userId: CALLER_ID, groupId: GROUP_ID });
        sinon.restore();

        const creator = await update({ ...member, role: GroupMemberRoles.CREATOR }, admin, { role: GroupMemberRoles.MEMBER });
        expect(creator.status).to.equal(403);
        expect(creator.write.called).to.be.eq(false);
        sinon.restore();

        // How the creator's row really looks: `admin`, like any other admin's
        const author = await update({ ...member, userId: 'author', role: GroupMemberRoles.ADMIN }, admin, { status: GroupRequestStatuses.REMOVED });
        expect(author.status).to.equal(403);
        expect(author.write.called).to.be.eq(false);
    });

    it('answers 404 for an unknown row and 400 for an unknown role, status or an empty change', async () => {
        expect((await update(undefined, undefined, { status: GroupRequestStatuses.APPROVED })).status).to.equal(404);
        for (const body of [{}, { role: 'owner' }, { role: GroupMemberRoles.CREATOR }, { status: 'banned' }]) { // eslint-disable-line no-restricted-syntax
            sinon.restore();
            const { status, write } = await update(member, undefined, body); // eslint-disable-line no-await-in-loop
            expect(status).to.equal(400);
            expect(write.called).to.be.eq(false);
        }
    });
});

describe('createUserGroup on an existing membership', () => {
    afterEach(() => {
        sinon.restore();
    });

    const join = async (existing?: any) => {
        sinon.stub(Store.userGroups, 'get').resolves(existing ? [existing] : []);
        sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ data: { id: GROUP_ID, authorId: 'author', title: 'Walkers' } } as any);
        sinon.stub(Store.users, 'findUsers').resolves([{ id: CALLER_ID, userName: 'caller' }, { id: 'author', userName: 'author' }]);
        const notify = sinon.stub(notifyModule, 'default').resolves();
        const create = sinon.stub(Store.userGroups, 'create').resolves([{ groupId: GROUP_ID, status: GroupRequestStatuses.APPROVED }]);
        const result = await run(createUserGroup, { body: { groupId: GROUP_ID } });
        return { ...result, create, notify };
    };

    it('leaves an approved membership as it is, so a role is never reset', async () => {
        const existing = { groupId: GROUP_ID, role: GroupMemberRoles.READ_ONLY, status: GroupRequestStatuses.APPROVED };
        const {
            status, body, create, notify,
        } = await join(existing);
        expect(status).to.equal(201);
        expect(body).to.deep.equal(existing);
        expect(create.called).to.be.eq(false);
        expect(notify.called).to.be.eq(false);
    });

    it('refuses someone who was removed', async () => {
        const { status, create } = await join({ groupId: GROUP_ID, status: GroupRequestStatuses.REMOVED });
        expect(status).to.equal(403);
        expect(create.called).to.be.eq(false);
    });

    it('still joins a new member, and accepts a pending invite', async () => {
        const fresh = await join();
        expect(fresh.status).to.equal(201);
        expect(fresh.create.args[0][0][0]).to.include({ groupId: GROUP_ID, userId: CALLER_ID, status: GroupRequestStatuses.APPROVED });
        expect(fresh.notify.calledOnce).to.be.eq(true);
        sinon.restore();

        const invited = await join({ groupId: GROUP_ID, status: GroupRequestStatuses.PENDING });
        expect(invited.status).to.equal(201);
        expect(invited.create.calledOnce).to.be.eq(true);
    });
});

describe('leaving a group', () => {
    it('keeps the row of someone who was removed, so leaving is not a way back in', async () => {
        const query = sinon.stub().resolves({ rows: [] });
        await new UserGroupsStore({ read: { query }, write: { query } } as any).delete(GROUP_ID, CALLER_ID);

        expect(query.args[0][0]).to.contain(`"groupId" = '${GROUP_ID}'`);
        expect(query.args[0][0]).to.contain("not \"status\" = 'denied'");
    });
});
