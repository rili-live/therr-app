import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { createActivity } from '../../src/handlers/pactActivities';
import * as awards from '../../src/handlers/helpers/awardHabitAchievements';
import { withCheersSentToday } from '../../src/handlers/helpers/pactCheers';
import evaluateCheckinNudgeFreshness from '../../src/utilities/checkinNudgeFreshness';

const SENDER = 'aaaaaaaa-0000-4000-8000-00000000000a';
const RECIPIENT = 'bbbbbbbb-0000-4000-8000-00000000000b';
const GOAL_ID = 'dddddddd-0000-4000-8000-00000000000d';
const PACT_ID = 'eeeeeeee-0000-4000-8000-00000000000e';

const post = async (requestBody: any) => {
    const answer: { status?: number; body?: any } = {};
    const res: any = {
        status: (code: number) => {
            answer.status = code;
            return {
                send: (body: any) => {
                    answer.body = body;
                    return body;
                },
            };
        },
    };
    await createActivity({
        // Therr's brand on purpose: the push must be pinned to Habits whatever the header says.
        headers: { 'x-userid': SENDER, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.THERR },
        params: { pactId: PACT_ID },
        query: {},
        body: requestBody,
    } as any, res, (() => undefined) as any);
    return answer;
};
const cheer = (targetUserId?: any) => post({ activityType: 'encouragement_sent', targetUserId });

describe('cheering a pact member (#3862)', () => {
    const pact = {
        id: PACT_ID, status: 'active', creatorUserId: SENDER, partnerUserId: RECIPIENT, habitGoalId: GOAL_ID,
    };
    let getPact: sinon.SinonStub;
    let recipientMember: any;
    let users: any[];
    let createCheer: sinon.SinonStub;
    let deleteById: sinon.SinonStub;
    let getPreferences: sinon.SinonStub;
    let enqueue: sinon.SinonStub;
    let award: sinon.SinonStub;

    beforeEach(() => {
        sinon.useFakeTimers({ now: new Date('2026-12-29T03:00:00Z'), toFake: ['Date'] });
        recipientMember = { userId: RECIPIENT, status: 'active', shouldMuteNotifs: false };
        users = [{ id: SENDER, blockedUsers: [] }, { id: RECIPIENT, blockedUsers: [] }];
        getPact = sinon.stub(Store.pacts, 'getById').resolves(pact as any);
        sinon.stub(Store.pactMembers, 'getByPactAndUser').callsFake((async (_pactId: string, userId: string) => (
            userId === SENDER ? { userId: SENDER, status: 'active' } : recipientMember)) as any);
        sinon.stub(Store.users, 'getTimeZonesByIds').resolves({ [SENDER]: 'America/Chicago' });
        sinon.stub(Store.users, 'findUsers').callsFake((async () => users) as any);
        sinon.stub(Store.users, 'findUser').resolves([{ firstName: 'Dana' }] as any);
        sinon.stub(Store.habitGoals, 'getById').resolves({ name: 'Reading' } as any);
        getPreferences = sinon.stub(Store.userHabits, 'getNotificationPreferencesForPairs').resolves({});
        createCheer = sinon.stub(Store.pactActivities, 'createCheer').resolves({ id: 'cheer-id' } as any);
        deleteById = sinon.stub(Store.pactActivities, 'deleteById').resolves(1 as any);
        enqueue = sinon.stub(Store.notificationQueue, 'enqueue').resolves({ id: 'row' } as any);
        award = sinon.stub(awards, 'awardSocialEnergizerReactionAchievement').resolves();
    });

    afterEach(() => {
        sinon.restore();
    });

    it('queues one Habits push naming the sender and the habit, keyed on the sender\'s own day', async () => {
        const answer = await cheer(RECIPIENT);

        expect(answer.status).to.equal(201);
        expect(answer.body).to.deep.equal({ pactId: PACT_ID, targetUserId: RECIPIENT, isAlreadySent: false });
        expect(createCheer.firstCall.args[0].localDate).to.equal('2026-12-28');
        expect(enqueue.callCount).to.equal(1);
        const [brand, row] = enqueue.firstCall.args;
        expect(brand).to.equal(BrandVariations.HABITS);
        expect(row).to.include({
            userId: RECIPIENT, type: 'partner-celebrated', dedupeKey: `pact-cheer:${PACT_ID}:${SENDER}:2026-12-28`,
        });
        expect(row.payload).to.include({ partnerName: 'Dana', habitName: 'Reading', pactId: PACT_ID });
        expect(award.callCount).to.equal(1);
    });

    it('sends and awards nothing the second time that day', async () => {
        createCheer.resolves(undefined);
        const answer = await cheer(RECIPIENT);

        expect(answer.status).to.equal(200);
        expect(answer.body.isAlreadySent).to.equal(true);
        expect(enqueue.called).to.equal(false);
        expect(award.called).to.equal(false);
    });

    [
        { name: 'nobody', target: undefined },
        { name: 'something that is not a user id', target: 'dana' },
        { name: 'the sender', target: SENDER },
        { name: 'the sender, in upper case', target: SENDER.toUpperCase() },
    ].forEach(({ name, target }) => {
        it(`refuses a cheer for ${name}`, async () => {
            expect((await cheer(target)).status).to.equal(400);
            expect(createCheer.called).to.equal(false);
        });
    });

    ['pending', 'left', 'removed'].forEach((status) => {
        it(`refuses a cheer for a ${status} member`, async () => {
            recipientMember.status = status;
            expect((await cheer(RECIPIENT)).status).to.equal(400);
            expect(createCheer.called).to.equal(false);
        });
    });

    it('refuses a cheer in a pact that is not running', async () => {
        getPact.resolves({ ...pact, status: 'completed' } as any);
        expect((await cheer(RECIPIENT)).status).to.equal(400);
        expect(createCheer.called).to.equal(false);
    });

    [
        { name: 'blocked the sender', arrange: () => { users[1].blockedUsers = [SENDER]; } },
        { name: 'is blocked by the sender', arrange: () => { users[0].blockedUsers = [RECIPIENT]; } },
        { name: 'muted the pact', arrange: () => { recipientMember.shouldMuteNotifs = true; } },
        {
            name: 'turned partner activity off for the habit',
            arrange: () => { getPreferences.resolves({ [`${RECIPIENT}:${GOAL_ID}`]: { notifyPartnerActivity: false } } as any); },
        },
    ].forEach(({ name, arrange }) => {
        it(`pushes nothing to someone who ${name}, and answers the sender as usual`, async () => {
            arrange();
            const answer = await cheer(RECIPIENT);

            expect(enqueue.called).to.equal(false);
            expect(answer).to.deep.equal({
                status: 201, body: { pactId: PACT_ID, targetUserId: RECIPIENT, isAlreadySent: false },
            });
        });
    });

    it('writes the push in the recipient\'s language, and reads an upper-case id as the same person', async () => {
        users[1].settingsLocale = 'fr-ca';
        await cheer(RECIPIENT.toUpperCase());

        expect(enqueue.firstCall.args[1].userId).to.equal(RECIPIENT);
        expect(enqueue.firstCall.args[1].payload.locale).to.equal('fr-ca');
    });

    describe('when the queued push is about to be sent', () => {
        const row: any = {
            id: 'row', userId: RECIPIENT, type: 'partner-celebrated', payload: { pactId: PACT_ID, habitGoalId: GOAL_ID, fromUserId: SENDER },
        };

        it('sends it while nothing has changed, or when that can\'t be read', async () => {
            expect((await evaluateCheckinNudgeFreshness(row)).shouldSend).to.equal(true);
            getPreferences.resolves({});
            (Store.users.findUsers as sinon.SinonStub).rejects(new Error('down'));
            expect((await evaluateCheckinNudgeFreshness(row)).shouldSend).to.equal(true);
        });

        it('drops it once the recipient blocked the sender, or muted or left the pact', async () => {
            users[1].blockedUsers = [SENDER];
            expect(await evaluateCheckinNudgeFreshness(row)).to.deep.equal({ shouldSend: false, reason: 'blocked' });
            recipientMember.shouldMuteNotifs = true;
            expect(await evaluateCheckinNudgeFreshness(row)).to.deep.equal({ shouldSend: false, reason: 'pact-muted' });
            recipientMember.status = 'left';
            expect(await evaluateCheckinNudgeFreshness(row)).to.deep.equal({ shouldSend: false, reason: 'no-longer-a-member' });
        });
    });

    it('takes the cheer back when its push could not be queued, so it can be tried again', async () => {
        enqueue.rejects(new Error('queue down'));
        const answer = await cheer(RECIPIENT);

        expect(answer.status).to.equal(500);
        expect(deleteById.calledOnceWith('cheer-id')).to.equal(true);
        expect(award.called).to.equal(false);
    });

    describe('the other activity types that could earn achievements (#3921)', () => {
        const CHECKIN_ID = 'ffffffff-0000-4000-8000-00000000000f';
        const celebrate = (overrides = {}) => post({
            activityType: 'celebration_sent', targetUserId: RECIPIENT, checkinId: CHECKIN_ID, ...overrides,
        });
        let checkin: any;
        let create: sinon.SinonStub;
        let createCelebration: sinon.SinonStub;
        let awardCelebration: sinon.SinonStub;

        beforeEach(() => {
            checkin = {
                userId: RECIPIENT, habitGoalId: GOAL_ID, status: 'completed', scheduledDate: new Date('2026-12-28T00:00:00Z'),
            };
            sinon.stub(Store.habitCheckins, 'getById').callsFake((async () => checkin) as any);
            create = sinon.stub(Store.pactActivities, 'create').resolves({ id: 'activity-id' } as any);
            createCelebration = sinon.stub(Store.pactActivities, 'createCelebration').resolves({ id: 'celebration-id' } as any);
            awardCelebration = sinon.stub(awards, 'awardSocialEnergizerCelebrationAchievement').resolves();
        });

        it('records a reaction every time, without Cheerleader progress', async () => {
            const answers = [
                await post({ activityType: 'reaction_added', targetUserId: RECIPIENT }),
                await post({ activityType: 'reaction_added', targetUserId: RECIPIENT }),
            ];
            expect(answers.map(({ status }) => status)).to.deep.equal([201, 201]);
            expect(create.callCount).to.equal(2);
            expect(award.called).to.equal(false);
            expect(awardCelebration.called).to.equal(false);
        });

        it('counts a celebration of a check-in once', async () => {
            expect((await celebrate()).status).to.equal(201);
            createCelebration.resolves(undefined);
            const repeat = await celebrate({ checkinId: CHECKIN_ID.toUpperCase() });

            expect(repeat.status).to.equal(200);
            expect(repeat.body.isAlreadySent).to.equal(true);
            expect(createCelebration.alwaysCalledWithMatch({
                userId: SENDER, checkinId: CHECKIN_ID, habitGoalId: GOAL_ID, scheduledDate: '2026-12-28',
            })).to.equal(true);
            expect(awardCelebration.callCount).to.equal(1);
            expect(create.called).to.equal(false);
        });

        [
            { name: 'names no check-in', overrides: { checkinId: undefined } },
            { name: 'names no member', overrides: { targetUserId: undefined } },
            { name: 'is for the sender', overrides: { targetUserId: SENDER } },
            { name: 'is about a check-in that doesn\'t exist', arrange: () => { checkin = undefined; } },
            { name: 'is about someone else\'s check-in', arrange: () => { checkin.userId = SENDER; } },
            { name: 'is about another habit', arrange: () => { checkin.habitGoalId = PACT_ID; } },
            { name: 'is about a day that wasn\'t completed', arrange: () => { checkin.status = 'skipped'; } },
            { name: 'is for a member who left', arrange: () => { recipientMember.status = 'left'; } },
            { name: 'is in a pact that is not running', arrange: () => { getPact.resolves({ ...pact, status: 'completed' }); } },
        ].forEach(({ name, overrides, arrange }) => {
            it(`records a celebration that ${name}, but awards nothing`, async () => {
                arrange?.();
                expect((await celebrate(overrides)).status).to.equal(201);
                expect(create.callCount).to.equal(1);
                expect(createCelebration.called).to.equal(false);
                expect(awardCelebration.called).to.equal(false);
            });
        });
    });

    describe('cheeredToday on the pact', () => {
        const OTHER = 'cccccccc-0000-4000-8000-00000000000c';
        const members = [
            { userId: SENDER, status: 'active' },
            { userId: RECIPIENT, status: 'active' },
            { userId: OTHER, status: 'active' },
            { userId: 'left-id', status: 'left' },
        ];

        it('says who the viewer cheered, for the other active members only', async () => {
            sinon.stub(Store.pactActivities, 'getCheeredUserIds').resolves([RECIPIENT]);
            const result = await withCheersSentToday({ ...pact, members }, SENDER);
            expect(result.members.map((m: any) => m.cheeredToday)).to.deep.equal([undefined, true, false, undefined]);
        });

        it('is left out when the pact is not running, or the read fails', async () => {
            const read = sinon.stub(Store.pactActivities, 'getCheeredUserIds').rejects(new Error('down'));
            const failed = await withCheersSentToday({ ...pact, members }, SENDER);
            expect(failed.members.every((m: any) => !('cheeredToday' in m))).to.equal(true);

            read.resetHistory();
            await withCheersSentToday({ ...pact, status: 'completed', members }, SENDER);
            expect(read.called).to.equal(false);
        });
    });
});
