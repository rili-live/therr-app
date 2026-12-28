import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels, PushNotifications } from 'therr-js-utilities/constants';
import * as internalRestRequestModule from 'therr-js-utilities/internal-rest-request';
import Store from '../../src/store';
import { notifyGroupMembers } from '../../src/handlers/userGroups';
import { MAX_MENTION_NOTIFICATIONS } from '../../src/handlers/helpers/mentionNotifications';
import * as pushModule from '../../src/utilities/sendEmailAndOrPushNotification';

/** Who hears about a group chat message, and as what, when it tags someone (#3761). */
describe('notifyGroupMembers and @username tags', () => {
    interface IMember { id: string; [key: string]: any }

    const notify = async (message: any, members: IMember[], {
        membership = {}, accessLevels = [] as string[], tokenless = [] as string[], failSave = false, failSender = false,
    } = {}) => {
        const request = sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ data: { title: 'Runners' } } as any);
        sinon.stub(Store.userGroups, 'get').resolves(members.map(({ id }) => ({ userId: id, ...(membership as any)[id] })));
        sinon.stub(Store.users, 'findUsers').resolves(members.map((member) => ({ userName: member.id, email: `${member.id}@example.com`, ...member })) as any);
        const getUserById = sinon.stub(Store.users, 'getUserById');
        if (failSender) {
            getUserById.rejects(new Error('read pool exhausted'));
        } else {
            getUserById.callsFake((async (id: string) => [id === 'sender'
                ? { userName: 'sam' }
                : { accessLevels: members.find((member) => member.id === id)?.accessLevels }]) as any);
        }
        const save = sinon.stub(Store.notifications, 'createNotification');
        if (failSave) {
            save.rejects(new Error('write pool exhausted'));
        } else {
            save.resolves([{}] as any);
        }
        sinon.stub(pushModule, 'resolveDeviceTokensForBrand').callsFake(async (_brand: any, users: any) => users
            .map((user: any) => ({ ...user, deviceMobileFirebaseToken: tokenless.includes(user.id) ? null : `token-${user.id}` })));

        let statusCode = 0;
        await new Promise((resolve) => {
            const res: any = { status: (code: number) => { statusCode = code; return res; }, send: resolve };
            notifyGroupMembers({
                headers: { 'x-userid': 'sender', 'x-brand-variation': 'therr', 'x-user-access-levels': JSON.stringify(accessLevels) },
                body: {
                    groupId: 'group-1', groupName: 'A name the client sent', excludedMembers: ['sender'], message,
                },
            }, res);
        });

        const pushes = request.getCalls()
            .filter((call) => call.args[1].url?.endsWith('/notifications/send-multiple'))
            .map((call) => call.args[1].data);
        const idsOf = (isMention: boolean) => pushes
            .filter((push) => push.isMention === isMention)
            .flatMap((push) => push.users.map((user: any) => user.id));

        return {
            statusCode, pushes, mentioned: idsOf(true), usual: idsOf(false), saved: save.getCalls().map((call) => call.args[1]),
        };
    };

    afterEach(() => {
        sinon.restore();
    });

    it('tells a tagged member who wrote it and where, once, and the others as before', async () => {
        const {
            pushes, mentioned, usual, saved,
        } = await notify('are you in, @Pat? @stranger', [{ id: 'pat' }, { id: 'olly' }]);

        expect(mentioned).to.deep.equal(['pat']);
        expect(usual).to.deep.equal(['olly']);
        const mentionPush = pushes.find((push) => push.isMention);
        expect(mentionPush.type).to.equal(PushNotifications.Types.newGroupMessage);
        expect(mentionPush.fromUserDetails).to.deep.equal({ id: 'sender', userName: 'sam' });
        expect(pushes.map((push) => push.groupDetails.name)).to.deep.equal(['Runners', 'Runners']);
        expect(saved).to.have.length(1);
        expect(saved[0]).to.deep.include({
            userId: 'pat',
            type: 'GROUP_MENTION',
            associationId: 'group-1',
            messageParams: { groupId: 'group-1', groupName: 'Runners', fromUserName: 'sam' },
        });
    });

    [undefined, null, 42, 'no tags here', 'mail pat@olly.com'].forEach((message) => {
        it(`sends everyone the usual push for ${JSON.stringify(message)}`, async () => {
            const { mentioned, usual, saved } = await notify(message, [{ id: 'pat' }, { id: 'olly' }, { id: 'noname', userName: null }]);

            expect(mentioned).to.deep.equal([]);
            expect(usual).to.deep.equal(['pat', 'olly', 'noname']);
            expect(saved).to.deep.equal([]);
        });
    });

    it('gives someone who turned mention pushes off the usual push, and the in-app notification', async () => {
        const { mentioned, usual, saved } = await notify('@pat', [{ id: 'pat', settingsPushMentions: false }]);

        expect(mentioned).to.deep.equal([]);
        expect(usual).to.deep.equal(['pat']);
        expect(saved).to.have.length(1);
    });

    it('tells someone who blocked the sender nothing, tagged or not', async () => {
        const { mentioned, usual, saved } = await notify('@pat', [
            { id: 'pat', blockedUsers: ['sender'] }, { id: 'olly', blockedUsers: ['sender'] }, { id: 'kim', blockedUsers: ['pat'] },
        ]);

        expect([mentioned, usual, saved]).to.deep.equal([[], ['kim'], []]);
    });

    it('keeps a muted chat quiet for the person tagged', async () => {
        const { mentioned, pushes, saved } = await notify('@pat', [{ id: 'pat' }], { membership: { pat: { shouldMuteNotifs: true } } });

        expect([mentioned, saved]).to.deep.equal([[], []]);
        // push-notifications-service drops the muted ones
        expect(pushes[0].users[0].shouldMuteNotifs).to.equal(true);
    });

    it('saves the in-app notification of someone without a device', async () => {
        const { pushes, saved } = await notify('@pat', [{ id: 'pat' }], { tokenless: ['pat'] });

        expect(pushes).to.deep.equal([]);
        expect(saved).to.have.length(1);
    });

    it('still sends the pushes when the sender or the in-app notification fails', async () => {
        const {
            statusCode, mentioned, usual, pushes,
        } = await notify('@pat', [{ id: 'pat' }, { id: 'olly' }], { failSave: true, failSender: true });

        expect([statusCode, mentioned, usual]).to.deep.equal([200, ['pat'], ['olly']]);
        // Each reader gets the fallback name in their own language, so none is sent
        expect(pushes.find((push) => push.isMention).fromUserDetails.userName).to.equal(undefined);
    });

    it('limits how many people one message can tell that they were tagged', async () => {
        const members = Array.from({ length: MAX_MENTION_NOTIFICATIONS + 2 }, (_, index) => ({ id: `member${index}` }));
        const { mentioned, usual, saved } = await notify(members.map(({ id }) => `@${id}`).join(' '), members);

        expect(mentioned).to.have.length(MAX_MENTION_NOTIFICATIONS);
        expect(saved).to.have.length(MAX_MENTION_NOTIFICATIONS);
        expect(usual).to.have.length(2);
    });

    it('a store-review account tags only other test accounts', async () => {
        const { mentioned, usual, saved } = await notify('@pat @tess', [
            { id: 'pat', accessLevels: [AccessLevels.EMAIL_VERIFIED] }, { id: 'tess', accessLevels: [AccessLevels.TEST_ACCOUNT] },
        ], { accessLevels: [AccessLevels.TEST_ACCOUNT] });

        expect([mentioned, usual, saved.map(({ userId }) => userId)]).to.deep.equal([['tess'], [], ['tess']]);
    });

    it('passes on nothing about a member that the push does not need', async () => {
        const { pushes } = await notify('@pat', [{ id: 'pat', blockedUsers: ['kim'], accessLevels: [] }]);

        expect(pushes[0].users[0]).to.not.have.any.keys('blockedUsers', 'accessLevels', 'userName', 'settingsPushMentions');
    });
});
