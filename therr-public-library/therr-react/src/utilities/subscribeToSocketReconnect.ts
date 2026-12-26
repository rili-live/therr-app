interface IReconnectHandlers {
    /** Before each attempt: the moment to put a refreshed token on the handshake. */
    onAttempt: () => void;
    /** Once the connection is back. What the socket emits here is sent when it has joined it. */
    onReconnect: () => void;
}

/**
 * Listens for the socket coming back after a dropped connection, and returns the unsubscribe.
 *
 * Since socket.io-client v3 the `reconnect*` events belong to the manager (`socketIO.io`). The socket
 * itself never emits them, and listening there fails without a word: the server then keeps the
 * person's session on the closed connection, so they show as away and get no live messages (#3690).
 */
const subscribeToSocketReconnect = (socketIO: any, { onAttempt, onReconnect }: IReconnectHandlers): (() => void) => {
    const manager = socketIO.io;

    manager.on('reconnect_attempt', onAttempt);
    manager.on('reconnect', onReconnect);

    return () => {
        manager.off('reconnect_attempt', onAttempt);
        manager.off('reconnect', onReconnect);
    };
};

export default subscribeToSocketReconnect;
