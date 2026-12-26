import { RequestHandler } from 'express';
import { ErrorCodes, GroupRequestStatuses } from 'therr-js-utilities/constants';
import { getBrandContext, isTestAccount, parseHeaders } from 'therr-js-utilities/http';
import { hasUserReacted } from '../api/reactions';
import Store from '../store';
import { IGetMentionSuggestionsArgs } from '../store/UsersStore';
import handleHttpError from '../utilities/handleHttpError';
import { isActivePactParticipant } from '../utilities/pactHelpers';
import translate from '../utilities/translator';

export const MAX_MENTION_SUGGESTIONS = 8;
const MAX_QUERY_LENGTH = 50;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Scope = Pick<IGetMentionSuggestionsArgs, 'knownIds' | 'includeStrangers' | 'firstUserId'>;

/** The active members of a pact, or undefined when the caller is not one of them. */
const getPactScope = async (pactId: string, userId: string): Promise<Scope | undefined> => {
    const [pact, members] = await Promise.all([
        Store.pacts.getById(pactId),
        Store.pactMembers.getByPactId(pactId),
    ]);
    if (!pact || !isActivePactParticipant(pact, members.find((member: any) => member.userId === userId), userId)) {
        return undefined;
    }

    // Each candidate goes through the same rule as the caller, so a pact from before member rows
    // existed still offers the partner.
    const candidateIds: string[] = [...new Set<string>([
        ...members.map((member: any) => member.userId),
        pact.creatorUserId,
        pact.partnerUserId,
    ].filter(Boolean))];

    return {
        knownIds: candidateIds.filter((id) => isActivePactParticipant(pact, members.find((member: any) => member.userId === id), id)),
    };
};

/** The approved members of a group, or undefined when the caller is not one of them. */
const getGroupScope = async (groupId: string, userId: string): Promise<Scope | undefined> => {
    const members = await Store.userGroups.get({ groupId, status: GroupRequestStatuses.APPROVED }, { returning: 'simple' });
    const memberIds: string[] = members.map((member: any) => member.userId);

    return memberIds.includes(userId) ? { knownIds: memberIds } : undefined;
};

/**
 * Whether the caller can open the post: its thread is public, or they activated it or the post it
 * answers (see `getThoughtDetails`). Unknown counts as no.
 */
const canReadThought = (thought: { isPublic: boolean; parentId: string | null }, thoughtId: string, headers: any): Promise<boolean> => {
    if (thought.isPublic) {
        return Promise.resolve(true);
    }

    return hasUserReacted(thoughtId, headers)
        .then((hasActivated) => hasActivated || (!!thought.parentId && hasUserReacted(thought.parentId, headers)))
        .catch(() => false);
};

/**
 * Connections, then public profiles, with the author of the post being answered first. Putting
 * someone first says that they wrote it, so that is only done for a post the caller can read.
 */
const getReplyScope = async (thoughtId: string, userId: string, brandVariation: string, headers: any): Promise<Scope> => {
    const [knownIds, thought] = await Promise.all([
        Store.userConnections.getLiveConnectionUserIds(userId),
        Store.thoughts.getAuthorAndVisibility(brandVariation, thoughtId),
    ]);
    const canRead = !!thought && await canReadThought(thought, thoughtId, headers);

    return { knownIds, includeStrangers: true, firstUserId: canRead ? thought.fromUserId : undefined };
};

/**
 * GET /users/mention-suggestions?query=&context=&contextId=
 *
 * The people to offer after someone types `@`. `context` says where the text is being written, and
 * `contextId` is the post being answered, the group, the pact, or the other person's user id.
 */
const getMentionSuggestions: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { brandVariation } = getBrandContext(req.headers);
    const { context, contextId } = req.query;
    const query = typeof req.query.query === 'string' ? req.query.query.trim().slice(0, MAX_QUERY_LENGTH) : '';

    const refuse = (messageKey: string, statusCode: number, errorCode: string) => handleHttpError({
        res, message: translate(locale, messageKey), statusCode, errorCode,
    });

    if (context !== 'post' && (typeof contextId !== 'string' || !UUID_PATTERN.test(contextId))) {
        return refuse('errorMessages.mentions.invalidContext', 400, ErrorCodes.BAD_REQUEST);
    }

    try {
        let scope: Scope | undefined;

        switch (context) {
            case 'post':
                scope = { knownIds: await Store.userConnections.getLiveConnectionUserIds(userId), includeStrangers: true };
                break;
            case 'reply':
                scope = await getReplyScope(contextId, userId, brandVariation, req.headers);
                break;
            case 'direct-message':
                // Two people can write to each other without being connected
                scope = { knownIds: await Store.userConnections.getLiveConnectionUserIds(userId), firstUserId: contextId };
                break;
            case 'group':
                scope = await getGroupScope(contextId, userId);
                if (!scope) {
                    return refuse('errorMessages.mentions.notGroupMember', 403, ErrorCodes.NOT_PERMITTED);
                }
                break;
            case 'pact':
                scope = await getPactScope(contextId, userId);
                if (!scope) {
                    return refuse('errorMessages.pacts.notParticipant', 403, ErrorCodes.NOT_PERMITTED);
                }
                break;
            default:
                return refuse('errorMessages.mentions.invalidContext', 400, ErrorCodes.BAD_REQUEST);
        }

        const suggestions = await Store.users.getMentionSuggestions(userId, {
            ...scope,
            query,
            brandVariation,
            hideTestAccounts: !isTestAccount(req.headers),
            limit: MAX_MENTION_SUGGESTIONS,
        });

        return res.status(200).send({ suggestions });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:USER_ROUTES:ERROR' });
    }
};

export default getMentionSuggestions;
