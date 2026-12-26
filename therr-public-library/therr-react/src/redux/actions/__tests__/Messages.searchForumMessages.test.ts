import MessagesActions from '../Messages';
import MessagesService from '../../../services/MessagesService';
import { MessageActionTypes } from '../../../types/redux/messages';

describe('searchForumMessages refused', () => {
    const search = async (statusCode: number) => {
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        jest.spyOn(MessagesService, 'searchForumMessages').mockRejectedValue({ statusCode });
        const dispatch = jest.fn();
        await expect(MessagesActions.searchForumMessages('group-1', 'me', { pageNumber: 1 })(dispatch)).rejects.toEqual({ statusCode });
        return dispatch.mock.calls.map(([action]) => action);
    };

    afterEach(() => jest.restoreAllMocks());

    it('empties the chat of someone who may no longer read it (#3692)', async () => {
        expect(await search(403)).toEqual([{
            type: MessageActionTypes.GET_FORUM_MESSAGES,
            data: { roomId: 'group-1', messages: [], isLastPage: true },
        }]);
    });

    it('keeps the chat when the request failed for another reason', async () => {
        expect(await search(500)).toEqual([]);
    });
});
