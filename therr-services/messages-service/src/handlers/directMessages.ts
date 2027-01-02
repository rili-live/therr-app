import { RequestHandler } from 'express';
import moment from 'moment';
// eslint-disable-next-line import/extensions, import/no-unresolved
import { getBrandContext, getSearchQueryArgs, parseHeaders } from 'therr-js-utilities/http';
import { ErrorCodes, IDirectMessageReaction, isDirectMessageReaction } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import handleHttpError from '../utilities/handleHttpError';
import translate from '../utilities/translator';
import Store from '../store';
import { maskUnsafeText } from '../utilities/contentSafety';
import { IDirectMessageReactionRow } from '../store/DirectMessageReactionsStore';
import { findUsers } from '../api/usersService';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const toReactions = (rows: IDirectMessageReactionRow[]): IDirectMessageReaction[] => rows
    .map((row) => ({ userId: row.userId, emoji: row.emoji }));

/**
 * Each message's reactions, keyed by message id. Never rejects: reactions decorate a thread, so
 * a failure here (including a deploy where the code is ahead of its migration) logs and serves
 * the messages without them rather than failing the whole thread read.
 */
const getReactionsByMessageId = (messageIds: string[], userId: string): Promise<Record<string, IDirectMessageReaction[]>> => Store
    .directMessageReactions.getByMessageIds(messageIds)
    .then((rows) => rows.reduce((acc: Record<string, IDirectMessageReaction[]>, row) => {
        acc[row.directMessageId] = acc[row.directMessageId] || [];
        acc[row.directMessageId].push({ userId: row.userId, emoji: row.emoji });
        return acc;
    }, {}))
    .catch((err) => {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Direct messages: reactions unavailable; serving the thread without them'],
            traceArgs: {
                'error.message': err?.message,
                'user.id': userId,
                source: 'messages-service',
            },
        });
        return {};
    });

// CREATE
// The sender is always the authenticated caller (`x-userid`, set from the verified JWT by the
// gateway and from the decoded socket token by websocket-service). A `fromUserId` in the body
// is ignored, so no client can store a message as sent by someone else (#3349).
const createDirectMessage = (req, res) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { brandVariation } = getBrandContext(req.headers);

    if (!userId) {
        return handleHttpError({ res, message: translate(locale, 'errorMessages.accessDenied'), statusCode: 401 });
    }

    const message = maskUnsafeText(req.body.message);

    return Store.directMessages.createDirectMessage(brandVariation, {
        message,
        toUserId: req.body.toUserId,
        fromUserId: userId,
        isUnread: req.body.isUnread,
        locale,
    })
        // `message` is the text as stored: websocket-service relays it instead of what was typed
        .then(([directMessage]) => res.status(201).send({ ...directMessage, message }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:DIRECT_MESSAGES_ROUTES:ERROR' }));
};

// READ
const searchDirectMessages: RequestHandler = (req: any, res: any) => {
    const userId = req.headers['x-userid'];
    const { brandVariation } = getBrandContext(req.headers);
    const {
        filterBy,
        query,
        itemsPerPage,
        pageNumber,
        shouldCheckReverse,
    } = req.query;
    const integerColumns = [];
    const searchArgs = getSearchQueryArgs(req.query, integerColumns);
    const searchPromise = Store.directMessages.searchDirectMessages(brandVariation, userId, searchArgs[0], searchArgs[1], shouldCheckReverse)
        .then((results) => getReactionsByMessageId((results || []).map((result) => result.id), userId)
            .then((reactionsByMessageId) => (results || []).map((result) => ({
                ...result,
                reactions: reactionsByMessageId[result.id] || [],
            }))));
    // const countPromise = Store.directMessages.countRecords({
    //     filterBy,
    //     query,
    // });
    const countPromise = Promise.resolve();

    return Promise.all([searchPromise, countPromise]).then(([results, countResult]) => {
        const response = {
            // `createdAt` stays server-formatted text because released apps display it as is. That text is in
            // the server's time zone (UTC), so current clients format `createdAtUnformatted` on the device (#3411).
            results: results // TODO: RFRONT-25 - localize dates
                .map((result) => ({
                    ...result,
                    createdAt: moment(result.createdAt).format('M/D/YY, h:mma'),
                    createdAtUnformatted: result.createdAt,
                })),
            pagination: {
                // totalItems: Number(countResult[0].count),
                totalItems: 100, // arbitraty number because count is slow and not needed
                itemsPerPage: Number(itemsPerPage),
                pageNumber: Number(pageNumber),
            },
        };

        res.status(200).send(response);
    })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:DIRECT_MESSAGES_ROUTES:ERROR' }));
};

const searchMyDirectMessages: RequestHandler = (req: any, res: any) => {
    const {
        authorization,
        locale,
        userId,
    } = parseHeaders(req.headers);
    const { brandVariation } = getBrandContext(req.headers);
    const {
        filterBy,
        query,
        itemsPerPage,
        pageNumber,
    } = req.query;
    const integerColumns = [];
    const searchArgs = getSearchQueryArgs(req.query, integerColumns);

    return Store.directMessages.searchLatestDMs(brandVariation, userId, searchArgs[0]).then((results) => {
        const userIds = results?.map((result) => (result.toUserId !== userId ? result.toUserId : result.fromUserId));
        // TODO: Fetch user details for display
        return findUsers(req.headers, userIds).then((usersResponse) => {
            const usersMap = usersResponse?.data?.reduce((acc, cur) => { acc[cur.id] = cur; return acc; }, {});
            const resultsWithUser = results.map((result) => {
                const otherUserId = (result.toUserId !== userId ? result.toUserId : result.fromUserId);

                return {
                    ...result,
                    userDetails: usersMap[otherUserId],
                };
            }).filter((result) => result.userDetails);

            const response = {
                results: resultsWithUser // TODO: RFRONT-25 - localize dates
                    .map((result) => ({ ...result, createdAtFormatted: moment(result.createdAt).format('M/D/YY, h:mma') })),
                pagination: {
                    // totalItems: Number(countResult[0].count),
                    totalItems: 100, // arbitraty number because count is slow and not needed
                    itemsPerPage: Number(itemsPerPage),
                    pageNumber: Number(pageNumber),
                },
            };

            res.status(200).send(response);
        });
    })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:DIRECT_MESSAGES_ROUTES:ERROR' }));
};

/**
 * GET /direct-messages/:directMessageId/reactions — one message's reactions as they stand, with
 * its two participants. Internal: websocket-service reads this to relay a reaction to the other
 * participant (#3352), so the relay never trusts reactions a client sent it. Same participant and
 * brand check as the write: anyone outside the thread gets a 404. Reads the primary, because the
 * relay runs straight after the write it reports.
 */
const getDirectMessageReactions: RequestHandler = (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { brandVariation } = getBrandContext(req.headers);
    const { directMessageId } = req.params;

    if (!userId) {
        return handleHttpError({ res, message: translate(locale, 'errorMessages.accessDenied'), statusCode: 401 });
    }
    if (!UUID_PATTERN.test(String(directMessageId || ''))) {
        return handleHttpError({
            res, message: translate(locale, 'errorMessages.directMessages.messageNotFound'), statusCode: 404, errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    return Store.directMessages.getParticipantMessage(brandVariation, directMessageId, userId)
        .then((message) => {
            if (!message) {
                return handleHttpError({
                    res, message: translate(locale, 'errorMessages.directMessages.messageNotFound'), statusCode: 404, errorCode: ErrorCodes.NOT_FOUND,
                });
            }

            return Store.directMessageReactions.getByMessageIdFromPrimary(directMessageId)
                .then((rows) => res.status(200).send({
                    directMessageId,
                    fromUserId: message.fromUserId,
                    toUserId: message.toUserId,
                    reactions: toReactions(rows),
                }));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:DIRECT_MESSAGES_ROUTES:ERROR' }));
};

// UPDATE
/**
 * Sets, replaces or clears the caller's one reaction on a direct message. `emoji: null` clears it.
 *
 * The message must be in the caller's brand and the caller must be one of its two participants;
 * anything else is a 404, so the endpoint cannot be used to probe other people's threads. Answers
 * with the message's reactions as they now stand, which the client adopts over its optimistic copy.
 */
const setDirectMessageReaction: RequestHandler = (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { brandVariation } = getBrandContext(req.headers);
    const { directMessageId } = req.params;
    const emoji = req.body?.emoji ?? null;

    if (!userId) {
        return handleHttpError({ res, message: translate(locale, 'errorMessages.accessDenied'), statusCode: 401 });
    }
    if (!UUID_PATTERN.test(String(directMessageId || ''))) {
        return handleHttpError({
            res, message: translate(locale, 'errorMessages.directMessages.messageNotFound'), statusCode: 404, errorCode: ErrorCodes.NOT_FOUND,
        });
    }
    if (emoji !== null && !isDirectMessageReaction(emoji)) {
        return handleHttpError({
            res, message: translate(locale, 'errorMessages.directMessages.invalidReaction'), statusCode: 400, errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    return Store.directMessages.getParticipantMessage(brandVariation, directMessageId, userId)
        .then((message) => {
            if (!message) {
                return handleHttpError({
                    res, message: translate(locale, 'errorMessages.directMessages.messageNotFound'), statusCode: 404, errorCode: ErrorCodes.NOT_FOUND,
                });
            }

            const write = emoji === null
                ? Store.directMessageReactions.clearReaction(directMessageId, userId)
                : Store.directMessageReactions.setReaction(directMessageId, userId, emoji);

            return write
                .then(() => Store.directMessageReactions.getByMessageIdFromPrimary(directMessageId))
                .then((rows) => res.status(200).send({
                    directMessageId,
                    reactions: toReactions(rows),
                }));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:DIRECT_MESSAGES_ROUTES:ERROR' }));
};

export {
    createDirectMessage,
    getDirectMessageReactions,
    searchDirectMessages,
    searchMyDirectMessages,
    setDirectMessageReaction,
};
