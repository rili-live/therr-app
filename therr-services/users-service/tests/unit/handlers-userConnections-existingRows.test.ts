import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels, Notifications, UserConnectionTypes } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as sendModule from '../../src/utilities/sendEmailAndOrPushNotification';
import * as achievements from '../../src/handlers/helpers/achievements';
import { createOrInviteUserConnections, createUserConnection, updateUserConnection } from '../../src/handlers/userConnections';

const SENDER = 'sender';

const call = async (handler: any, body: Record<string, unknown>, headers = {}) => {
    const captured: { statusCode?: number; body?: any } = {};
    const res: any = {
        status: (statusCode: number) => {
            captured.statusCode = statusCode;
            return { send: (payload: any) => { captured.body = payload; return payload; } };
        },
    };
    await handler({
        headers: {
            'x-userid': SENDER, 'x-localecode': 'en-us', 'x-brand-variation': 'habits', ...headers,
        },
        body: {
            requestingUserId: SENDER,
            requestingUserFirstName: 'Sam',
            requestingUserLastName: 'Sender',
            ...body,
        },
    }, res, () => undefined);
    return captured;
};

const account = (id: string, extra = {}) => ({ id, email: `${id}@example.com`, ...extra });
const row = (requestingUserId: string, acceptingUserId: string, requestStatus: UserConnectionTypes, isConnectionBroken = false) => ({
    id: `row-${requestingUserId}-${acceptingUserId}`, requestingUserId, acceptingUserId, requestStatus, isConnectionBroken,
});

describe('connection requests when the two people already have a row', () => {
    let send: sinon.SinonStub;
    let createNotification: sinon.SinonStub;
    let convert: sinon.SinonStub;

    beforeEach(() => {
        send = sinon.stub(sendModule, 'default').resolves({} as any);
        sinon.stub(achievements, 'createOrUpdateAchievement').resolves({} as any);
        createNotification = sinon.stub(Store.notifications, 'createNotification').resolves([{ id: 'n' }] as any);
        convert = sinon.stub(Store.userConnections, 'convertToPendingRequest')
            .callsFake((from: string, to: string) => Promise.resolve([row(from, to, UserConnectionTypes.PENDING)]) as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    describe('inviting a batch of phone contacts', () => {
        let create: sinon.SinonStub;
        let createInvites: sinon.SinonStub;

        const invite = (accounts: any[], rows: any[], inviteList: any[] = accounts.map(({ email }) => ({ email }))) => {
            sinon.stub(Store.users, 'findUsersByContactInfo').resolves(accounts as any);
            sinon.stub(Store.userConnections, 'findUserConnections').resolves(rows as any);
            return call(createOrInviteUserConnections, { inviteList });
        };

        beforeEach(() => {
            sinon.stub(Store.invites, 'getRecentByRequestingUser').resolves([] as any);
            sinon.stub(Store.invites, 'upsertInvitesWithTokens').resolves([] as any);
            createInvites = sinon.stub(Store.invites, 'createIfNotExist').resolves([] as any);
            create = sinon.stub(Store.userConnections, 'createUserConnections')
                .callsFake((from: string, ids: string[]) => Promise.resolve(ids.map((id) => row(from, id, UserConnectionTypes.PENDING))) as any);
        });

        it('skips a contact who sent the original request, and still asks the others', async () => {
            const result = await invite(
                [account('asked-me'), account('i-asked'), account('new')],
                [row('asked-me', SENDER, UserConnectionTypes.PENDING), row(SENDER, 'i-asked', UserConnectionTypes.COMPLETE)],
            );

            expect(result.statusCode).to.equal(201);
            expect(create.args[0]).to.deep.equal([SENDER, ['new']]);
            expect(convert.called).to.equal(false);
            expect(send.args.map((args) => args[2].toUserId)).to.deep.equal(['new']);
        });

        it('answers 201 when everyone is already connected', async () => {
            const result = await invite([account('friend')], [row('friend', SENDER, UserConnectionTypes.COMPLETE)]);

            expect(result.statusCode).to.equal(201);
            expect(result.body).to.deep.equal({ userConnections: [] });
            expect(send.called).to.equal(false);
            expect(createNotification.called).to.equal(false);
        });

        it('asks a person contact sync had only suggested, whoever synced', async () => {
            const result = await invite(
                [account('i-synced'), account('synced-me')],
                [row(SENDER, 'i-synced', UserConnectionTypes.MIGHT_KNOW), row('synced-me', SENDER, UserConnectionTypes.MIGHT_KNOW)],
            );

            expect(convert.args.map((args) => args.slice(0, 2))).to.deep.equal([[SENDER, 'i-synced'], [SENDER, 'synced-me']]);
            expect(result.body.userConnections.map((c: any) => c.acceptingUserId)).to.deep.equal(['i-synced', 'synced-me']);
            expect(send.callCount).to.equal(2);
        });

        it('leaves declined and removed connections alone', async () => {
            await invite(
                [account('declined'), account('removed'), account('removed-suggestion')],
                [
                    row(SENDER, 'declined', UserConnectionTypes.DENIED),
                    row('removed', SENDER, UserConnectionTypes.COMPLETE, true),
                    row('removed-suggestion', SENDER, UserConnectionTypes.MIGHT_KNOW, true),
                ],
            );

            expect(create.args[0][1]).to.deep.equal([]);
            expect(convert.called).to.equal(false);
            expect(send.called).to.equal(false);
        });

        it('asks a person listed by e-mail and by phone once, and never the sender', async () => {
            await invite(
                [account('twice', { phoneNumber: '+13175551234' }), account(SENDER)],
                [],
                [{ email: 'twice@example.com' }, { phoneNumber: '+1 317 555 1234' }, { email: `${SENDER}@example.com` }],
            );

            expect(create.args[0]).to.deep.equal([SENDER, ['twice']]);
            expect(createInvites.args[0][0].map((i: any) => i.email)).to.deep.equal(['twice@example.com']);
        });

        it('leaves the recipient a notification to accept from', async () => {
            await invite([account('new')], []);

            expect(createNotification.callCount).to.equal(1);
            const [brand, params] = createNotification.args[0];
            expect(brand).to.equal('habits');
            expect(params.userId).to.equal('new');
            expect(params.type).to.equal(Notifications.Types.CONNECTION_REQUEST_RECEIVED);
            expect(params.associationId).to.equal('row-sender-new');
            expect(params.messageParams).to.deep.equal({
                userId: SENDER, firstName: 'Sam', lastName: 'Sender', userName: '',
            });
        });

        it('names a sender without a first or last name by their username, in the list and in the push', async () => {
            sinon.stub(Store.users, 'findUsersByContactInfo').resolves([account('new')] as any);
            sinon.stub(Store.userConnections, 'findUserConnections').resolves([]);
            const body = { inviteList: [{ email: 'new@example.com' }], requestingUserFirstName: null, requestingUserLastName: undefined };

            await call(createOrInviteUserConnections, body, { 'x-username': 'sam' });
            await call(createOrInviteUserConnections, body);

            expect(createNotification.args.map(([, params]) => params.messageParams.userName)).to.deep.equal(['sam', '']);
            expect(send.args.map((args) => args[2].fromUser.userName)).to.deep.equal(['sam', 'Someone']);
        });

        it('leaves a real user no notification when a store-review account asks', async () => {
            sinon.stub(Store.users, 'getUserById').resolves([{ accessLevels: [] }] as any);
            sinon.stub(Store.users, 'findUsersByContactInfo').resolves([account('real')] as any);
            sinon.stub(Store.userConnections, 'findUserConnections').resolves([] as any);

            const result = await call(
                createOrInviteUserConnections,
                { inviteList: [{ email: 'real@example.com' }] },
                { 'x-user-access-levels': JSON.stringify([AccessLevels.TEST_ACCOUNT]) },
            );
            await new Promise((resolve) => { setImmediate(resolve); });

            expect(result.statusCode).to.equal(201);
            expect(createNotification.called).to.equal(false);
        });

        it('announces the requests that were saved when another one failed', async () => {
            create.rejects(new Error('insert failed'));

            const result = await invite([account('new'), account('suggested')], [row(SENDER, 'suggested', UserConnectionTypes.MIGHT_KNOW)]);

            expect(result.statusCode).to.equal(201);
            expect(send.args.map((args) => args[2].toUserId)).to.deep.equal(['suggested']);
        });

        it('answers 500 when nothing could be saved', async () => {
            create.rejects(new Error('insert failed'));

            expect((await invite([account('new')], [])).statusCode).to.equal(500);
            expect(send.called).to.equal(false);
        });

        it('still answers 201 when the notification cannot be saved', async () => {
            createNotification.rejects(new Error('db down'));

            expect((await invite([account('new')], [])).statusCode).to.equal(201);
        });
    });

    describe('sending one request', () => {
        const request = async (existing: any) => {
            sinon.stub(Store.users, 'findUser').resolves([account('other')] as any);
            sinon.stub(Store.userConnections, 'getUserConnections').resolves([existing] as any);
            const result = await call(createUserConnection, { acceptingUserEmail: 'other@example.com' });
            // The handler answers from a promise chain
            await new Promise((resolve) => { setImmediate(resolve); });
            return result;
        };

        [
            { name: 'a suggestion from their contact sync', existing: row('other', SENDER, UserConnectionTypes.MIGHT_KNOW) },
            { name: 'a removed connection they had started', existing: row('other', SENDER, UserConnectionTypes.COMPLETE, true) },
        ].forEach(({ name, existing }) => {
            it(`makes the sender the requester when the row is ${name}`, async () => {
                const result = await request(existing);

                expect(convert.args[0]).to.deep.equal([SENDER, 'other', existing]);
                expect(result.statusCode).to.equal(201);
                expect(result.body.requestingUserId).to.equal(SENDER);
                expect(result.body.acceptingUserId).to.equal('other');
            });
        });

        it('answers 400 when the row changed meanwhile', async () => {
            convert.resolves([]);

            const result = await request(row('other', SENDER, UserConnectionTypes.MIGHT_KNOW));

            expect(result.statusCode).to.equal(400);
            expect(createNotification.called).to.equal(false);
            expect(send.called).to.equal(false);
        });
    });

    // The caller (SENDER in the shared helper) is the one tapping Accept, Decline or Remove
    describe('answering a request', () => {
        let update: sinon.SinonStub;

        const answer = async (existing: any, body: Record<string, unknown>, accepter: any = { userName: 'sam' }) => {
            sinon.stub(Store.userConnections, 'getUserConnections').resolves([existing] as any);
            sinon.stub(Store.users, 'getUserById').resolves([accepter] as any);
            update = sinon.stub(Store.userConnections, 'updateUserConnection').resolves([] as any);
            sinon.stub(Store.userConnections, 'getExpandedUserConnections').resolves([{ id: existing.id }] as any);
            const result = await call(updateUserConnection, { otherUserId: 'other', ...body });
            await new Promise((resolve) => { setImmediate(resolve); });
            return result;
        };

        it('lets the person who was asked accept, and tells the one who asked', async () => {
            const result = await answer(row('other', SENDER, UserConnectionTypes.PENDING), { requestStatus: 'complete' });

            expect(result.statusCode).to.equal(202);
            expect(update.args[0][1].requestStatus).to.equal('complete');
            expect(send.callCount).to.equal(1);
            expect(send.args[0][2].toUserId).to.equal('other');
            expect(send.args[0][2].fromUser).to.deep.equal({ id: SENDER, userName: 'sam' });
        });

        [
            { accepter: { userName: null, email: 'sam@example.com', firstName: 'Sam' }, name: 'Sam' },
            { accepter: { userName: null, email: 'sam@example.com' }, name: 'Someone' },
        ].forEach(({ accepter, name }) => {
            it(`calls someone without a username "${name}", never their e-mail address`, async () => {
                await answer(row('other', SENDER, UserConnectionTypes.PENDING), { requestStatus: 'complete' }, accepter);

                expect(send.args[0][2].fromUser.userName).to.equal(name);
            });
        });

        it('credits each of the two people once for the new connection', async () => {
            await answer(row('other', SENDER, UserConnectionTypes.PENDING), { requestStatus: 'complete' });

            const award = achievements.createOrUpdateAchievement as sinon.SinonStub;
            expect(award.args.map(([headers]) => headers['x-userid'])).to.have.members(['other', SENDER]);
            award.args.forEach(([headers, params]) => {
                expect(headers['x-brand-variation']).to.equal('habits');
                expect(params).to.deep.equal({ achievementClass: 'socialite', achievementTier: '1_2', progressCount: 1 });
            });
        });

        [
            { name: 'their own request', existing: row(SENDER, 'other', UserConnectionTypes.PENDING) },
            { name: 'a suggestion', existing: row('other', SENDER, UserConnectionTypes.MIGHT_KNOW) },
            { name: 'a removed connection', existing: row('other', SENDER, UserConnectionTypes.COMPLETE, true) },
        ].forEach(({ name, existing }) => {
            it(`does not let someone accept ${name}`, async () => {
                const result = await answer(existing, { requestStatus: 'complete' });

                expect(result.statusCode).to.equal(403);
                expect(update.called).to.equal(false);
                expect(send.called).to.equal(false);
            });
        });

        [false, 'false', 0].forEach((isConnectionBroken) => {
            it(`does not restore a removed connection without a new request (${typeof isConnectionBroken})`, async () => {
                const result = await answer(row(SENDER, 'other', UserConnectionTypes.COMPLETE, true), { isConnectionBroken });

                expect(result.statusCode).to.equal(403);
                expect(update.called).to.equal(false);
            });
        });

        it('does not let the person who asked decline their own request', async () => {
            const result = await answer(row(SENDER, 'other', UserConnectionTypes.PENDING), { requestStatus: 'denied' });

            expect(result.statusCode).to.equal(403);
            expect(update.called).to.equal(false);
        });

        ['pending', 'denied', 'anything'].forEach((requestStatus) => {
            it(`does not turn a suggestion into "${requestStatus}"`, async () => {
                const result = await answer(row('other', SENDER, UserConnectionTypes.MIGHT_KNOW), { requestStatus });

                expect(result.statusCode).to.equal(403);
                expect(update.called).to.equal(false);
            });
        });

        it('accepting twice changes nothing and tells nobody again', async () => {
            const result = await answer(row('other', SENDER, UserConnectionTypes.COMPLETE), { requestStatus: 'complete' });

            expect(result.statusCode).to.equal(202);
            expect(send.called).to.equal(false);
        });

        [
            { name: 'a decline', existing: row('other', SENDER, UserConnectionTypes.PENDING), body: { requestStatus: 'denied' } },
            { name: 'a removal', existing: row(SENDER, 'other', UserConnectionTypes.COMPLETE), body: { isConnectionBroken: true } },
        ].forEach(({ name, existing, body }) => {
            it(`saves ${name} without announcing an accepted request`, async () => {
                const result = await answer(existing, body);

                expect(result.statusCode).to.equal(202);
                expect(update.calledOnce).to.equal(true);
                expect(send.called).to.equal(false);
            });
        });
    });
});
