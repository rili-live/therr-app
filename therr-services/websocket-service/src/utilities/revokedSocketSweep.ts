import logSpan from 'therr-js-utilities/log-or-update-span';
import tokenRevocation from '../store/tokenRevocation';
import { disconnectRevokedSocket } from './authenticate';

export const REVOKED_SOCKET_SWEEP_INTERVAL_MS = 30 * 1000;

/**
 * Disconnects every socket whose cached token has since been revoked.
 *
 * `authenticate` catches a revoked token the next time its socket sends an action. A socket that
 * only listens sends none, yet it is still the address other users' direct messages and presence
 * updates are delivered to. This sweep closes those within one interval of the revocation (#3379).
 *
 * Only sockets that have authenticated carry a decoded token, and only those can be the target of
 * a session, a room or a direct message, so the others are left alone.
 *
 * @returns how many sockets were disconnected
 */
export const sweepRevokedSockets = async (sockets: Iterable<any>): Promise<number> => {
    const candidates = [...sockets].filter((socket) => socket?.connected && socket.data?.decodedToken);
    if (!candidates.length) {
        return 0;
    }

    const revoked = await tokenRevocation.findRevoked(candidates.map((socket) => socket.data.decodedToken));
    let disconnected = 0;

    candidates.forEach((socket, index) => {
        if (revoked[index] && socket.connected) {
            disconnectRevokedSocket(socket);
            disconnected += 1;
        }
    });

    return disconnected;
};

/**
 * Runs the sweep over this pod's sockets on an interval. Each pod sweeps its own sockets, so this
 * scales with replicas without coordination.
 */
export const startRevokedSocketSweep = (io, intervalMs = REVOKED_SOCKET_SWEEP_INTERVAL_MS) => {
    // Connect now, at startup, so the first socket action is checked as well.
    tokenRevocation.connect();

    const timer = setInterval(() => {
        sweepRevokedSockets(io.of('/').sockets.values())
            .then((disconnected) => {
                if (disconnected) {
                    logSpan({
                        level: 'info',
                        messageOrigin: 'SOCKET_IO_LOGS',
                        messages: `Disconnected ${disconnected} socket(s) with revoked tokens`,
                        traceArgs: {
                            'sockets.disconnected': disconnected,
                        },
                    });
                }
            })
            .catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'SOCKET_IO_LOGS',
                    messages: ['Revoked socket sweep failed'],
                    traceArgs: {
                        'error.message': err?.message,
                    },
                });
            });
    }, intervalMs);

    // Never keep the process alive (or a test runner open) just for the sweep
    timer.unref?.();

    return timer;
};
