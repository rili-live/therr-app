import { expect } from 'chai';
import sinon from 'sinon';
import Redis from 'ioredis';
import { GROUP_ACCESS_ENDED_CHANNEL, USER_DELETED_CHANNEL } from 'therr-js-utilities/constants';
import * as restRequestModule from '../../../src/utilities/restRequest';
import { joinRoom } from '../../../src/handlers/rooms';
import subscribeToGroupAccessEnded, { handleGroupAccessEnded, handleUserDeleted } from '../../../src/store/groupAccessEvents';

const flush = () => new Promise((resolve) => { setImmediate(resolve); });

const buildSocket = () => {
    const rooms = new Set<string>();
    return {
        rooms,
        data: {},
        handshake: { query: { token: 'jwt' } },
        join: sinon.spy((room: string) => { rooms.add(room); }),
        leave: sinon.spy((room: string) => { rooms.delete(room); }),
        emit: sinon.spy(),
        disconnect: sinon.spy(),
        broadcast: { to: sinon.stub().returns({ emit: sinon.spy() }) },
    } as any;
};

const join = (socket: any, userId: string, roomId = 'group-1', brand = 'habits') => joinRoom(
    { headers: { 'x-brand-variation': brand } } as any,
    socket,
    {
        roomId, roomName: 'Walkers', userId, userName: userId, userImgSrc: '',
    },
    { id: userId, userName: userId },
);

const buildIo = (sockets: any[]) => ({ of: () => ({ sockets: new Map(sockets.map((socket, index) => [`${index}`, socket])) }) });

const end = (sockets: any[], event: any = { brandVariation: 'habits', groupId: 'group-1', userId: 'removed' }) => handleGroupAccessEnded(
    buildIo(sockets),
    typeof event === 'string' ? event : JSON.stringify(event),
);

describe('a group membership that ended (#3682)', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('takes every device of that person out of that room, and nobody else', async () => {
        sinon.stub(restRequestModule, 'default').resolves({ data: { id: 'msg-1' } } as any);
        const [phone, laptop, other] = [buildSocket(), buildSocket(), buildSocket()];
        join(phone, 'removed');
        join(phone, 'removed', 'group-2');
        join(laptop, 'removed');
        join(other, 'member');
        await flush();

        end([phone, laptop, other]);

        expect([...phone.rooms]).to.deep.equal(['habits:FORUM:group-2']);
        expect([...laptop.rooms]).to.deep.equal([]);
        expect([...other.rooms]).to.deep.equal(['habits:FORUM:group-1']);
    });

    it('affects only the brand the membership ended in', async () => {
        sinon.stub(restRequestModule, 'default').resolves({ data: { id: 'msg-1' } } as any);
        const socket = buildSocket();
        join(socket, 'removed', 'group-1', 'therr');
        await flush();

        end([socket]);

        expect([...socket.rooms]).to.deep.equal(['therr:FORUM:group-1']);
    });

    it('cancels a join that was allowed just before the membership ended', async () => {
        let answer: any;
        sinon.stub(restRequestModule, 'default').returns(new Promise((resolve) => { answer = resolve; }) as any);
        const socket = buildSocket();
        join(socket, 'removed');

        end([socket]);
        answer({ data: { id: 'msg-1' } });
        await flush();

        expect(socket.join.called).to.be.eq(false);
    });

    it('does not let the late answer to a cancelled join stand in for a newer, refused one', async () => {
        const answers: any[] = [];
        sinon.stub(restRequestModule, 'default').callsFake(() => new Promise((resolve, reject) => { answers.push({ resolve, reject }); }) as any);
        const socket = buildSocket();
        join(socket, 'removed');
        end([socket]);
        join(socket, 'removed');

        answers[0].resolve({ data: { id: 'msg-1' } });
        await flush();
        answers[1].reject({ response: { status: 403, data: { canRead: false } } });
        await flush();

        expect(socket.join.called).to.be.eq(false);
    });

    it('lets the person in again once they are allowed to join', async () => {
        sinon.stub(restRequestModule, 'default').resolves({ data: { id: 'msg-1' } } as any);
        const socket = buildSocket();
        join(socket, 'removed');
        await flush();
        end([socket]);

        join(socket, 'removed');
        await flush();

        expect([...socket.rooms]).to.deep.equal(['habits:FORUM:group-1']);
    });

    it('ignores a malformed message', async () => {
        sinon.stub(restRequestModule, 'default').resolves({ data: { id: 'msg-1' } } as any);
        const socket = buildSocket();
        join(socket, 'removed');
        await flush();

        ['not json', 'null', '{}'].forEach((message) => end([socket], message));

        expect(socket.rooms.size).to.equal(1);
    });
});

describe('a public group made private (#3684)', () => {
    const madePrivate = { brandVariation: 'habits', groupId: 'group-1', keepUserIds: ['author', 'member'] };

    afterEach(() => {
        sinon.restore();
    });

    it('takes out everyone who is not on the list, in that room only', async () => {
        sinon.stub(restRequestModule, 'default').resolves({ data: { id: 'msg-1' } } as any);
        const [author, member, reader, otherBrand] = [buildSocket(), buildSocket(), buildSocket(), buildSocket()];
        join(author, 'author');
        join(member, 'member');
        join(reader, 'reader');
        join(reader, 'reader', 'group-2');
        join(otherBrand, 'reader', 'group-1', 'therr');
        await flush();

        end([author, member, reader, otherBrand], madePrivate);

        expect([...author.rooms]).to.deep.equal(['habits:FORUM:group-1']);
        expect([...member.rooms]).to.deep.equal(['habits:FORUM:group-1']);
        expect([...reader.rooms]).to.deep.equal(['habits:FORUM:group-2']);
        expect([...otherBrand.rooms]).to.deep.equal(['therr:FORUM:group-1']);
    });

    it('cancels a join that was allowed while the group was still public', async () => {
        let answer: any;
        sinon.stub(restRequestModule, 'default').returns(new Promise((resolve, reject) => { answer = reject; }) as any);
        const socket = buildSocket();
        join(socket, 'reader');

        end([socket], madePrivate);
        answer({ response: { status: 403, data: { canRead: true } } });
        await flush();

        expect(socket.join.called).to.be.eq(false);
    });
});

describe('a deleted account (#3684)', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('disconnects every socket of that person, and nobody else', () => {
        const [phone, laptop, other, anonymous] = [buildSocket(), buildSocket(), buildSocket(), buildSocket()];
        phone.data.verifiedUserId = 'deleted';
        laptop.data.verifiedUserId = 'deleted';
        other.data.verifiedUserId = 'member';

        handleUserDeleted(buildIo([phone, laptop, other, anonymous]), JSON.stringify({ userId: 'deleted' }));

        expect(phone.disconnect.calledOnceWithExactly(true)).to.be.eq(true);
        expect(laptop.disconnect.calledOnceWithExactly(true)).to.be.eq(true);
        expect(other.disconnect.called).to.be.eq(false);
        expect(anonymous.disconnect.called).to.be.eq(false);
    });

    it('subscribes to both channels, and handles each message by its channel', async () => {
        sinon.stub(restRequestModule, 'default').resolves({ data: { id: 'msg-1' } } as any);
        sinon.stub(Redis.prototype, 'connect').resolves();
        const subscribe = sinon.stub(Redis.prototype, 'subscribe').resolves(2 as any);
        const socket = buildSocket();
        socket.data.verifiedUserId = 'reader';
        join(socket, 'reader');
        await flush();

        const client = subscribeToGroupAccessEnded(buildIo([socket]));
        expect(subscribe.args[0]).to.deep.equal([GROUP_ACCESS_ENDED_CHANNEL, USER_DELETED_CHANNEL]);

        client.emit('message', GROUP_ACCESS_ENDED_CHANNEL, JSON.stringify({ brandVariation: 'habits', groupId: 'group-1', userId: 'reader' }));
        expect(socket.rooms.size).to.equal(0);
        expect(socket.disconnect.called).to.be.eq(false);

        client.emit('message', USER_DELETED_CHANNEL, JSON.stringify({ userId: 'reader' }));
        expect(socket.disconnect.calledOnce).to.be.eq(true);
    });

    it('disconnects nobody for a malformed message', () => {
        const socket = buildSocket();

        ['not json', 'null', '{}'].forEach((message) => handleUserDeleted(buildIo([socket]), message));

        expect(socket.disconnect.called).to.be.eq(false);
    });
});
