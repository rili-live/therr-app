import * as socketio from 'socket.io';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { SocketServerActionTypes, SOCKET_MIDDLEWARE_ACTION } from 'therr-js-utilities/constants';
import { IInternalConfig } from 'therr-js-utilities/internal-rest-request';
import redisSessions from '../store/redisSessions';
import notifyConnections from '../utilities/notify-connections';
import { UserStatus } from '../constants';
import { getSessionUser } from './auth';

export interface ILoginData {
    idToken: string;
    userName: string;
    firstName: string;
    lastName: string;
    id: string;
}

interface IUpdateSessionnArgs {
    appName: string;
    socket: socketio.Socket;
    data: {
        details: ILoginData;
        socketDetails: any;
        isAuthenticated: boolean;
    };
}

const update = (internalConfig: IInternalConfig, {
    appName,
    socket,
    data,
}: IUpdateSessionnArgs, decodedAuthenticationToken: any) => {
    // The id comes from the verified token, not the payload, as at LOGIN: any signed-in user could
    // otherwise move another user's session onto their own socket.
    const user = getSessionUser(data?.details, decodedAuthenticationToken);
    const previousSocketId = data?.socketDetails?.session?.id || null;

    logSpan({
        level: 'info',
        messageOrigin: 'SOCKET_IO_LOGS',
        messages: `User, ${user.userName} with socketId ${socket.id}, has refreshed the page. Updating socket.`,
        traceArgs: {
            ip: (socket.handshake.headers as any).host.split(':')[0],
            'socket.id': socket.id,
            'user.userName': user.userName,
            'user.firstName': user.firstName,
            'user.lastName': user.lastName,
            'socket.previousSocketId': previousSocketId,
        },
    });

    if (socket.handshake && (socket.handshake.headers as any) && (socket.handshake.headers as any).host && data?.isAuthenticated) {
        redisSessions.update({
            app: appName,
            socketId: socket.id,
            ip: (socket.handshake.headers as any).host.split(':')[0],
            // 30 minutes (in seconds, matching Redis setex)
            ttl: 60 * 30,
            data: {
                ...user,
                socketId: socket.id,
                previousSocketId,
                idToken: data.details?.idToken,
                status: UserStatus.ACTIVE,
            },
        }).then((response: any) => {
            notifyConnections(
                internalConfig,
                socket,
                { ...user, status: UserStatus.ACTIVE },
                SocketServerActionTypes.ACTIVE_CONNECTION_REFRESHED,
                true,
                decodedAuthenticationToken,
            );
            socket.emit(SOCKET_MIDDLEWARE_ACTION, {
                type: SocketServerActionTypes.SESSION_UPDATED,
                data: {
                    ...response,
                    status: UserStatus.ACTIVE,
                },
            });
        }).catch((err: any) => {
            logSpan({
                level: 'verbose',
                messageOrigin: 'REDIS_SESSION_ERROR',
                messages: err.toString(),
                traceArgs: {
                    appName,
                    ip: (socket.handshake.headers as any).host.split(':')[0],
                    'socket.id': socket.id,
                    'user.userName': user.userName,
                },
            });
        });
    }
};

export default update;
