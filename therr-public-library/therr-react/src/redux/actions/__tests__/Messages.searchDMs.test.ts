import Messages from '../Messages';
import MessagesService from '../../../services/MessagesService';

jest.mock('../../../services/MessagesService', () => ({
    __esModule: true,
    default: { searchDMs: jest.fn() },
}));

describe('Messages.searchDMs', () => {
    it('keeps the raw timestamp, so screens can format it in the reader\'s locale (#3411)', async () => {
        const createdAtUnformatted = '2026-12-10T04:32:00.000Z';
        (MessagesService.searchDMs as jest.Mock).mockResolvedValue({
            data: {
                results: [{
                    id: 'dm1', fromUserId: 'user1', message: 'hola', createdAt: '12/10/26, 4:32am', createdAtUnformatted,
                }],
            },
        });
        const dispatch = jest.fn();

        await Messages.searchDMs({ query: 'user1', pageNumber: 1, itemsPerPage: 50 }, { id: 'user1' })(dispatch);

        expect(dispatch.mock.calls[0][0].data.messages[0].createdAtUnformatted).toBe(createdAtUnformatted);
    });
});
