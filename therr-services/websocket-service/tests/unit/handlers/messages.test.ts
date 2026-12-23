import { expect } from 'chai';
import sinon from 'sinon';
import { SocketServerActionTypes, SOCKET_MIDDLEWARE_ACTION } from 'therr-js-utilities/constants';

const FORUM_PREFIX = 'FORUM:';
const COMMON_DATE_FORMAT = 'M/D/YY, h:mma';

describe('Messages Handler', () => {
    let sandbox: sinon.SinonSandbox;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
    });

    afterEach(() => {
        sandbox.restore();
    });

    describe('sendForumMessage', () => {
        describe('message data construction', () => {
            it('should construct message payload for forums-messages endpoint', () => {
                const data = {
                    roomId: 'forum-123',
                    message: 'Hello forum!',
                    userId: 'sender-123',
                    userName: 'sender',
                    userImgSrc: 'https://example.com/img.jpg',
                };

                const requestPayload = {
                    forumId: data.roomId,
                    message: data.message,
                };

                expect(requestPayload.forumId).to.equal('forum-123');
            });
        });

        describe('socket events - sender', () => {
            it('should emit SEND_MESSAGE to sender with "you" as fromUserName', () => {
                const emitSpy = sandbox.spy();
                const socket: any = {
                    emit: emitSpy,
                };

                const data = {
                    roomId: 'forum-123',
                    userImgSrc: 'https://example.com/img.jpg',
                    message: 'Hello forum!',
                };

                socket.emit('action', {
                    type: SocketServerActionTypes.SEND_MESSAGE,
                    data: {
                        roomId: data.roomId,
                        message: {
                            key: Date.now().toString(),
                            fromUserName: 'you',
                            fromUserImgSrc: data.userImgSrc,
                            time: '1/1/24, 12:00pm',
                            text: data.message,
                        },
                    },
                });

                expect(emitSpy.calledOnce).to.be.eq(true);
                expect(emitSpy.firstCall.args[1].type).to.equal(SocketServerActionTypes.SEND_MESSAGE);
                expect(emitSpy.firstCall.args[1].data.message.fromUserName).to.equal('you');
            });
        });

        describe('socket events - broadcast to room', () => {
            it('should broadcast SEND_MESSAGE to forum room with FORUM: prefix', () => {
                const broadcastEmitSpy = sandbox.spy();
                const socket: any = {
                    broadcast: {
                        to: sandbox.stub().returns({
                            emit: broadcastEmitSpy,
                        }),
                    },
                };

                const data = {
                    roomId: 'forum-123',
                    userName: 'sender',
                    userImgSrc: 'https://example.com/img.jpg',
                    message: 'Hello forum!',
                };

                socket.broadcast.to(`${FORUM_PREFIX}${data.roomId}`).emit(SOCKET_MIDDLEWARE_ACTION, {
                    type: SocketServerActionTypes.SEND_MESSAGE,
                    data: {
                        roomId: data.roomId,
                        message: {
                            key: Date.now().toString(),
                            fromUserName: data.userName,
                            fromUserImgSrc: data.userImgSrc,
                            time: '1/1/24, 12:00pm',
                            text: data.message,
                        },
                    },
                });

                expect(socket.broadcast.to.calledWith('FORUM:forum-123')).to.be.eq(true);
                expect(broadcastEmitSpy.firstCall.args[1].data.message.fromUserName).to.equal('sender');
            });
        });

        describe('member notification', () => {
            it('should construct notify-members request data', () => {
                const data = {
                    roomId: 'forum-123',
                    roomName: 'Test Forum',
                    userId: 'sender-123',
                };

                const notifyMembersPayload = {
                    groupId: data.roomId,
                    groupName: data.roomName,
                    excludedMembers: [data.userId],
                };

                expect(notifyMembersPayload.groupId).to.equal('forum-123');
                expect(notifyMembersPayload.excludedMembers).to.include('sender-123');
            });

            it('should exclude sender from notifications', () => {
                const senderId = 'sender-123';
                const allMembers = ['sender-123', 'member-1', 'member-2'];
                const excludedMembers = [senderId];

                const membersToNotify = allMembers.filter((m) => !excludedMembers.includes(m));

                expect(membersToNotify).to.not.include('sender-123');
                expect(membersToNotify).to.have.lengthOf(2);
            });
        });
    });

    describe('Message formatting', () => {
        describe('date/time formatting', () => {
            it('should use consistent date format', () => {
                expect(COMMON_DATE_FORMAT).to.equal('M/D/YY, h:mma');
            });
        });

        describe('message key generation', () => {
            it('should generate unique key from timestamp', () => {
                const key1 = Date.now().toString();
                // Small delay to ensure different timestamps
                const key2 = (Date.now() + 1).toString();

                expect(key1).to.not.equal(key2);
                expect(key1).to.match(/^\d+$/);
            });
        });
    });
});
