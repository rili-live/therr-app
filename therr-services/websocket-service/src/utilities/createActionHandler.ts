import { Socket } from 'socket.io';
import logSpan from 'therr-js-utilities/log-or-update-span';

export interface ISocketAction {
    type: string;
    data?: any;
}

const isSocketAction = (action: any): action is ISocketAction => !!action && typeof action === 'object' && typeof action.type === 'string';

/**
 * Wraps the listener for client actions. Events that are not a `{ type, data }` action are ignored,
 * and an error thrown (or a promise rejected) while handling one is logged instead of propagating.
 *
 * socket.io does not catch listener errors, so the handler must await or return the promises it starts.
 * The payload is never logged: it can hold message text and tokens.
 */
const createActionHandler = (
    socket: Socket,
    handleAction: (action: ISocketAction) => Promise<void> | void,
) => async (action: any): Promise<void> => {
    if (!isSocketAction(action)) {
        return;
    }

    try {
        await handleAction(action);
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
    }
};

export default createActionHandler;
