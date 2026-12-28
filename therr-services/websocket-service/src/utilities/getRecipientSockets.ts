import * as socketio from 'socket.io';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { IInternalConfig } from 'therr-js-utilities/internal-rest-request';
import { BrandVariations } from 'therr-js-utilities/constants';
import redisHelper from './redisHelper';

export const getBrand = (internalConfig: IInternalConfig) => (internalConfig.headers?.['x-brand-variation'] as string | undefined) || BrandVariations.THERR;

/**
 * The recipient's open sockets on this brand, looked up on the server.
 *
 * A socket id in the client's payload is only a hint: it is whatever the sender's app last saw, so
 * it is missing or out of date more often than not, and it could name anyone's socket. The hint is
 * used only when the session lookup finds nothing (a session expires after 30 minutes, an open
 * socket does not), and only if that socket authenticated as the recipient.
 *
 * Never rejects. A failed lookup reads as offline, so the message is still stored and notified.
 */
const getRecipientSockets = async (socket: socketio.Socket, recipientId: string, brand: string, socketIdHint?: any) => {
    const fetchBrandSockets = async (socketId: string) => (await socket.nsp.in(socketId).fetchSockets())
        .filter((recipientSocket) => ((recipientSocket.handshake?.query?.brandVariation as string) || BrandVariations.THERR) === brand);

    try {
        const session = await redisHelper.getUserById(recipientId);
        const sessionSockets = session?.socketId ? await fetchBrandSockets(session.socketId) : [];
        if (sessionSockets.length || !socketIdHint || typeof socketIdHint !== 'string') {
            return sessionSockets;
        }

        return (await fetchBrandSockets(socketIdHint))
            .filter((recipientSocket) => recipientSocket.data?.decodedToken?.id === recipientId);
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'SOCKET_IO_LOGS',
            messages: err?.toString(),
            traceArgs: {
                'error.message': err?.message,
                source: 'getRecipientSockets',
            },
        });
        return [];
    }
};

/**
 * Whether the recipient's session was moved to their other device because the one they used last closed
 * or logged out (#3824). That device can be a browser tab nobody is looking at.
 *
 * Never rejects. A failed lookup reads as handed over, so the recipient is notified.
 */
export const isSessionHandedOver = (recipientId: string): Promise<boolean> => redisHelper.getUserById(recipientId)
    .then((session) => !!session?.user?.isHandedOver)
    .catch(() => true);

export default getRecipientSockets;
