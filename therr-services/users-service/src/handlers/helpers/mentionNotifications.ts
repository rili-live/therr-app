import { Notifications } from 'therr-js-utilities/constants';
import { InternalConfigHeaders } from 'therr-js-utilities/internal-rest-request';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { getMentionedUserNames } from 'therr-js-utilities/mentions';
import { findReactionsByUser } from '../../api/reactions';
import Store from '../../store';
import { THOUGHT_MESSAGE_MAX_LENGTH, IThreadPost } from '../../store/ThoughtsStore';
import { ITaggedUser } from '../../store/UsersStore';
import notifyUserOfUpdate from '../../utilities/notifyUserOfUpdate';
import translate from '../../utilities/translator';
import { headersForOtherUser } from './awardHabitAchievements';

/**
 * The most people one post can notify. The rest are still tagged, and recorded as tagged. Counted
 * before checking who can open the post, so it also limits those lookups.
 */
export const MAX_MENTION_NOTIFICATIONS = 10;

/**
 * The people a message tags, in the order it names them, without its author. Reads the message as it
 * will be stored: a name past the cut is not a tag, and neither is one the cut shortened to someone
 * else's name. Never rejects, because a failed lookup must not fail the post.
 */
export const getTaggedUsers = async (authorId: string, message: unknown, brandVariation: string): Promise<ITaggedUser[]> => {
    if (typeof message !== 'string') {
        return [];
    }

    const typedNames = getMentionedUserNames(message);
    const userNames = getMentionedUserNames(message.substring(0, THOUGHT_MESSAGE_MAX_LENGTH))
        .filter((userName) => typedNames.includes(userName));
    if (!userNames.length) {
        return [];
    }

    try {
        const users = await Store.users.getTaggedUsers(authorId, userNames, brandVariation);

        return users.sort((a, b) => userNames.indexOf(a.userName) - userNames.indexOf(b.userName));
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Failed to look up the people tagged in a post. It is saved, and nobody is notified'],
            traceArgs: {
                'error.message': err?.message,
                'user.id': authorId,
            },
        });
        return [];
    }
};

/**
 * The members a chat message tags, in the order it names them, at most `MAX_MENTION_NOTIFICATIONS`.
 * Only members are matched, so tagging anyone else tells nobody about the chat.
 */
export const getTaggedMembers = <T extends { id: string; userName?: string | null; settingsPushMentions?: boolean | null }>(
    message: unknown,
    members: T[],
): T[] => {
    if (typeof message !== 'string') {
        return [];
    }

    const membersByName = new Map(members.map((member) => [member.userName?.toLowerCase(), member]));

    return getMentionedUserNames(message)
        .map((userName) => membersByName.get(userName))
        .filter((member): member is T => !!member)
        .slice(0, MAX_MENTION_NOTIFICATIONS);
};

interface INotifyTaggedGroupMembersArgs {
    groupId: string;
    groupName?: string;
    members: { id: string }[];
    fromUserName?: string | null;
    headers: InternalConfigHeaders;
}

/** Saves the in-app notification of a tag in a group chat. The push is sent with the group's other pushes. Never rejects. */
export const notifyTaggedGroupMembers = async ({
    groupId, groupName, members, fromUserName, headers,
}: INotifyTaggedGroupMembersArgs): Promise<void> => {
    await Promise.all(members.map(({ id }) => notifyUserOfUpdate(headers, {
        userId: id,
        type: Notifications.Types.GROUP_MENTION,
        associationId: groupId,
        isUnread: true,
        messageLocaleKey: Notifications.MessageKeys.GROUP_MENTION,
        messageParams: { groupId, groupName, fromUserName },
    }, { toUserId: id }, {
        shouldCreateDBNotification: true,
        shouldSendPushNotification: false,
        shouldSendEmail: false,
    }).catch((err) => logSpan({
        level: 'error',
        messageOrigin: 'API_SERVER',
        messages: ['Error while creating notification for a member tagged in a group chat'],
        traceArgs: { 'error.message': err?.message, 'group.id': groupId },
    }))));
};

/**
 * The post in the thread that a tap should open, or undefined when the person can open none of them.
 * Nearest first, by the rule `getThoughtDetails` applies: public, written by them, or activated for
 * them, on the post itself or on the one it answers.
 */
const getOpenablePost = async (thread: IThreadPost[], recipientId: string, headers: InternalConfigHeaders): Promise<IThreadPost | undefined> => {
    // `getThoughtDetails` hides a mature post from everyone
    const isOpenAnyway = (post: IThreadPost) => !post.isMatureContent && (post.isPublic || post.fromUserId === recipientId);
    if (!thread.length || isOpenAnyway(thread[0])) {
        return thread[0];
    }

    // Resolves to {} when the lookup fails, which leaves only the posts that need no activation
    const reactions = await findReactionsByUser(thread.map((post) => post.id), headersForOtherUser(headers, recipientId));
    const isActivated = (post?: IThreadPost) => !!post && !!reactions[post.id]?.userHasActivated;

    return thread.find((post, index) => isOpenAnyway(post)
        || (!post.isMatureContent && (isActivated(post) || isActivated(thread[index + 1]))));
};

interface INotifyTaggedUsersArgs {
    thought: IThreadPost & { parentId?: string | null };
    taggedUsers: ITaggedUser[];
    fromUserName?: string | null;
    /** The author of a reposted post. They already hear about the repost. */
    repostedUserId?: string;
    brandVariation: string;
    headers: InternalConfigHeaders;
}

/**
 * Tells the people tagged in a new post, reply or repost. Someone who can't open it is not told, and
 * neither is someone the same post already notifies: one post sends a person one notification.
 */
export const notifyTaggedUsers = async ({
    thought, taggedUsers, fromUserName, repostedUserId, brandVariation, headers,
}: INotifyTaggedUsersArgs): Promise<void> => {
    const candidates = taggedUsers.filter((user) => !user.isBlocked && user.id !== repostedUserId);
    if (!candidates.length || (!thought.parentId && !thought.isPublic)) {
        return;
    }

    // A reply is stored as private and follows its thread, so the thread decides, and opens
    const thread: IThreadPost[] = thought.parentId
        ? await Store.thoughts.getThread(brandVariation, thought.parentId)
        : [thought];
    const repliedToUserId = thought.parentId ? thread[0]?.fromUserId : undefined;

    await Promise.all(candidates
        .filter((user) => user.id !== repliedToUserId)
        .slice(0, MAX_MENTION_NOTIFICATIONS)
        .map(async (user) => {
            try {
                const post = await getOpenablePost(thread, user.id, headers);
                if (!post) {
                    return;
                }

                // The push is written in the language of whoever reads it, not of whoever wrote the post
                const locale = user.settingsLocale || headers['x-localecode'] || 'en-us';
                const senderName = fromUserName || translate(locale, 'notifications.unknownSender');

                await notifyUserOfUpdate({ ...headers, 'x-localecode': locale }, {
                    userId: user.id,
                    type: Notifications.Types.THOUGHT_MENTION,
                    associationId: post.id,
                    isUnread: true,
                    messageLocaleKey: Notifications.MessageKeys.THOUGHT_MENTION,
                    messageParams: {
                        thoughtId: post.id,
                        userName: fromUserName,
                        fromUserName,
                        contentUserId: post.fromUserId,
                        postType: 'thoughts',
                    },
                }, {
                    toUserId: user.id,
                    fromUser: {
                        id: thought.fromUserId,
                        userName: senderName,
                        name: senderName,
                    },
                }, {
                    shouldCreateDBNotification: true,
                    shouldSendPushNotification: user.settingsPushMentions !== false,
                    shouldSendEmail: false,
                });
            } catch (err: any) {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Error while creating notification for a tagged person'],
                    traceArgs: {
                        'error.message': err?.message,
                        'thought.id': thought.id,
                    },
                });
            }
        }));
};
