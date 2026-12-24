import { expect } from 'chai';
import sinon from 'sinon';
import * as restRequestModule from '../../../src/utilities/restRequest';
import { joinRoom } from '../../../src/handlers/rooms';
import { handleGroupAccessEnded } from '../../../src/store/groupAccessEvents';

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

const end = (sockets: any[], event: any = { brandVariation: 'habits', groupId: 'group-1', userId: 'removed' }) => handleGroupAccessEnded(
    { of: () => ({ sockets: new Map(sockets.map((socket, index) => [`${index}`, socket])) }) },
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
