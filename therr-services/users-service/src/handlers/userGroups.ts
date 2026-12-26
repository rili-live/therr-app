// import { RequestHandler } from 'express';
import { internalRestRequest, InternalConfigHeaders } from 'therr-js-utilities/internal-rest-request';
import { getBrandContext, isTestAccount, parseHeaders } from 'therr-js-utilities/http';
import {
    ErrorCodes,
    GroupMemberRoles,
    GroupRequestStatuses,
    Notifications,
    PushNotifications,
} from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../store';
import handleHttpError from '../utilities/handleHttpError';
import translate from '../utilities/translator';
import * as globalConfig from '../../../../global-config';
import notifyUserOfUpdate from '../utilities/notifyUserOfUpdate';
import publishGroupAccessEnded from '../store/publishGroupAccessEnded';
import { resolveDeviceTokensForBrand } from '../utilities/sendEmailAndOrPushNotification';
import { getTaggedMembers, notifyTaggedGroupMembers } from './helpers/mentionNotifications';

// READ
const getUserGroups = (req, res) => Store.userGroups.get({
    userId: req.headers['x-userid'],
})
    .then(async (results) => {
        let userGroups = results;
        let groups: any[] = [];
        if (req.query.withGroups) {
            const {
                authorization,
                locale,
                whiteLabelOrigin,
                brandVariation,
                userId,
            } = parseHeaders(req.headers);

            const groupResponse = await internalRestRequest({
                headers: req.headers,
            }, {
                method: 'post',
                url: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}/forums/find`,
                headers: {
                    'x-localecode': locale,
                    'x-userid': userId,
                    'x-therr-origin-host': whiteLabelOrigin,
                },
                data: {
                    ids: userGroups.filter((userGroup) => [
                        GroupMemberRoles.ADMIN,
                        GroupMemberRoles.CREATOR,
                        GroupMemberRoles.EVENT_HOST,
                    ].includes(userGroup.role)).map((userGroup) => userGroup.groupId),
                },
            });

            groups = groupResponse?.data || [];
            const groupsMap = (groups).reduce((acc, cur) => {
                acc[cur.id] = cur;
                return acc;
            }, {});
            userGroups = userGroups.map((userGroup) => ({
                ...userGroup,
                group: groupsMap[userGroup.groupId],
            }));
        }

        return res.status(200).send({
            userGroups,
            groups,
        });
    })
    .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_GROUPS_ROUTES:ERROR' }));

/**
 * Takes everyone who may no longer read a group out of its live chat, after messages-service made it
 * private (#3684). The members, the people invited to it and the caller, its creator, stay: the same
 * people `getForumAccess` in messages-service lets read it.
 */
const internalEndNonMemberAccess = (req, res) => {
    const { userId } = parseHeaders(req.headers);
    const { groupId } = req.body;

    return Store.userGroups.get({
        groupId,
        status: GroupRequestStatuses.APPROVED,
    }, {
        returning: 'simple',
        shouldIncludePending: true,
    })
        .then((members) => publishGroupAccessEnded({
            brandVariation: getBrandContext(req.headers).brandVariation,
            groupId,
            keepUserIds: [...new Set<string>([userId, ...members.map((member) => member.userId)])],
        }))
        .then(() => res.status(202).send({}))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_GROUPS_ROUTES:ERROR' }));
};

// WRITE
const internalCreateUserGroups = (req, res) => {
    const {
        authorization,
        locale,
        userId,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const {
        group,
        role,
        memberIds,
        memberRole,
    } = req.body;

    // TODO: Check if group requires approval
    const status = GroupRequestStatuses.APPROVED;

    const newUserGroups = [{
        groupId: group.id,
        userId,
        status,
        shouldMuteNotifs: false,
        role,
    }];

    if (memberIds) {
        memberIds.forEach((memberId) => {
            // Default invited members to pending and member role unless otherwise specified
            newUserGroups.push({
                groupId: group.id,
                userId: memberId,
                status: GroupRequestStatuses.PENDING,
                shouldMuteNotifs: false,
                role: memberRole || GroupMemberRoles.MEMBER,
            });
        });
    }

    return Store.userGroups.create(newUserGroups)
        .then((userGroups) => {
            const userGroup = userGroups.filter((g) => g.userId === userId);
            const invitedMembers = userGroups.filter((g) => g.userId !== userId);
            if (invitedMembers?.length) {
                Store.users.getUserById(userId, ['id', 'userName']).then(([inviter]) => {
                    const promises = invitedMembers.map((member) => notifyUserOfUpdate(req.headers, {
                        userId: member.userId,
                        type: Notifications.Types.NEW_GROUP_INVITE,
                        associationId: group.id,
                        isUnread: true,
                        messageLocaleKey: Notifications.MessageKeys.NEW_GROUP_INVITE,
                        messageParams: {
                            groupId: group.id,
                            groupName: group.title,
                            inviterId: userId,
                            inviterUserName: inviter?.userName,
                        },
                    }, {
                        toUserId: member.userId,
                        fromUser: {
                            id: userId,
                            userName: inviter?.userName,
                            name: inviter?.userName,
                        },
                        retentionEmailType: PushNotifications.Types.newGroupInvite,
                        groupId: group.id,
                        groupName: group.title,
                    }, {
                        shouldCreateDBNotification: true,
                        shouldSendPushNotification: true,
                        shouldSendEmail: true,
                    }));

                    return Promise.all(promises);
                }).catch((err) => logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Failed to send NEW_GROUP_INVITE notifications'],
                    traceArgs: {
                        'error.message': err?.message,
                    },
                }));
            }

            return res.status(201).send(userGroup);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_GROUPS_ROUTES:ERROR' }));
};

const fetchGroup = (headers: any, groupId: string, timeout?: number) => {
    const { locale, userId, whiteLabelOrigin } = parseHeaders(headers);

    return internalRestRequest({
        headers,
    }, {
        method: 'get',
        url: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}/forums/${groupId}`,
        headers: {
            'x-localecode': locale,
            'x-userid': userId,
            'x-therr-origin-host': whiteLabelOrigin,
        },
        ...(timeout ? { timeout } : {}),
    }).then((response) => response.data);
};

const GROUP_LOOKUP_TIMEOUT_MS = 3000;

/**
 * Whether the caller may see who is in a group: the same people `getForumAccess` in
 * messages-service lets read it. Members and invited people are known here; only for anyone else is
 * the group itself looked up.
 */
const canSeeGroupMembers = async (headers: any, groupId: string): Promise<boolean> => {
    const { userId } = parseHeaders(headers);
    const [membership] = await Store.userGroups.get({ userId, groupId });

    if ([GroupRequestStatuses.APPROVED, GroupRequestStatuses.PENDING].includes(membership?.status)) {
        return true;
    }

    const group = await fetchGroup(headers, groupId, GROUP_LOOKUP_TIMEOUT_MS).catch((err) => {
        if (err?.response?.status === 404) {
            return undefined;
        }
        throw err;
    });

    return !!group && (!!group.isPublic || group.authorId === userId);
};

const getGroupMembers = async (req, res) => {
    const { locale, userId } = parseHeaders(req.headers);
    const groupId = req.params.id;

    try {
        // Without a user id the membership lookup would match any member of the group
        if (!userId || !(await canSeeGroupMembers(req.headers, groupId))) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.userGroups.membersPrivate'),
                statusCode: 403,
                errorCode: ErrorCodes.NOT_PERMITTED,
            });
        }

        const userGroups = await Store.userGroups.get({
            groupId,
            status: GroupRequestStatuses.APPROVED,
        }, {
            limit: req.query.limit,
            returning: req.query.returning,
            shouldIncludePending: true,
        });
        const users = await Store.users.findUsers({
            ids: userGroups.map((userGroup) => userGroup.userId),
        });
        const usersById = new Map(users.map((user) => [user.id, user]));

        return res.status(200).send({
            userGroups: userGroups.map((userGroup) => ({
                ...userGroup,
                user: usersById.get(userGroup.userId) || {},
            })),
        });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:USER_GROUPS_ROUTES:ERROR' });
    }
};

/**
 * Takes someone whose membership ended out of the group's live chat (#3682). A public group is
 * left alone, because anyone may read it. When the lookup fails the group is treated as private.
 * Never rejects, so callers need not wait for it.
 */
const endLiveChatAccess = async (headers: any, groupId: string, userId: string): Promise<void> => {
    const group = await fetchGroup(headers, groupId, GROUP_LOOKUP_TIMEOUT_MS).catch(() => undefined);

    if (!group?.isPublic) {
        await publishGroupAccessEnded({ brandVariation: getBrandContext(headers).brandVariation, groupId, userId });
    }
};

/** Joins the caller to a group they are not in yet, or accepts an invite they already have. */
const createUserGroup = async (req, res) => {
    const {
        locale,
        userId,
    } = parseHeaders(req.headers);
    const {
        groupId,
    } = req.body;

    // `create` overwrites an existing membership, so without this check joining again would undo a
    // removal, lift a read-only member's restriction, or turn an admin into a plain member.
    try {
        const [existing] = await Store.userGroups.get({ userId, groupId });
        if (existing?.status === GroupRequestStatuses.APPROVED) {
            return res.status(201).send(existing);
        }
        if (existing?.status === GroupRequestStatuses.REMOVED) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.userGroups.cannotRejoin'),
                statusCode: 403,
                errorCode: ErrorCodes.NOT_PERMITTED,
            });
        }
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:USER_GROUPS_ROUTES:ERROR' });
    }

    return fetchGroup(req.headers, groupId).then((group) => {
        // TODO: Check if group requires approval
        const status = GroupRequestStatuses.APPROVED;

        return Store.users.findUsers(
            {
                ids: [userId, group.authorId],
            },
            ['id', 'email', 'userName', 'isUnclaimed', 'deviceMobileFirebaseToken'],
        ).then((users) => {
            // NOTE: Users should already be a member of their own group, but no reason to error in that case
            if (users.length !== 2 && userId !== group.authorId) {
                return handleHttpError({
                    res,
                    message: 'User or group author not found',
                    statusCode: 400,
                });
            }
            const fromUserNames = [(users.find((u) => u.id !== group.authorId) || users[0])?.userName];

            return Store.userGroups.create([{
                groupId,
                userId,
                status,
                shouldMuteNotifs: false,
            }])
                .then(([userGroup]) => {
                    // Fetch group author and notify
                    notifyUserOfUpdate(req.headers, {
                        userId: group.authorId,
                        type: Notifications.Types.NEW_GROUP_MEMBERS,
                        associationId: groupId,
                        isUnread: true,
                        messageLocaleKey: Notifications.MessageKeys.NEW_GROUP_MEMBERS,
                        messageParams: {
                            groupId: group.id,
                            groupName: group.title,
                            members: fromUserNames.join(', '),
                        },
                    }, {
                        toUserId: group.authorId,
                        fromUserNames,
                        retentionEmailType: PushNotifications.Types.newGroupMembers,
                        groupId: group.id,
                        groupName: group.title,
                    }, {
                        shouldCreateDBNotification: true,
                        shouldSendPushNotification: true,
                        shouldSendEmail: true,
                    }).catch((err) => logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Failed to send NEW_GROUP_MEMBERS notification'],
                        traceArgs: {
                            'error.message': err?.message,
                        },
                    }));

                    return res.status(201).send(userGroup);
                });
        });
    }).catch((err) => handleHttpError({ err, res, message: 'SQL:USER_GROUPS_ROUTES:ERROR' }));
};

const GROUP_MANAGER_ROLES: string[] = [GroupMemberRoles.ADMIN, GroupMemberRoles.CREATOR];
/** `creator` is not assignable: it says who made the group. */
const ASSIGNABLE_ROLES: string[] = Object.values(GroupMemberRoles).filter((role) => role !== GroupMemberRoles.CREATOR);

/**
 * PUT /users-groups/:id, where `id` is the membership row, not the group.
 *
 * - The member may answer their own pending invite (`approved` or `denied`), and nothing else:
 *   not their role, and not a status an admin has already settled.
 * - An approved admin of the same group may change another member's role and status, but not
 *   the creator's. The creator's own row says `admin` (messages-service `createUserForum`), so who
 *   made the group is read from the group itself.
 */
const updateUserGroup = async (req, res) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { role, status } = req.body || {};

    const refuse = (statusCode: number, messageKey: string, errorCode: string) => handleHttpError({
        res, message: translate(locale, messageKey), statusCode, errorCode,
    });

    if ((role === undefined && status === undefined)
        || (role !== undefined && !ASSIGNABLE_ROLES.includes(role))
        || (status !== undefined && !(Object.values(GroupRequestStatuses) as string[]).includes(status))) {
        return refuse(400, 'errorMessages.userGroups.invalidUpdate', ErrorCodes.BAD_REQUEST);
    }

    try {
        const membership = await Store.userGroups.getById(req.params.id);
        if (!membership) {
            return refuse(404, 'errorMessages.userGroups.notFound', ErrorCodes.NOT_FOUND);
        }

        let isPermitted = false;
        if (userId && membership.userId === userId) {
            isPermitted = role === undefined
                && membership.status === GroupRequestStatuses.PENDING
                && status !== GroupRequestStatuses.PENDING;
        } else if (userId && membership.role !== GroupMemberRoles.CREATOR) {
            const [callerMembership] = await Store.userGroups.get({ userId, groupId: membership.groupId });
            isPermitted = callerMembership?.status === GroupRequestStatuses.APPROVED
                && GROUP_MANAGER_ROLES.includes(callerMembership.role)
                && (await fetchGroup(req.headers, membership.groupId))?.authorId !== membership.userId;
        }

        if (!isPermitted) {
            return refuse(403, 'errorMessages.userGroups.notPermitted', ErrorCodes.NOT_PERMITTED);
        }

        const userGroups = await Store.userGroups.update(membership.id, { role, status });

        if (status === GroupRequestStatuses.REMOVED) {
            endLiveChatAccess(req.headers, membership.groupId, membership.userId);
        }

        return res.status(201).send({ userGroups });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:USER_GROUPS_ROUTES:ERROR' });
    }
};

/** DELETE /users-groups/:id, where `id` is the group. The caller leaves it. */
const deleteUserGroup = (req, res) => {
    const {
        userId,
    } = parseHeaders(req.headers);

    return Store.userGroups.delete(req.params.id, userId)
        .then((results) => {
            // The stored id, because the one in the URL may differ in case, and room names are case-sensitive
            if (results.length) {
                endLiveChatAccess(req.headers, results[0].groupId, userId);
            }

            return res.status(201).send({
                userGroups: results,
            });
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_GROUPS_ROUTES:ERROR' }));
};

const notifyGroupMembers = (req, res) => {
    const {
        locale,
        userId,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const {
        groupId,
        groupName,
        excludedMembers,
        message,
    } = req.body;

    const exclusionMap = excludedMembers?.reduce((acc, cur) => {
        acc[cur] = cur;
        return acc;
    }, {}) || {};

    if (!groupId) {
        return handleHttpError({
            res,
            message: 'Group not found',
            statusCode: 404,
        });
    }

    // TODO: Fetch group name
    return internalRestRequest({
        headers: req.headers,
    }, {
        method: 'get',
        url: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}/forums/${groupId}`,
        headers: {
            'x-localecode': locale,
            'x-userid': userId,
            'x-therr-origin-host': whiteLabelOrigin,
        },
    }).then((groupResponse) => Store.userGroups.get({
        groupId,
        status: GroupRequestStatuses.APPROVED,
    })
        .then((userGroups) => {
            const filteredUserGroups = userGroups.filter((userGroup) => !exclusionMap[userGroup.userId]);
            const userIds = filteredUserGroups.map((userGroup) => userGroup.userId);
            const userGroupsMap = filteredUserGroups.reduce((acc, cur) => {
                acc[cur.userId] = cur;
                return acc;
            }, {});
            return Store.users.findUsers(
                {
                    ids: userIds,
                },
                ['id', 'email', 'deviceMobileFirebaseToken', 'accessLevels', 'userName', 'blockedUsers', 'settingsLocale', 'settingsPushMentions'],
            ).then(async (members) => {
                // This fan-out goes straight to push-notifications-service, past the check in
                // `sendEmailAndOrPushNotification`: a store-review / QA account's message may only
                // push to other test accounts (docs/TEST_ACCOUNTS.md, #3073).
                const isSenderTestAccount = isTestAccount(req.headers);
                const reachableMembers = members
                    .filter((member) => !isSenderTestAccount || isTestAccount(member.accessLevels))
                    .filter((member) => !Array.isArray(member.blockedUsers) || !member.blockedUsers.includes(userId));
                const users = reachableMembers.map(({
                    accessLevels, blockedUsers, userName, settingsPushMentions, ...member
                }) => member);

                // A muted chat stays muted, tags included
                const taggedMembers = getTaggedMembers(message, reachableMembers.filter((member) => !userGroupsMap[member.id].shouldMuteNotifs));
                const mentionPushIds = new Set(taggedMembers
                    .filter((member) => member.settingsPushMentions !== false)
                    .map((member) => member.id));
                // The stored title first: `groupName` is whatever the sender's client called the room
                const groupTitle = groupResponse.data?.title || groupName;
                let senderName: string | undefined;
                if (taggedMembers.length) {
                    // The socket's token can hold an old username, and its requests carry none. A missing name is
                    // left out: each reader gets "Someone" in their own language, in the app and in the push.
                    const [sender] = await Store.users.getUserById(userId, ['userName']).catch(() => []);
                    senderName = sender?.userName || undefined;
                    await notifyTaggedGroupMembers({
                        groupId,
                        groupName: groupTitle,
                        members: taggedMembers,
                        fromUserName: senderName,
                        headers: req.headers,
                    });
                }

                const usersWithGroup = users.map((user) => ({
                    ...user,
                    role: userGroupsMap[user.id].role,
                    shouldMuteNotifs: userGroupsMap[user.id].shouldMuteNotifs,
                    shouldShareLocation: userGroupsMap[user.id].shouldShareLocation,
                }));

                // Phase 2 of multi-app data isolation: replace each member's legacy
                // users.deviceMobileFirebaseToken with the brand-scoped token from
                // main.userDeviceTokens before fan-out, so a Habits group push routes
                // through Habits-registered tokens, not whatever the user happened to
                // register with first. Members with no registration for this brand
                // resolve to null and are dropped here rather than forwarded: the send
                // endpoint cannot address them ("Exactly one of topic, token or
                // condition is required") and there is no safe substitute token — the
                // shared legacy column belongs to whichever branded app registered last.
                const resolvedUsers = (await resolveDeviceTokensForBrand(brandVariation, usersWithGroup))
                    .filter((user) => !!user.deviceMobileFirebaseToken);

                if (!resolvedUsers.length) {
                    return Promise.resolve();
                }

                // Push only. A tagged member gets the push that says so instead of the generic one, never both.
                const sendPushes = (recipients: typeof resolvedUsers, isMention: boolean) => (recipients.length ? internalRestRequest({
                    headers: req.headers,
                }, {
                    method: 'post',
                    url: `${globalConfig[process.env.NODE_ENV].basePushNotificationsServiceRoute}/notifications/send-multiple`,
                    headers: {
                        'x-localecode': locale,
                        'x-userid': userId,
                        'x-therr-origin-host': whiteLabelOrigin,
                    },
                    data: {
                        users: recipients,
                        type: PushNotifications.Types.newGroupMessage,
                        groupDetails: {
                            id: groupId,
                            name: groupTitle,
                        },
                        fromUserDetails: {
                            id: userId,
                            userName: senderName,
                        },
                        isMention,
                    },
                }) : Promise.resolve());

                return Promise.all([
                    sendPushes(resolvedUsers.filter((user) => !mentionPushIds.has(user.id)), false),
                    sendPushes(resolvedUsers.filter((user) => mentionPushIds.has(user.id)), true),
                ]);
            });
        })
        .then(() => res.status(200).send({
            successUserIds: {},
            failedUserIds: {},
        }))).catch((err) => handleHttpError({ err, res, message: 'SQL:USER_GROUPS_ROUTES:ERROR' }));
};

const countGroupMembers = (req, res) => Store.userGroups.countMulti({
    groupIds: req.body.groupIds,
}, {
    shouldIncludePending: false,
})
    .then((results) => {
        const countByGroupId = results.reduce((acc, cur) => ({
            ...acc,
            [cur.groupId]: Number(cur.count),
        }), {});

        return res.status(200).send(countByGroupId);
    })
    .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_GROUPS_ROUTES:ERROR' }));

export {
    getUserGroups,
    getGroupMembers,
    internalCreateUserGroups,
    internalEndNonMemberAccess,
    createUserGroup,
    updateUserGroup,
    deleteUserGroup,
    notifyGroupMembers,
    countGroupMembers,
};
