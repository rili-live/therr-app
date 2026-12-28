import { Server, Socket } from 'socket.io';
import { FORUM_PREFIX } from '../handlers/rooms';

/** The group rooms a socket is in: not its own room, nor the one for all of the person's devices. */
export const getForumRoomKeys = (socket: Socket) => [...socket.rooms].filter((id) => id.includes(FORUM_PREFIX));

/**
 * The group rooms this socket is in, with how many sockets are in each.
 *
 * Only its own rooms: a room key holds the group's id, and other people's rooms include private
 * groups and groups of other brands.
 */
const getSocketRoomsList = (io: Server, socket: Socket) => {
    const forumRoomKeys = getForumRoomKeys(socket);

    return Promise.all(forumRoomKeys.map((roomKey) => io.in(roomKey).allSockets()
        .then((socketIds) => ({
            roomKey: roomKey.replace(FORUM_PREFIX, ''),
            length: socketIds.size,
        }))));
};

export default getSocketRoomsList;
