import { internalRestRequest, InternalConfigHeaders } from 'therr-js-utilities/internal-rest-request';
import { GroupMemberRoles, GroupRequestStatuses } from 'therr-js-utilities/constants';
import * as globalConfig from '../../../../global-config';

const getUserForums = (headers: InternalConfigHeaders) => internalRestRequest({
    headers,
}, {
    method: 'get',
    url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users-groups`,
});

const createUserForum = (headers: InternalConfigHeaders, groupId: string) => internalRestRequest({
    headers,
}, {
    method: 'post',
    url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users-groups/privileged`,
    data: {
        group: {
            id: groupId,
        },
        role: GroupMemberRoles.ADMIN,
        status: GroupRequestStatuses.APPROVED,
    },
});

const countForumMembers = (headers: InternalConfigHeaders, groupIds: string[]) => internalRestRequest({
    headers,
}, {
    method: 'post',
    url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users-groups/count-members`,
    data: {
        groupIds,
    },
});

const createUserForums = (headers: InternalConfigHeaders, group: any, memberIds: string[]) => internalRestRequest({
    headers,
}, {
    method: 'post',
    url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users-groups/privileged`,
    data: {
        group: {
            id: group.id,
            authorId: group.authorId,
            title: group.title,
            isPublic: group.isPublic,
            subtitle: group.subtitle,
            description: group.description,
            hashTags: group.hashTags,
        },
        role: GroupMemberRoles.ADMIN,
        status: GroupRequestStatuses.APPROVED,
        memberIds,
    },
});

/** Takes everyone who is not in the group, or invited to it, out of its live chat (#3684). */
const endNonMemberAccess = (headers: InternalConfigHeaders, groupId: string) => internalRestRequest({
    headers,
}, {
    method: 'post',
    url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users-groups/privileged/end-non-member-access`,
    data: {
        groupId,
    },
});

/** The caller's own user record (via x-userid), e.g. for their account's `createdAt`. */
const getMe = (headers: InternalConfigHeaders) => internalRestRequest({
    headers,
}, {
    method: 'get',
    url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users/me`,
});

/** The people the caller (via x-userid) has blocked, as ids in `blockedUsers`. */
const getBlockedUsers = (headers: InternalConfigHeaders) => internalRestRequest({
    headers,
}, {
    method: 'get',
    url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users/blocked`,
});

const findUsers = (headers: InternalConfigHeaders, userIds: string[]) => internalRestRequest({
    headers,
}, {
    method: 'post',
    url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users/find`,
    data: {
        ids: userIds,
    },
});

export interface IContentReport {
    contentType: 'direct-message' | 'group-message' | 'group';
    contentId: string;
    reportedUserId?: string;
    reason?: string;
}

/** Adds the report to the sender's record and emails the admins. The reporter is the caller (x-userid). */
const notifyContentReported = (headers: InternalConfigHeaders, data: IContentReport) => internalRestRequest({
    headers,
}, {
    method: 'post',
    url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users/internal/content-reported`,
    data,
});

export {
    notifyContentReported,
    getUserForums,
    createUserForum,
    countForumMembers,
    createUserForums,
    endNonMemberAccess,
    findUsers,
    getBlockedUsers,
    getMe,
};
