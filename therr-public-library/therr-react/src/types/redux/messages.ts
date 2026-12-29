export interface IDirectMsgReaction {
    userId: string;
    emoji: string;
}

export interface IDirectMsg {
    key: number | string;
    id?: string;
    fromUserId?: string;
    fromUserName: string;
    fromUserImgSrc: string;
    text: string;
    time: string;
    createdAtUnformatted?: string; // raw timestamp; absent from older servers and older cached messages
    isAnnouncement?: boolean;
    isFirstMessage?: boolean;
    // One per person, in first-reacted order. Absent on messages that arrived over the socket,
    // which are new and so have none yet.
    reactions?: IDirectMsgReaction[];
}

export interface IForumMsg {
    key: string;
    fromUserId?: string; // absent on the reader's own live messages, and on live ones from older servers
    fromUserName: string;
    fromUserImgSrc: string;
    time: string;
    createdAtUnformatted?: string; // raw timestamp; absent from older servers and older cached messages
    text: string;
    isAnnouncement?: boolean;
}

export type IForumMsgList = IForumMsg[];
export type IForumMsgs = {[index: string]: IForumMsgList};

export interface IMessagesState {
    forums: any[];
    dms: Record<string, IDirectMsg[]>;
    myDMs: any;
    myDMsPagination?: any;
    forumMsgs: Record<string, IForumMsgList>;
    hasUnreadDms: boolean;
}

export enum MessageActionTypes {
    GET_DIRECT_MESSAGES = 'GET_DIRECT_MESSAGES',
    GET_MORE_DIRECT_MESSAGES = 'GET_MORE_DIRECT_MESSAGES',
    GET_MY_DIRECT_MESSAGES = 'GET_MY_DIRECT_MESSAGES',
    GET_MORE_OF_MY_DIRECT_MESSAGES = 'GET_MORE_OF_MY_DIRECT_MESSAGES',
    GET_FORUM_MESSAGES = 'GET_FORUM_MESSAGES',
    GET_MORE_FORUM_MESSAGES = 'GET_MORE_FORUM_MESSAGES',
    MARK_DMS_READ = 'MARK_DMS_READ',
    UPDATE_DIRECT_MESSAGE_REACTIONS = 'UPDATE_DIRECT_MESSAGE_REACTIONS',
}
