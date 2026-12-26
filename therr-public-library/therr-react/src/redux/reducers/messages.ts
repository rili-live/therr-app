import { produce } from 'immer';
import { SocketClientActionTypes, SocketServerActionTypes } from 'therr-js-utilities/constants';
import { IMessagesState, MessageActionTypes } from '../../types/redux/messages';
import formatMessageTime from '../../utilities/formatMessageTime';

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

// Threads are newest first, so an older page goes on the end. Pages are cut by offset: a message that
// arrives after the thread was opened shifts them, and the next page starts with messages already
// shown, so skip those. There is no size cap here. The old one cut from the front, which deleted the
// newest messages once a reader had paged back past 200. Growth is limited to what the reader scrolls
// through: messages are not persisted, and opening a thread starts again from page one.
const appendOlderPage = (thread: any[], olderPage: any[]) => {
    const loadedIds = new Set(thread.map((message) => message.id).filter(Boolean));
    thread.push(...olderPage.filter((message) => !message.id || !loadedIds.has(message.id)));
};

// Page one replaces the thread, but a message can arrive live after the server read the page and before
// its answer gets here. Keep those: newer than everything on the page, and not on it.
const keepNewerLiveMessages = (thread: any[], newestPage: any[]) => {
    const newestTime = Date.parse(newestPage[0]?.createdAtUnformatted);
    const pageIds = new Set(newestPage.map((message) => message.id));
    const newer = thread.filter((message) => message.id && !message.isAnnouncement && !pageIds.has(message.id)
        && Date.parse(message.createdAtUnformatted) > newestTime);

    return [...newer, ...newestPage];
};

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
            draft.forumMsgs[action.data.roomId] = keepNewerLiveMessages(draft.forumMsgs[action.data.roomId] as any[] || [], initialMsgsList);
            break;
        }
        case MessageActionTypes.GET_MORE_FORUM_MESSAGES: {
            if (!draft.forumMsgs[action.data.roomId]) {
                draft.forumMsgs[action.data.roomId] = [] as any;
            }
            const prevMsgs = draft.forumMsgs[action.data.roomId] as any[];
            appendOlderPage(prevMsgs, action.data.messages || []);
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
            appendOlderPage(prevDMs, action.data.messages || []);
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
