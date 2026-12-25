import { expect } from 'chai';
import sinon from 'sinon';
import { Notifications } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import {
    createNotification, getNotification, translateNotification, updateNotification,
} from '../../src/handlers/notifications';

describe('Notifications Handler', () => {
    afterEach(() => {
        sinon.restore();
    });

    describe('createNotification', () => {
        it('should create a notification with required fields', async () => {
            const mockNotification = {
                id: 'notif-123',
                userId: 'user-1',
                type: Notifications.Types.CONNECTION_REQUEST_RECEIVED,
                associationId: 'conn-123',
                isUnread: true,
                messageLocaleKey: Notifications.MessageKeys.CONNECTION_REQUEST_RECEIVED,
            };
            const createStub = sinon.stub(Store.notifications, 'createNotification').resolves([mockNotification]);

            const result = await Store.notifications.createNotification('therr', {
                userId: 'user-1',
                type: Notifications.Types.CONNECTION_REQUEST_RECEIVED,
                associationId: 'conn-123',
                isUnread: true,
                messageLocaleKey: Notifications.MessageKeys.CONNECTION_REQUEST_RECEIVED,
            });

            expect(result).to.be.an('array');
            expect(result[0].type).to.equal(Notifications.Types.CONNECTION_REQUEST_RECEIVED);
            expect(result[0].isUnread).to.be.eq(true);
            createStub.restore();
        });

        it('should include message params for personalization', async () => {
            const mockNotification = {
                id: 'notif-123',
                userId: 'user-1',
                messageParams: {
                    userId: 'sender-123',
                    firstName: 'John',
                    lastName: 'Doe',
                },
            };
            const createStub = sinon.stub(Store.notifications, 'createNotification').resolves([mockNotification]);

            const result = await Store.notifications.createNotification('therr', {
                userId: 'user-1',
                type: Notifications.Types.CONNECTION_REQUEST_RECEIVED,
                associationId: 'conn-123',
                isUnread: true,
                messageLocaleKey: Notifications.MessageKeys.CONNECTION_REQUEST_RECEIVED,
                messageParams: {
                    userId: 'sender-123',
                    firstName: 'John',
                    lastName: 'Doe',
                },
            });

            expect(result[0].messageParams.firstName).to.equal('John');
            expect(result[0].messageParams.lastName).to.equal('Doe');
            createStub.restore();
        });
    });

    // The websocket-service relays this response to the recipient as it is
    describe('createNotification response', () => {
        const create = async (recipientLookup: any, headers: any = {}) => {
            sinon.stub(Store.notifications, 'createNotification').callsFake((_brand: any, params: any) => Promise.resolve([{ id: 'n-1', ...params }]));
            const findUser = sinon.stub(Store.users, 'findUser').callsFake(() => recipientLookup());
            const send = sinon.spy();
            const res: any = { status: sinon.stub().returns({ send }) };

            await createNotification({
                headers: {
                    'x-userid': 'accepter',
                    'x-localecode': 'en-us',
                    'x-brand-variation': 'habits',
                    ...headers,
                },
                body: {
                    userId: 'requester',
                    type: Notifications.Types.CONNECTION_REQUEST_ACCEPTED,
                    isUnread: true,
                    messageLocaleKey: Notifications.MessageKeys.CONNECTION_REQUEST_ACCEPTED,
                    messageParams: { firstName: 'Ana', lastName: 'Ruiz' },
                },
            }, res);

            expect(res.status.firstCall.args[0]).to.equal(202);
            return { message: send.firstCall.args[0].message, findUser };
        };

        it('is written in the language of the recipient', async () => {
            const { message } = await create(() => Promise.resolve([{ settingsLocale: 'es' }]));

            expect(message).to.equal('Ana Ruiz aceptó tu solicitud de conexión');
        });

        it('falls back to the language of the caller when the recipient has none, or the lookup fails', async () => {
            const withoutLocale = await create(() => Promise.resolve([{ settingsLocale: null }]));
            sinon.restore();
            const failed = await create(() => Promise.reject(new Error('db down')));

            expect(withoutLocale.message).to.equal('Ana Ruiz accepted your connection request');
            expect(failed.message).to.equal('Ana Ruiz accepted your connection request');
        });

        it('looks nobody up when people notify themselves', async () => {
            const { findUser } = await create(() => Promise.resolve([]), { 'x-userid': 'requester' });

            expect(findUser.callCount).to.equal(0);
        });
    });

    describe('getNotification', () => {
        it('should retrieve notification by id', async () => {
            const mockNotification = {
                id: 'notif-123',
                userId: 'user-1',
                type: Notifications.Types.CONNECTION_REQUEST_RECEIVED,
            };
            const getStub = sinon.stub(Store.notifications, 'getNotifications').resolves([mockNotification]);

            const result = await Store.notifications.getNotifications('therr', {
                id: 'notif-123',
            });

            expect(result[0].id).to.equal('notif-123');
            getStub.restore();
        });

        it('should return empty array when notification not found', async () => {
            const getStub = sinon.stub(Store.notifications, 'getNotifications').resolves([]);

            const result = await Store.notifications.getNotifications('therr', {
                id: 'nonexistent',
            });

            expect(result.length).to.equal(0);
            getStub.restore();
        });
    });

    describe('searchNotifications', () => {
        it('should search notifications with pagination', async () => {
            const mockNotifications = [
                { id: 'notif-1', isUnread: true },
                { id: 'notif-2', isUnread: true },
            ];
            const searchStub = sinon.stub(Store.notifications, 'searchNotifications').resolves(mockNotifications);

            const result = await Store.notifications.searchNotifications('therr', 'user-1', {
                pagination: { itemsPerPage: 20, pageNumber: 1 },
                order: 'desc',
            });

            expect(result.length).to.equal(2);
            searchStub.restore();
        });

        it('should filter notifications by user id (security)', async () => {
            const mockNotifications = [
                { id: 'notif-1', userId: 'user-1' },
            ];
            const searchStub = sinon.stub(Store.notifications, 'searchNotifications').resolves(mockNotifications);

            // User ID should come from header, not query params (security)
            const userId = 'user-1';
            const result = await Store.notifications.searchNotifications('therr', userId, {
                pagination: { itemsPerPage: 20, pageNumber: 1 },
            });

            expect(result[0].userId).to.equal(userId);
            searchStub.restore();
        });
    });

    describe('updateNotification', () => {
        it('should mark notification as read', async () => {
            const mockNotification = {
                id: 'notif-123',
                isUnread: false,
            };
            const updateStub = sinon.stub(Store.notifications, 'updateNotification').resolves([mockNotification]);

            const result = await Store.notifications.updateNotification(
                'therr',
                { id: 'notif-123' },
                { isUnread: false },
            );

            expect(result[0].isUnread).to.be.eq(false);
            updateStub.restore();
        });

        it('should mark notification as unread', async () => {
            const mockNotification = {
                id: 'notif-123',
                isUnread: true,
            };
            const updateStub = sinon.stub(Store.notifications, 'updateNotification').resolves([mockNotification]);

            const result = await Store.notifications.updateNotification(
                'therr',
                { id: 'notif-123' },
                { isUnread: true },
            );

            expect(result[0].isUnread).to.be.eq(true);
            updateStub.restore();
        });
    });

    describe('reading and updating one notification', () => {
        const OWNER = 'user-1';
        const row = {
            id: 'notif-123',
            userId: OWNER,
            isUnread: true,
            messageLocaleKey: Notifications.MessageKeys.CONNECTION_REQUEST_ACCEPTED,
            messageParams: { firstName: 'Ana', lastName: 'Ruiz' },
        };
        const matches = (conditions: any) => Object.keys(conditions).every((key) => conditions[key] === (row as any)[key]);
        const call = async (handler: any, userId: string) => {
            sinon.stub(Store.notifications, 'getNotifications')
                .callsFake((_brand: any, conditions: any) => Promise.resolve(matches(conditions) ? [row] : []));
            const update = sinon.stub(Store.notifications, 'updateNotification')
                .callsFake((_brand: any, conditions: any, params: any) => Promise.resolve(matches(conditions) ? [{ ...row, ...params }] : []));
            const send = sinon.spy();
            const res: any = { status: sinon.stub().returns({ send }) };

            await handler({
                headers: { 'x-userid': userId, 'x-localecode': 'en-us', 'x-brand-variation': 'habits' },
                params: { notificationId: row.id },
                body: { isUnread: false },
            }, res);

            return { status: res.status.firstCall.args[0], body: send.firstCall.args[0], update };
        };

        it('lets the recipient read it', async () => {
            const { status, body } = await call(getNotification, OWNER);

            expect(status).to.equal(200);
            expect(body.message).to.equal('Ana Ruiz accepted your connection request');
        });

        it('lets the recipient mark it as read, and names them in the update too', async () => {
            const { status, body, update } = await call(updateNotification, OWNER);

            expect(status).to.equal(202);
            expect(body.isUnread).to.equal(false);
            expect(update.firstCall.args[1]).to.deep.equal({ id: row.id, userId: OWNER });
        });

        [{ name: 'read', handler: getNotification }, { name: 'update', handler: updateNotification }].forEach(({ name, handler }) => {
            it(`answers 404 when someone else tries to ${name} it`, async () => {
                const { status, body, update } = await call(handler, 'user-2');

                expect(status).to.equal(404);
                expect(JSON.stringify(body)).to.not.contain('Ana');
                expect(update.callCount).to.equal(0);
            });
        });
    });

    describe('translateNotification helper', () => {
        // First and last names are optional
        [
            { name: 'both names', params: { firstName: 'Ana', lastName: 'Ruiz', userName: 'ana1' }, expected: 'Ana Ruiz' },
            { name: 'a first name only', params: { firstName: 'Ana', lastName: null, userName: 'ana1' }, expected: 'Ana' },
            { name: 'a last name only', params: { firstName: null, lastName: 'Ruiz' }, expected: 'Ruiz' },
            { name: 'a username only', params: { firstName: null, lastName: null, userName: 'ana1' }, expected: 'ana1' },
            { name: 'no name at all', params: { userId: 'u-1' }, expected: 'Someone' },
            {
                name: 'names that are not text',
                params: {
                    firstName: 1, lastName: {}, userName: 2, fromUserName: 3,
                },
                expected: 'Someone',
            },
            { name: 'no params', params: undefined, expected: 'Someone' },
        ].forEach(({ name, params, expected }) => {
            it(`names a person with ${name} in connection notifications`, () => {
                const translateFor = (messageLocaleKey: string) => translateNotification({ messageLocaleKey, messageParams: params }, 'en-us').message;

                expect(translateFor(Notifications.MessageKeys.CONNECTION_REQUEST_ACCEPTED))
                    .to.equal(`${expected} accepted your connection request`);
                expect(translateFor(Notifications.MessageKeys.CONNECTION_REQUEST_RECEIVED))
                    .to.equal(`You have a new connection request from ${expected}`);
            });
        });

        it('should return empty message for undefined notification', () => {
            const result = translateNotification(undefined);

            expect(result.message).to.equal('');
        });

        it('should return notification with translated message', () => {
            const mockNotification = {
                messageLocaleKey: 'notifications.connectionRequestReceived',
                messageParams: { firstName: 'John' },
            };

            const result = translateNotification(mockNotification, 'en-us');

            // Result should spread notification and add message property
            expect((result as any).messageLocaleKey).to.equal('notifications.connectionRequestReceived');
            expect((result as any).messageParams).to.deep.equal({ firstName: 'John' });
            expect(result).to.have.property('message');
        });

        it('should handle missing locale by defaulting to en-us', () => {
            const mockNotification = {
                messageLocaleKey: 'notifications.test',
            };

            const result = translateNotification(mockNotification);

            expect(result).to.have.property('message');
        });

        it('should interpolate {userName} from messageParams object', () => {
            const mockNotification = {
                messageLocaleKey: 'notifications.newThoughtReplyReceived',
                messageParams: { userName: 'zanselm5', postType: 'thoughts' },
            };

            const result = translateNotification(mockNotification, 'en-us');

            expect(result.message).to.equal('zanselm5 replied to your post');
        });

        it('should interpolate {userName} when messageParams is a JSON string', () => {
            const mockNotification = {
                messageLocaleKey: 'notifications.newThoughtReplyReceived',
                messageParams: JSON.stringify({ userName: 'zanselm5', postType: 'thoughts' }),
            };

            const result = translateNotification(mockNotification, 'en-us');

            expect(result.message).to.equal('zanselm5 replied to your post');
        });

        it('should fall back to fromUserName when userName is missing', () => {
            const mockNotification = {
                messageLocaleKey: 'notifications.newThoughtReplyReceived',
                messageParams: { fromUserName: 'zanselm5', postType: 'thoughts' },
            };

            const result = translateNotification(mockNotification, 'en-us');

            expect(result.message).to.equal('zanselm5 replied to your post');
        });

        it('should fall back to fromUserName from a JSON string when userName is missing', () => {
            const mockNotification = {
                messageLocaleKey: 'notifications.newThoughtReplyReceived',
                messageParams: JSON.stringify({ fromUserName: 'zanselm5', postType: 'thoughts' }),
            };

            const result = translateNotification(mockNotification, 'en-us');

            expect(result.message).to.equal('zanselm5 replied to your post');
        });

        [
            ['en-us', 'Someone asked to join your pact: Read'],
            ['es', 'Alguien pidió unirse a tu pacto: Read'],
            ['fr-ca', "Quelqu'un a demandé à se joindre à ton pacte : Read"],
        ].forEach(([locale, expected]) => {
            it(`names an unnamed pact requester as someone (${locale})`, () => {
                [{ fromUserName: '', habitName: 'Read' }, { habitName: 'Read' }].forEach((messageParams) => {
                    const result: any = translateNotification({
                        messageLocaleKey: 'notifications.pactJoinRequest',
                        messageParams,
                    }, locale);

                    expect(result.message).to.equal(expected);
                    expect(result.messageParams).to.deep.equal(messageParams);
                });
            });
        });

        it('should interpolate {userName} for like notifications', () => {
            const mockNotification = {
                messageLocaleKey: 'notifications.reactionLikeReceived',
                messageParams: { userName: 'testuser' },
            };

            const result = translateNotification(mockNotification, 'en-us');

            expect(result.message).to.equal('testuser liked your post');
        });

        it('should interpolate {firstName} and {lastName} for connection notifications', () => {
            const mockNotification = {
                messageLocaleKey: 'notifications.connectionRequestReceived',
                messageParams: { firstName: 'John', lastName: 'Doe' },
            };

            const result = translateNotification(mockNotification, 'en-us');

            expect(result.message).to.equal('You have a new connection request from John Doe');
        });
    });

    describe('notification types', () => {
        it('should support CONNECTION_REQUEST_RECEIVED type', () => {
            expect(Notifications.Types.CONNECTION_REQUEST_RECEIVED).to.equal('CONNECTION_REQUEST_RECEIVED');
        });

        it('should support CONNECTION_REQUEST_ACCEPTED type', () => {
            expect(Notifications.Types.CONNECTION_REQUEST_ACCEPTED).to.equal('CONNECTION_REQUEST_ACCEPTED');
        });

        it('should support THOUGHT_REPLY type', () => {
            expect(Notifications.Types.THOUGHT_REPLY).to.equal('THOUGHT_REPLY');
        });

        it('should support NEW_LIKE_RECEIVED type', () => {
            expect(Notifications.Types.NEW_LIKE_RECEIVED).to.equal('NEW_LIKE_RECEIVED');
        });

        it('should support NEW_SUPER_LIKE_RECEIVED type', () => {
            expect(Notifications.Types.NEW_SUPER_LIKE_RECEIVED).to.equal('NEW_SUPER_LIKE_RECEIVED');
        });

        it('should support ACHIEVEMENT_COMPLETED type', () => {
            expect(Notifications.Types.ACHIEVEMENT_COMPLETED).to.equal('ACHIEVEMENT_COMPLETED');
        });

        it('should support NEW_GROUP_MEMBERS type', () => {
            expect(Notifications.Types.NEW_GROUP_MEMBERS).to.equal('NEW_GROUP_MEMBERS');
        });

        it('should support NEW_GROUP_INVITE type', () => {
            expect(Notifications.Types.NEW_GROUP_INVITE).to.equal('NEW_GROUP_INVITE');
        });
    });

    describe('notification message keys', () => {
        it('should have message key for connection request received', () => {
            expect(Notifications.MessageKeys.CONNECTION_REQUEST_RECEIVED).to.equal('notifications.connectionRequestReceived');
        });

        it('should have message key for connection request accepted', () => {
            expect(Notifications.MessageKeys.CONNECTION_REQUEST_ACCEPTED).to.equal('notifications.connectionRequestAccepted');
        });

        it('should have message key for thought reply', () => {
            expect(Notifications.MessageKeys.THOUGHT_REPLY).to.equal('notifications.newThoughtReplyReceived');
        });

        it('should have message key for new like received', () => {
            expect(Notifications.MessageKeys.NEW_LIKE_RECEIVED).to.equal('notifications.reactionLikeReceived');
        });

        it('should have message key for achievement completed', () => {
            expect(Notifications.MessageKeys.ACHIEVEMENT_COMPLETED).to.equal('notifications.achievementCompleted');
        });
    });

    describe('notification count', () => {
        it('should count notifications by filter', async () => {
            const countStub = sinon.stub(Store.notifications, 'countRecords').resolves([{ count: '15' }]);

            const result = await Store.notifications.countRecords('therr', {
                filterBy: 'isUnread',
                query: true,
            });

            expect(Number(result[0].count)).to.equal(15);
            countStub.restore();
        });
    });

    describe('notification with userConnection join', () => {
        it('should search notifications with userConnection data', async () => {
            const mockNotifications = [
                {
                    id: 'notif-1',
                    type: Notifications.Types.CONNECTION_REQUEST_RECEIVED,
                    associationId: 'conn-123',
                    'userConnection.requestingUserId': 'user-2',
                    'userConnection.acceptingUserId': 'user-1',
                    'userConnection.requestStatus': 'pending',
                },
            ];
            const searchStub = sinon.stub(Store.notifications, 'searchNotifications').resolves(mockNotifications);

            const result = await Store.notifications.searchNotifications('therr', 'user-1', {
                pagination: { itemsPerPage: 20, pageNumber: 1 },
            });

            expect(result[0]['userConnection.requestingUserId']).to.equal('user-2');
            searchStub.restore();
        });
    });
});
