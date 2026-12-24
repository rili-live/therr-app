import { Socket } from 'socket.io';
import { SocketClientActionTypes } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import createTurnTaker from './createTurnTaker';

export interface ISocketAction {
    type: string;
    data?: any;
}

const CHAT_MESSAGE_TYPES: string[] = [
    SocketClientActionTypes.SEND_MESSAGE,
    SocketClientActionTypes.SEND_DIRECT_MESSAGE,
];

const isSocketAction = (action: any): action is ISocketAction => !!action && typeof action === 'object' && typeof action.type === 'string';

/**
 * Wraps the listener for client actions. Events that are not a `{ type, data }` action are ignored,
 * and an error thrown (or a promise rejected) while handling one is logged instead of propagating.
 *
 * socket.io does not catch listener errors, so the handler must await or return the promises it starts.
 * Chat messages of one socket are handled in the order they arrived (#3700). For those, the handler gets
 * `myTurn`, which it awaits before it stores the message, and its promise settles once that is done.
 * Without this, messages sent together race each other to messages-service, and the order they are
 * stored in is the order everyone sees.
 *
 * The payload is never logged: it can hold message text and tokens.
 */
const createActionHandler = (
    socket: Socket,
    handleAction: (action: ISocketAction, myTurn?: Promise<void>) => Promise<void> | void,
    takeTurn = createTurnTaker(),
) => async (action: any): Promise<void> => {
    if (!isSocketAction(action)) {
        return;
    }

    const turn = CHAT_MESSAGE_TYPES.includes(action.type) ? takeTurn() : undefined;

    try {
        await handleAction(action, turn?.hasStarted);
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'SOCKET_IO_LOGS',
            messages: `${err}`,
            traceArgs: {
                'error.message': err?.message,
                'socket.id': socket.id,
                source: 'socketActionHandler',
            },
        });
    } finally {
        turn?.end();
    }
};

export default createActionHandler;
