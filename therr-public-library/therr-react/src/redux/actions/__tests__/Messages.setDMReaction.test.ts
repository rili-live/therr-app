import { SocketClientActionTypes } from 'therr-js-utilities/constants';
import Messages from '../Messages';
import MessagesService from '../../../services/MessagesService';
import { MessageActionTypes } from '../../../types/redux/messages';

jest.mock('../../../services/MessagesService', () => ({
    __esModule: true,
    default: {
        setDMReaction: jest.fn(),
    },
}));

const mockSetDMReaction = MessagesService.setDMReaction as jest.Mock;

const deferred = () => {
    let resolve: (value?: any) => void = () => undefined;
    let reject: (reason?: any) => void = () => undefined;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
};

const reactionsDispatched = (dispatch: jest.Mock) => dispatch.mock.calls
    .map(([action]) => action)
    .filter((action) => action.type === MessageActionTypes.UPDATE_DIRECT_MESSAGE_REACTIONS)
    .map((action) => action.data.reactions);

const relaysDispatched = (dispatch: jest.Mock) => dispatch.mock.calls
    .map(([action]) => action)
    .filter((action) => action.type === SocketClientActionTypes.RELAY_DIRECT_MESSAGE_REACTION)
    .map((action) => action.data);

const HEART = [{ userId: 'me', emoji: '❤️' }];
const LAUGH = [{ userId: 'me', emoji: '😂' }];

describe('Messages.setDMReaction', () => {
    beforeEach(() => {
        mockSetDMReaction.mockReset();
    });

    it('shows the optimistic reactions, then the server\'s answer', async () => {
        mockSetDMReaction.mockResolvedValue({ data: { reactions: HEART } });
        const dispatch = jest.fn();

        await Messages.setDMReaction({
            contextUserId: 'them', directMessageId: 'dm-a', emoji: '❤️', optimisticReactions: HEART, previousReactions: [],
        })(dispatch);

        expect(reactionsDispatched(dispatch)).toEqual([HEART, HEART]);
    });

    it('asks the socket to relay the saved reaction to the other participant, by id only (#3352)', async () => {
        mockSetDMReaction.mockResolvedValue({ data: { reactions: HEART } });
        const dispatch = jest.fn();

        await Messages.setDMReaction({
            contextUserId: 'them', directMessageId: 'dm-relay', emoji: '❤️', optimisticReactions: HEART, previousReactions: [],
        })(dispatch);

        expect(relaysDispatched(dispatch)).toEqual([{ directMessageId: 'dm-relay' }]);
    });

    it('relays nothing when the write fails', async () => {
        mockSetDMReaction.mockRejectedValue(new Error('500'));
        const dispatch = jest.fn();

        await expect(Messages.setDMReaction({
            contextUserId: 'them', directMessageId: 'dm-norelay', emoji: '❤️', optimisticReactions: HEART, previousReactions: [],
        })(dispatch)).rejects.toThrow('500');

        expect(relaysDispatched(dispatch)).toEqual([]);
    });

    it('puts the previous reactions back and rejects when the server refuses', async () => {
        mockSetDMReaction.mockRejectedValue(new Error('500'));
        const dispatch = jest.fn();

        await expect(Messages.setDMReaction({
            contextUserId: 'them', directMessageId: 'dm-b', emoji: '❤️', optimisticReactions: HEART, previousReactions: [],
        })(dispatch)).rejects.toThrow('500');

        expect(reactionsDispatched(dispatch)).toEqual([HEART, []]);
    });

    it('keeps a newer tap when an older request answers last', async () => {
        const first = deferred();
        const second = deferred();
        mockSetDMReaction.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const dispatch = jest.fn();

        const firstTap = Messages.setDMReaction({
            contextUserId: 'them', directMessageId: 'dm-c', emoji: '❤️', optimisticReactions: HEART, previousReactions: [],
        })(dispatch);
        const secondTap = Messages.setDMReaction({
            contextUserId: 'them', directMessageId: 'dm-c', emoji: '😂', optimisticReactions: LAUGH, previousReactions: HEART,
        })(dispatch);

        second.resolve({ data: { reactions: LAUGH } });
        await secondTap;
        first.resolve({ data: { reactions: HEART } });
        await firstTap;

        expect(reactionsDispatched(dispatch)).toEqual([HEART, LAUGH, LAUGH]);
    });

    it('does not roll back over a newer tap when an older request fails', async () => {
        const first = deferred();
        mockSetDMReaction.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ data: { reactions: LAUGH } });
        const dispatch = jest.fn();

        const firstTap = Messages.setDMReaction({
            contextUserId: 'them', directMessageId: 'dm-d', emoji: '❤️', optimisticReactions: HEART, previousReactions: [],
        })(dispatch);
        await Messages.setDMReaction({
            contextUserId: 'them', directMessageId: 'dm-d', emoji: '😂', optimisticReactions: LAUGH, previousReactions: HEART,
        })(dispatch);

        first.reject(new Error('timeout'));
        await expect(firstTap).rejects.toThrow('timeout');

        expect(reactionsDispatched(dispatch)).toEqual([HEART, LAUGH, LAUGH]);
    });
});
