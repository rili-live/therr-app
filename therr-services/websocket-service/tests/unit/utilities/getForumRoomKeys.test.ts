import { expect } from 'chai';
import { getForumRoomKeys } from '../../../src/utilities/get-socket-rooms-list';
import { getRoomKey } from '../../../src/handlers/rooms';
import getUserRoomKey from '../../../src/utilities/userRoom';

describe('getForumRoomKeys', () => {
    // On disconnect, "left the room" goes to every room listed here. The person's own room would send
    // it to their other devices.
    it('leaves out the socket\'s own room and the person\'s room', () => {
        const forumRoom = getRoomKey('habits', 'group-1');
        const socket = { id: 'socket-1', rooms: new Set(['socket-1', getUserRoomKey('user-1'), forumRoom]) };

        expect(getForumRoomKeys(socket as any)).to.deep.equal([forumRoom]);
    });
});
