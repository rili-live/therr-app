import { expect } from 'chai';
import sinon from 'sinon';
import { Notifications } from 'therr-js-utilities/constants';
import * as internalRestRequestModule from 'therr-js-utilities/internal-rest-request';
import * as achievements from '../../src/handlers/helpers/achievements';
import * as reactionsApi from '../../src/api/reactions';
import userMetricsService from '../../src/api/userMetricsService';
import * as push from '../../src/utilities/sendEmailAndOrPushNotification';
import { createThought } from '../../src/handlers/thoughts';
import { MAX_MENTION_NOTIFICATIONS } from '../../src/handlers/helpers/mentionNotifications';
import Store from '../../src/store';

const AUTHOR_ID = 'author-id';
const PARENT_ID = 'parent-id';
const ROOT_ID = 'root-id';
const POST_ID = 'new-post-id';

const taggedUser = (userName: string, overrides: any = {}) => ({
    id: `${userName}-id`, userName, isBlocked: false, settingsPushMentions: true, settingsLocale: 'en-us', ...overrides,
});

describe('people tagged in a post, reply or repost (#3760)', () => {
    let createStub: sinon.SinonStub;
    let getTaggedStub: sinon.SinonStub;
    let getThreadStub: sinon.SinonStub;
    let notificationStub: sinon.SinonStub;
    let pushStub: sinon.SinonStub;
    let reactionsStub: sinon.SinonStub;

    const post = async (body: any, stored: any = {}, headers: any = {}) => {
        const res: any = {};
        res.status = sinon.stub().returns(res);
        res.send = sinon.stub().returns(res);
        createStub.resolves([{
            id: POST_ID, fromUserId: AUTHOR_ID, isPublic: !body.parentId, parentId: body.parentId, ...stored,
        }]);

        await createThought({
            headers: {
                'x-userid': AUTHOR_ID, 'x-brand-variation': 'habits', 'x-localecode': 'en-us', ...headers,
            },
            body,
        } as any, res);
        // Notifying runs on its own promise chain, after the answer
        await new Promise((resolve) => { setTimeout(resolve, 5); });

        return res.status.firstCall?.args[0];
    };

    const mentions = () => notificationStub.args.map(([, params]) => params).filter(({ type }) => type === Notifications.Types.THOUGHT_MENTION);
    const notifiedIds = () => mentions().map(({ userId }) => userId);
    const mentionPushes = () => pushStub.args.filter(([, , { type }]) => type === 'new-thought-mention');

    beforeEach(() => {
        createStub = sinon.stub(Store.thoughts, 'create');
        sinon.stub(Store.thoughts, 'get').resolves([]);
        sinon.stub(Store.thoughts, 'getById').resolves({
            thoughts: [{ id: PARENT_ID, fromUserId: 'poster-id', isPublic: true }], users: {},
        } as any);
        sinon.stub(Store.thoughts, 'attachRepostDetails').callsFake(async (brand, thoughts) => thoughts as any);
        getThreadStub = sinon.stub(Store.thoughts, 'getThread').resolves([{ id: PARENT_ID, fromUserId: 'poster-id', isPublic: true }]);
        getTaggedStub = sinon.stub(Store.users, 'getTaggedUsers').resolves([taggedUser('sam')]);
        sinon.stub(Store.users, 'getUserById').resolves([{ userName: 'alex' }] as any);
        notificationStub = sinon.stub(Store.notifications, 'createNotification').resolves([{}] as any);
        pushStub = sinon.stub(push, 'default').resolves({});
        reactionsStub = sinon.stub(reactionsApi, 'findReactionsByUser').resolves({});
        sinon.stub(reactionsApi, 'hasUserReacted').resolves(true);
        sinon.stub(userMetricsService, 'uploadMetric').resolves({} as any);
        sinon.stub(achievements, 'createOrUpdateAchievement').resolves({} as any);
        sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ data: {} } as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('sends one in-app notification and one push for a public post, and opens that post', async () => {
        expect(await post({ message: 'hi @Sam and @sam', isPublic: true })).to.equal(201);

        expect(getTaggedStub.args[0]).to.deep.equal([AUTHOR_ID, ['sam'], 'habits']);
        expect(notifiedIds()).to.deep.equal(['sam-id']);
        expect(mentions()[0]).to.deep.include({ associationId: POST_ID, messageLocaleKey: 'notifications.newThoughtMention' });
        expect(mentions()[0].messageParams).to.deep.include({ thoughtId: POST_ID, contentUserId: AUTHOR_ID, fromUserName: 'alex' });
        expect(mentionPushes()).to.have.lengthOf(1);
        expect(mentionPushes()[0][3]).to.deep.equal({ shouldSendPushNotification: true, shouldSendEmail: false });
    });

    it('notifies nobody about a private post', async () => {
        await post({ message: 'hi @sam' }, { isPublic: false });

        expect(notifiedIds()).to.deep.equal([]);
    });

    it('notifies nobody about a mature post, which nobody can open', async () => {
        await post({ message: 'hi @sam', isPublic: true }, { isMatureContent: true });
        getThreadStub.resolves([{
            id: PARENT_ID, fromUserId: 'poster-id', isPublic: true, isMatureContent: true,
        }]);
        await post({ message: 'hi @sam', parentId: PARENT_ID });

        expect(notifiedIds()).to.deep.equal([]);
    });

    it('stores who the message tags, not what the client sent', async () => {
        await post({ message: 'hi @sam', mentionsIds: 'victim-id', isPublic: true });
        expect(createStub.args[0][1].mentionsIds).to.equal('sam-id');

        await post({ message: 'nobody here', mentionsIds: 'victim-id', isPublic: true });
        expect(createStub.args[1][1].mentionsIds).to.equal('');
        expect(notifiedIds()).to.deep.equal(['sam-id']);
    });

    it('ignores a name that the length limit cut off, or cut short', async () => {
        const filler = 'x'.repeat(250);
        await post({ message: `${filler} @samantha`, isPublic: true }); // stored as "@sam"
        await post({ message: `${filler}xxxxx @sam`, isPublic: true });

        expect(getTaggedStub.called).to.equal(false);
    });

    it('still saves the post when the lookup fails or nobody has that name', async () => {
        getTaggedStub.rejects(new Error('db down'));
        expect(await post({ message: 'hi @sam', isPublic: true })).to.equal(201);

        getTaggedStub.resolves([]);
        expect(await post({ message: 'hi @nobody', isPublic: true })).to.equal(201);
        expect(notifiedIds()).to.deep.equal([]);
    });

    it('does not tell someone who blocked the author, or whom the author blocked', async () => {
        getTaggedStub.resolves([taggedUser('sam', { isBlocked: true }), taggedUser('kim')]);
        await post({ message: '@sam @kim', isPublic: true });

        expect(notifiedIds()).to.deep.equal(['kim-id']);
        // Leaving them out here would show the author who blocked them
        expect(createStub.args[0][1].mentionsIds).to.equal('sam-id,kim-id');
    });

    it('keeps the in-app notification and skips the push when mention pushes are off', async () => {
        getTaggedStub.resolves([taggedUser('sam', { settingsPushMentions: false }), taggedUser('kim', { settingsPushMentions: null })]);
        await post({ message: '@sam @kim', isPublic: true });

        expect(notifiedIds()).to.have.members(['sam-id', 'kim-id']);
        expect(mentionPushes().map(([, , { toUserId }]) => toUserId)).to.deep.equal(['kim-id']);
    });

    it('writes the push in the language of the person tagged', async () => {
        getTaggedStub.resolves([taggedUser('sam', { settingsLocale: 'fr-ca' })]);
        await post({ message: '@sam', isPublic: true });

        expect(mentionPushes()[0][1]['x-localecode']).to.equal('fr-ca');
        expect(mentionPushes()[0][2].locale).to.equal('fr-ca');
    });

    it('notifies at most ten people, in the order the post names them', async () => {
        const names = Array.from({ length: MAX_MENTION_NOTIFICATIONS + 2 }, (_, i) => `user${i}`);
        getTaggedStub.resolves(names.map((name) => taggedUser(name)).reverse());
        await post({ message: names.map((name) => `@${name}`).join(' '), isPublic: true });

        expect(notifiedIds()).to.deep.equal(names.slice(0, MAX_MENTION_NOTIFICATIONS).map((name) => `${name}-id`));
    });

    it('does not let a test account notify a real person', async () => {
        await post({ message: '@sam', isPublic: true }, {}, { 'x-user-access-levels': '["user.test.account"]' });
        expect(createStub.args[0][1].isPublic).to.equal(false);

        // A reply is never public, so the thread alone would let it through
        await post({ message: '@sam', parentId: PARENT_ID }, {}, { 'x-user-access-levels': '["user.test.account"]' });
        expect(mentionPushes()).to.have.lengthOf(0);
        expect(notifiedIds()).to.not.include('sam-id');
    });

    describe('in a reply', () => {
        it('opens the public post it answers', async () => {
            await post({ message: '@sam look', parentId: PARENT_ID });

            expect(mentions()[0].messageParams).to.deep.include({ thoughtId: PARENT_ID, contentUserId: 'poster-id' });
            expect(reactionsStub.called).to.equal(false);
        });

        it('sends the author of the answered post only the reply notification', async () => {
            getTaggedStub.resolves([taggedUser('poster'), taggedUser('sam')]);
            await post({ message: '@poster @sam', parentId: PARENT_ID });

            expect(notifiedIds()).to.deep.equal(['sam-id']);
            const forPoster = notificationStub.args.filter(([, { userId }]) => userId === 'poster-id');
            expect(forPoster.map(([, { type }]) => type)).to.deep.equal([Notifications.Types.THOUGHT_REPLY]);
        });

        it('opens the public first post when the answered reply is not open to the person', async () => {
            getThreadStub.resolves([
                { id: PARENT_ID, fromUserId: 'poster-id', isPublic: false },
                { id: ROOT_ID, fromUserId: 'starter-id', isPublic: true },
            ]);
            await post({ message: '@sam', parentId: PARENT_ID });

            expect(mentions()[0].messageParams.thoughtId).to.equal(ROOT_ID);
        });

        it('in a private thread, tells only those it was activated for and whoever wrote it', async () => {
            getThreadStub.resolves([
                { id: PARENT_ID, fromUserId: 'poster-id', isPublic: false },
                { id: ROOT_ID, fromUserId: 'kim-id', isPublic: false },
            ]);
            getTaggedStub.resolves([taggedUser('sam'), taggedUser('kim'), taggedUser('lee')]);
            reactionsStub.callsFake(async (ids, headers: any) => (headers['x-userid'] === 'lee-id'
                ? { [ROOT_ID]: { userHasActivated: true } }
                : { [ROOT_ID]: { userHasActivated: false } }) as any);
            await post({ message: '@sam @kim @lee', parentId: PARENT_ID });

            expect(notifiedIds()).to.have.members(['kim-id', 'lee-id']);
            // Activating the first post opens the replies to it
            expect(mentions().find(({ userId }) => userId === 'lee-id').messageParams.thoughtId).to.equal(PARENT_ID);
            expect(mentions().find(({ userId }) => userId === 'kim-id').messageParams.thoughtId).to.equal(ROOT_ID);
        });
    });

    it('sends the author of a reposted post only the repost notification', async () => {
        getTaggedStub.resolves([taggedUser('poster'), taggedUser('sam')]);
        await post({ message: '@poster @sam', repostThoughtId: PARENT_ID, isPublic: true });

        expect(notifiedIds()).to.deep.equal(['sam-id']);
        expect(mentions()[0].messageParams.thoughtId).to.equal(POST_ID);
        const forPoster = notificationStub.args.filter(([, { userId }]) => userId === 'poster-id');
        expect(forPoster.map(([, { type }]) => type)).to.deep.equal([Notifications.Types.THOUGHT_REPOST]);
    });
});
