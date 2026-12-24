import { SocketClientActionTypes } from 'therr-js-utilities/constants';
import { IDirectMsgReaction, MessageActionTypes } from '../../types/redux/messages';
import MessagesService from '../../services/MessagesService';
import formatMessageTime from '../../utilities/formatMessageTime';

// The latest reaction request per direct message. Two quick taps put two requests in flight, and
// only the newer one may write its answer (or its rollback) to the thread: an older one landing
// last would show a reaction the viewer has already changed.
const latestReactionRequest = new Map<string, number>();
let reactionRequestSeq = 0;

const Messages = {
    searchDMs: (query: any, contextUserDetails) => (dispatch: any) => MessagesService.searchDMs(query).then((response: any) => {
        if (response?.isOfflineFallback) return;
        const data = { // TODO: Consider doing this mapping on the server side
            messages: response.data.results.map((directMessage) => ({
                id: directMessage.id,
                key: directMessage.id,
                fromUserId: directMessage.fromUserId,
                fromUserName: directMessage.fromUserId === contextUserDetails.id
                    ? contextUserDetails.userName
                    : 'You',
                text: directMessage.message,
                // `createdAt` is the server's UTC text; format the raw timestamp in the reader's zone (#3411)
                time: formatMessageTime(directMessage.createdAtUnformatted, `${directMessage.createdAt}`),
                // Screens format this one, because only they know the reader's locale
                createdAtUnformatted: directMessage.createdAtUnformatted,
                reactions: Array.isArray(directMessage.reactions) ? directMessage.reactions : [],
            })),
            contextUserId: query.query,
            isLastPage: response.data.results.length < query.itemsPerPage,
        };

        dispatch({
            type: query.pageNumber > 1 ? MessageActionTypes.GET_MORE_DIRECT_MESSAGES : MessageActionTypes.GET_DIRECT_MESSAGES,
            data,
        });
    }).catch((err) => { console.log(err); throw err; }),
    searchMyDMs: (query: any, userDetails) => (dispatch: any) => MessagesService.searchMyDMs(query).then((response: any) => {
        if (response?.isOfflineFallback) return undefined;
        dispatch({
            type: query.pageNumber > 1 ? MessageActionTypes.GET_MORE_OF_MY_DIRECT_MESSAGES : MessageActionTypes.GET_MY_DIRECT_MESSAGES,
            data: response?.data,
        });

        return response?.data;
    }).catch((err) => { console.log(err); throw err; }),
    /**
     * Sets (or, with `emoji: null`, clears) the viewer's reaction on one DM in the thread with
     * `contextUserId`. Optimistic: `optimisticReactions` show at once, the server's answer replaces
     * them, and a failure puts `previousReactions` back and rejects so the screen can say so.
     * A response or failure that a newer request on the same message has overtaken changes nothing.
     */
    setDMReaction: ({
        contextUserId,
        directMessageId,
        emoji,
        optimisticReactions,
        previousReactions,
    }: {
        contextUserId: string;
        directMessageId: string;
        emoji: string | null;
        optimisticReactions: IDirectMsgReaction[];
        previousReactions: IDirectMsgReaction[];
    }) => (dispatch: any) => {
        const update = (reactions: IDirectMsgReaction[]) => dispatch({
            type: MessageActionTypes.UPDATE_DIRECT_MESSAGE_REACTIONS,
            data: { contextUserId, directMessageId, reactions },
        });

        reactionRequestSeq += 1;
        const requestSeq = reactionRequestSeq;
        latestReactionRequest.set(directMessageId, requestSeq);
        const isLatest = () => latestReactionRequest.get(directMessageId) === requestSeq;
        const settle = () => {
            if (isLatest()) {
                latestReactionRequest.delete(directMessageId);
            }
        };

        update(optimisticReactions);

        return MessagesService.setDMReaction(directMessageId, emoji)
            .then((response: any) => {
                const reactions = response?.data?.reactions;
                if (Array.isArray(reactions) && isLatest()) {
                    update(reactions);
                    // Tell the other participant live (#3352). Only the id travels: the server
                    // re-reads the stored reactions and checks this viewer is in the thread.
                    dispatch({
                        type: SocketClientActionTypes.RELAY_DIRECT_MESSAGE_REACTION,
                        data: { directMessageId },
                    });
                }
                settle();
                return reactions;
            })
            .catch((err) => {
                if (isLatest()) {
                    update(previousReactions);
                }
                settle();
                throw err;
            });
    },
    markDmsRead: () => (dispatch: any) => {
        dispatch({ type: MessageActionTypes.MARK_DMS_READ });
    },
    searchForumMessages: (forumId: string, userId: string, query: any) => (dispatch: any) => MessagesService
        .searchForumMessages(forumId, query)
        .then((response: any) => {
            if (response?.isOfflineFallback) return;
            const messages = response.data.results.map((forumMessage) => ({
                ...forumMessage,
                key: forumMessage.id,
                fromUserImgSrc: `https://robohash.org/${forumMessage.fromUserId}`,
                text: forumMessage.message,
                time: formatMessageTime(forumMessage.createdAtUnformatted, `${forumMessage.createdAt}`),
            }));
            dispatch({
                type: query.pageNumber > 1 ? MessageActionTypes.GET_MORE_FORUM_MESSAGES : MessageActionTypes.GET_FORUM_MESSAGES,
                data: {
                    roomId: forumId,
                    messages,
                    isLastPage: response.data.results.length < query.itemsPerPage,
                },
            });
        })
        .catch((err) => {
            console.log(err);
            // No longer allowed to read the group: take away what was loaded before, so that the screen
            // shows the reason and not an old chat that looks live
            if (Number(err?.statusCode) === 403) {
                dispatch({
                    type: MessageActionTypes.GET_FORUM_MESSAGES,
                    data: { roomId: forumId, messages: [], isLastPage: true },
                });
            }
            throw err;
        }),
};

export default Messages;
