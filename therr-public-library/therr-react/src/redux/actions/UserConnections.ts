import { SocketClientActionTypes } from 'therr-js-utilities/constants';
import { UserConnectionActionTypes } from '../../types/redux/userConnections';
import UserConnectionsService from '../../services/UserConnectionsService';
import { UserActionTypes } from '../../types/redux/user';
import { isOfflineError } from '../../utilities/cacheHelpers';

const UserConnections = {
    search: (query: any, userId: number) => (dispatch: any) => UserConnectionsService.search(query).then((response: any) => {
        if (response?.isOfflineFallback) return;
        dispatch({
            type: SocketClientActionTypes.LOAD_ACTIVE_CONNECTIONS,
            data: {
                connections: response.data.results,
                userId,
            },
        });
        dispatch({
            type: UserConnectionActionTypes.GET_USER_CONNECTIONS,
            data: response.data.results,
        });
    }).catch((err) => { if (!isOfflineError(err)) { throw err; } }),
    create: (data: any, user) => (dispatch: any) => UserConnectionsService.create(data).then((response) => {
        dispatch({
            type: SocketClientActionTypes.CREATE_USER_CONNECTION,
            data: {
                connection: response && response.data,
                user,
            },
        });
        return Promise.resolve(response?.data);
    }),
    /**
     * Saves over HTTP, so the caller learns whether the server accepted it: rejects when it is refused.
     * The socket event that follows is what tells the other person live. `isSaved` keeps the
     * websocket-service from saving it a second time: a disconnected socket holds the event until it
     * reconnects, and by then the connection may have changed again.
     */
    update: (data: any) => (dispatch: any) => {
        const { otherUserId, ...changes } = data.connection;

        return UserConnectionsService.update(otherUserId, changes).then((response) => {
            dispatch({
                type: SocketClientActionTypes.UPDATE_USER_CONNECTION,
                data: { ...data, connection: { ...data.connection, isSaved: true } },
            });

            return response?.data;
        });
    },
    updateType: (otherUserId: number, type: 1 | 2 | 3 | 4 | 5) => (dispatch: any) => UserConnectionsService
        .updateType(otherUserId, type).then((response) => {
            dispatch({
                type: UserActionTypes.UPDATE_USER_IN_VIEW,
                data: {
                    connectionType: type,
                },
            });
            return Promise.resolve(response?.data);
        }),
};

export default UserConnections;
