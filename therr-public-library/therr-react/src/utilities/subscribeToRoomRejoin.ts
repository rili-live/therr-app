import { SocketServerActionTypes, SOCKET_MIDDLEWARE_ACTION } from 'therr-js-utilities/constants';

interface IRoomRejoinHandlers {
    /** The room the screen shows, as it was sent to `joinForum`. Undefined until the screen has asked to join. */
    getRoom: () => { roomId: string } | undefined;
    joinForum: Function;
    /** Once the server has let the socket back in: the moment to load what was said in between. */
    onRejoined: () => void;
}

/**
 * Keeps an open group chat live after its connection is replaced, and returns the unsubscribe (#3692).
 *
 * The server keeps room membership per connection, so a new connection is in no room. This listens to the
 * socket's `connect` and not to the manager's `reconnect`: a refreshed login token closes the socket and
 * opens it again by hand, which never counts as a reconnect.
 *
 * `isRejoin` asks the server not to announce the person as having joined again.
 */
const subscribeToRoomRejoin = (socketIO: any, { getRoom, joinForum, onRejoined }: IRoomRejoinHandlers): (() => void) => {
    const onConnect = () => {
        const room = getRoom();
        if (room) {
            joinForum({ ...room, isRejoin: true });
        }
    };
    // Load only after the answer. A message sent before the socket is back in the room is not relayed
    // to it, so loading any earlier could miss one.
    const onAction = (action: any) => {
        if (action?.type === SocketServerActionTypes.JOINED_ROOM
            && action.data?.isRejoin
            && action.data.roomId === getRoom()?.roomId) {
            onRejoined();
        }
    };

    socketIO.on('connect', onConnect);
    socketIO.on(SOCKET_MIDDLEWARE_ACTION, onAction);

    return () => {
        socketIO.off('connect', onConnect);
        socketIO.off(SOCKET_MIDDLEWARE_ACTION, onAction);
    };
};

export default subscribeToRoomRejoin;
