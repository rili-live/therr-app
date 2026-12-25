import { SocketClientActionTypes } from 'therr-js-utilities/constants';
import UserConnections from '../UserConnections';
import UserConnectionsService from '../../../services/UserConnectionsService';

jest.mock('../../../services/UserConnectionsService', () => ({
    __esModule: true,
    default: { update: jest.fn() },
}));

const mockUpdate = UserConnectionsService.update as jest.Mock;

describe('UserConnections.update', () => {
    const data = {
        connection: { otherUserId: 'sam', requestStatus: 'complete' },
        user: { id: 'me' },
    };

    beforeEach(() => mockUpdate.mockReset());

    it('saves over HTTP, then sends the socket event that tells the other person', async () => {
        mockUpdate.mockResolvedValue({ data: { id: 'connection-1' } });
        const dispatch = jest.fn();

        const result = await UserConnections.update(data)(dispatch);

        expect(mockUpdate).toHaveBeenCalledWith('sam', { requestStatus: 'complete' });
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(dispatch).toHaveBeenCalledWith({
            type: SocketClientActionTypes.UPDATE_USER_CONNECTION,
            data: { ...data, connection: { ...data.connection, isSaved: true } },
        });
        expect(result).toEqual({ id: 'connection-1' });
    });

    // The screens used to hear nothing, and showed a refused answer as saved (#3721).
    it('rejects and sends no socket event when users-service answers 403', async () => {
        const refusal = { statusCode: 403, message: 'You cannot accept this connection request' };
        mockUpdate.mockRejectedValue(refusal);
        const dispatch = jest.fn();

        await expect(UserConnections.update(data)(dispatch)).rejects.toEqual(refusal);

        expect(dispatch).not.toHaveBeenCalled();
    });
});
