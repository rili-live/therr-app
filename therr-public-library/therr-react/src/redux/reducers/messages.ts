import { produce } from 'immer';
import { SocketClientActionTypes, SocketServerActionTypes } from 'therr-js-utilities/constants';
import { IMessagesState, MessageActionTypes } from '../../types/redux/messages';
import formatMessageTime from '../../utilities/formatMessageTime';

const MAX_THREAD_MESSAGES = 200;

const initialState: IMessagesState = {
    forums: [],
    dms: {},
    myDMs: {},
    forumMsgs: {},
    hasUnreadDms: false,
};

// Socket messages carry `time` as text formatted in the server's zone (UTC) and, from current servers,
// the raw `createdAt`. Show the reader's local time when the raw value is there (#3411), and keep it as
// `createdAtUnformatted`, the name loaded messages use, so screens can format it in the reader's locale.
const withLocalTime = (message: any) => (message?.createdAt
    ? { ...message, time: formatMessageTime(message.createdAt, message.time), createdAtUnformatted: message.createdAt }
    : message);

const messages = produce((draft: IMessagesState, action: any) => {
    switch (action.type) {
        // FORUMS
        case SocketServerActionTypes.JOINED_ROOM:
        case SocketServerActionTypes.LEFT_ROOM:
        case SocketServerActionTypes.OTHER_JOINED_ROOM:
        case SocketServerActionTypes.SEND_MESSAGE:
            if (action.data?.roomId) {
                if (!draft.forumMsgs[action.data.roomId]) {
                    draft.forumMsgs[action.data.roomId] = [];
                }
                if (action.data?.message) {
                    (draft.forumMsgs[action.data.roomId] as any[]).unshift(withLocalTime(action.data.message));
                }
            }
            break;
        case MessageActionTypes.GET_FORUM_MESSAGES: {
            const initialMsgsList = action.data.messages || [];
            if (action.data.isLastPage && initialMsgsList.length) {
                initialMsgsList[initialMsgsList.length - 1].isFirstMessage = true;
            }
            draft.forumMsgs[action.data.roomId] = initialMsgsList;
            break;
        }
        case MessageActionTypes.GET_MORE_FORUM_MESSAGES: {
            if (!draft.forumMsgs[action.data.roomId]) {
                draft.forumMsgs[action.data.roomId] = [] as any;
            }
            const prevMsgs = draft.forumMsgs[action.data.roomId] as any[];
            prevMsgs.push(...(action.data.messages || []));
            if (prevMsgs.length > MAX_THREAD_MESSAGES) {
                prevMsgs.splice(0, prevMsgs.length - MAX_THREAD_MESSAGES);
            }
            if (action.data.isLastPage && prevMsgs.length) {
                prevMsgs[prevMsgs.length - 1].isFirstMessage = true;
            }
            break;
        }

        // DMS
        case MessageActionTypes.GET_DIRECT_MESSAGES: {
            const initialDMsList = action.data.messages || [];
            if (action.data.isLastPage && initialDMsList.length) {
                initialDMsList[initialDMsList.length - 1].isFirstMessage = true;
            }
            draft.dms[action.data.contextUserId] = initialDMsList;
            break;
        }
        case MessageActionTypes.GET_MORE_DIRECT_MESSAGES: {
            if (!draft.dms[action.data.contextUserId]) {
                draft.dms[action.data.contextUserId] = [] as any;
            }
            const prevDMs = draft.dms[action.data.contextUserId] as any[];
            prevDMs.push(...(action.data.messages || []));
            if (prevDMs.length > MAX_THREAD_MESSAGES) {
                prevDMs.splice(0, prevDMs.length - MAX_THREAD_MESSAGES);
            }
            if (action.data.isLastPage && prevDMs.length) {
                prevDMs[prevDMs.length - 1].isFirstMessage = true;
            }
            break;
        }
        case MessageActionTypes.GET_MY_DIRECT_MESSAGES:
            draft.myDMs = action.data.results;
            draft.myDMsPagination = { ...action.data.pagination };
            break;
        case MessageActionTypes.GET_MORE_OF_MY_DIRECT_MESSAGES:
            draft.myDMs = [...draft.myDMs, ...action.data.results];
            draft.myDMsPagination = { ...action.data.pagination };
            break;
        case SocketServerActionTypes.SEND_DIRECT_MESSAGE: {
            if (!draft.dms[action.data.contextUserId]) {
                draft.dms[action.data.contextUserId] = [] as any;
            }
            (draft.dms[action.data.contextUserId] as any[]).unshift(withLocalTime(action.data.message));
            draft.hasUnreadDms = true;
            break;
        }
        // The other participant's reaction, relayed live (#3352); `contextUserId` is the reactor.
        case SocketServerActionTypes.DIRECT_MESSAGE_REACTIONS_UPDATED:
        case MessageActionTypes.UPDATE_DIRECT_MESSAGE_REACTIONS: {
            const thread = draft.dms[action.data?.contextUserId] as any[] | undefined;
            const message = thread?.find((dm) => dm.id === action.data?.directMessageId);
            if (message) {
                message.reactions = action.data.reactions || [];
            }
            break;
        }
        case MessageActionTypes.MARK_DMS_READ:
            draft.hasUnreadDms = false;
            break;
        case SocketClientActionTypes.LOGOUT:
            draft.forums = [];
            draft.dms = {};
            draft.forumMsgs = {};
            break;
        default:
            break;
    }
}, initialState);

export default messages;
