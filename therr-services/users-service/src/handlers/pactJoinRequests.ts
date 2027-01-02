import { RequestHandler } from 'express';
import { validate as isUuid } from 'uuid';
import {
    ErrorCodes,
    Notifications,
    PushNotifications,
} from 'therr-js-utilities/constants';
import { isTestAccount, parseHeaders } from 'therr-js-utilities/http';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../store';
import handleHttpError from '../utilities/handleHttpError';
import translate from '../utilities/translator';
import sendEmailAndOrPushNotification from '../utilities/sendEmailAndOrPushNotification';
import {
    getHabitMatchKey,
    isPactJoinable,
    isPactRunning,
    MAX_OPEN_PACT_MEMBERS,
    MAX_PENDING_JOIN_REQUESTS_PER_USER,
} from '../utilities/openPacts';
import { checkHabitCapacityForGoal, IHabitCapacityDenial } from './helpers/habitCapacity';
import { IPactJoinRequestRow } from '../store/PactJoinRequestsStore';
import { activatePactMembership } from './helpers/pactMembership';
import { announceOpenedPact } from './helpers/openPactAnnouncement';
import { awardLeaderboardPoints } from './helpers/leaderboards';
import { LeaderboardXpValues } from '../utilities/leaderboardHelpers';
import { resolveUserDisplayName } from '../utilities/notificationNames';

/**
 * Open pacts: a creator may let people outside their contacts ask to join a pact, and answers each
 * request. Entirely opt-in — a pact is closed unless its creator opens it, and nothing here changes
 * how invitations work. See utilities/openPacts.ts for the rules and migrations 20261005000001-3
 * for the schema.
 */

const notFound = (res: any, locale: string) => handleHttpError({
    res,
    message: translate(locale, 'errorMessages.pacts.notFound'),
    statusCode: 404,
    errorCode: ErrorCodes.NOT_FOUND,
});

// READ — open pacts the caller could ask to join. With `habitGoalId`, only those on the same habit
// as that goal (the "your invite went unanswered" path); without it, any open pact.
//
// With `includeFull=true`, pacts with no seat left are listed too, flagged `isFull` and ordered after
// every pact that has room. Opt-in so a build that predates `isFull` keeps its old, all-joinable list.
const getOpenPacts: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { habitGoalId } = req.query || {};
    const includeFull = String(req.query?.includeFull) === 'true';

    try {
        let matchKey;
        if (habitGoalId) {
            // A value that is not a uuid cannot name a goal. Checked here because Postgres would
            // otherwise reject the comparison with a cast error, which surfaces as a 500.
            const goal = isUuid(String(habitGoalId))
                ? await Store.habitGoals.getByIdForUser(String(habitGoalId), userId)
                : undefined;
            if (!goal) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.habits.habitGoalNotFound'),
                    statusCode: 404,
                    errorCode: ErrorCodes.NOT_FOUND,
                });
            }
            matchKey = getHabitMatchKey(goal);
        }

        const pacts = await Store.pacts.getOpenPacts(userId, matchKey, undefined, isTestAccount(req.headers), { includeFull });
        // `maxMembers` lets a client show "n of N spots" without hard-coding the server's ceiling.
        return res.status(200).send({ pacts, maxMembers: MAX_OPEN_PACT_MEMBERS });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

// UPDATE — the creator opens or closes their pact to join requests. Closing stops new requests;
// requests already waiting can still be answered.
const setPactOpen: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;
    const { isOpen } = req.body || {};

    if (typeof isOpen !== 'boolean') {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.invalidOpenFlag'),
            statusCode: 400,
            errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    try {
        const pact = await Store.pacts.getById(id);
        if (!pact) {
            return notFound(res, locale);
        }
        if (pact.creatorUserId !== userId) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.openCreatorOnly'),
                statusCode: 403,
                errorCode: ErrorCodes.NOT_PERMITTED,
            });
        }
        if (isOpen && !isPactRunning(pact)) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.openNotAllowed'),
                statusCode: 400,
                errorCode: ErrorCodes.BAD_REQUEST,
            });
        }

        const updated = await Store.pacts.setOpen(id, isOpen);
        if (isOpen) {
            // First opening only — the helper's claim makes a re-open a no-op. Never throws.
            announceOpenedPact(req.headers, { ...pact, ...(updated || {}), isOpen: true });
        }
        return res.status(200).send(updated);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

// CREATE — ask to join an open pact. Idempotent: asking twice returns the request already waiting
// and does not notify the creator again.
const requestToJoinPact: RequestHandler = async (req: any, res: any) => {
    const {
        locale,
        userId,
        userName,
        authorization,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const { id } = req.params;

    try {
        const pact = await Store.pacts.getById(id);
        if (!pact) {
            return notFound(res, locale);
        }
        if (!isPactJoinable(pact)) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.notOpen'),
                statusCode: 400,
                errorCode: ErrorCodes.BAD_REQUEST,
            });
        }

        const member = pact.creatorUserId === userId
            ? { status: 'active' }
            : await Store.pactMembers.getByPactAndUser(id, userId);
        if (member && (member.status === 'active' || member.status === 'pending')) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.alreadyInPact'),
                statusCode: 400,
                errorCode: ErrorCodes.BAD_REQUEST,
            });
        }

        const existing = await Store.pactJoinRequests.getPendingByPactAndRequester(id, userId);
        if (existing) {
            return res.status(200).send(existing);
        }

        const seats = await Store.pacts.countSeats(id);
        if (seats >= MAX_OPEN_PACT_MEMBERS) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.notAcceptingMembers'),
                statusCode: 400,
                errorCode: ErrorCodes.BAD_REQUEST,
            });
        }

        const pendingCount = await Store.pactJoinRequests.countPendingByRequester(userId);
        if (pendingCount >= MAX_PENDING_JOIN_REQUESTS_PER_USER) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.tooManyJoinRequests', { limit: MAX_PENDING_JOIN_REQUESTS_PER_USER }),
                statusCode: 400,
                errorCode: ErrorCodes.BAD_REQUEST,
            });
        }

        // Joining starts tracking a habit, so the requester needs a free slot — checked now, at the
        // ask, so the paywall meets them here instead of the creator meeting a dead approve button.
        // It is checked again at approval, because the slot can be spent in between.
        const capacityDenial = await checkHabitCapacityForGoal({
            userId, habitGoalId: pact.habitGoalId, brandVariation, locale,
        });
        if (capacityDenial) {
            return res.status(402).send(capacityDenial);
        }

        const created = await Store.pactJoinRequests.createPending(id, userId);
        if (!created) {
            // A concurrent tap inserted first; theirs is the request.
            const raced = await Store.pactJoinRequests.getPendingByPactAndRequester(id, userId);
            return res.status(200).send(raced);
        }

        const habitGoal = await Store.habitGoals.getById(pact.habitGoalId).catch(() => undefined);
        const habitName = habitGoal?.name || '';
        // The header `userName` is empty for an account with no handle. Left empty when there is no
        // first name either: both channels then say "Someone" in the creator's own language.
        const requesterName = userName || await resolveUserDisplayName(userId, '');

        // In-app row first: it is what routes the creator to the pact, push or no push. Deferred
        // into the promise because `createNotification` can throw synchronously on a bad brand.
        Promise.resolve().then(() => Store.notifications.createNotification(brandVariation, {
            userId: pact.creatorUserId,
            type: Notifications.Types.PACT_JOIN_REQUEST,
            associationId: id,
            isUnread: true,
            messageLocaleKey: Notifications.MessageKeys.PACT_JOIN_REQUEST,
            messageParams: {
                pactId: id,
                userId,
                fromUserName: requesterName,
                habitName,
            },
        })).catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Error creating pact join request notification'],
                traceArgs: { 'error.message': err?.message, pactId: id },
            });
        });

        sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
            authorization,
            fromUser: { id: userId, userName: requesterName },
            locale,
            toUserId: pact.creatorUserId,
            type: PushNotifications.Types.pactJoinRequested,
            whiteLabelOrigin,
            brandVariation,
            pactId: id,
            habitName,
        }, {
            shouldSendPushNotification: true,
            shouldSendEmail: false,
        }).catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Error sending pact join request notification'],
                traceArgs: { 'error.message': err?.message, pactId: id },
            });
        });

        return res.status(201).send(created);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

// DELETE — the requester withdraws their own pending request.
const cancelJoinRequest: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;

    try {
        const existing = await Store.pactJoinRequests.getPendingByPactAndRequester(id, userId);
        if (!existing) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.joinRequestNotFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            });
        }

        const cancelled = await Store.pactJoinRequests.resolvePending(existing.id, 'cancelled');
        return res.status(200).send(cancelled || existing);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

/** Loads the pact and the request, and checks the caller is the pact's creator. */
const resolveCreatorRequest = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id, requestId } = req.params;

    const pact = await Store.pacts.getById(id);
    if (!pact) {
        notFound(res, locale);
        return null;
    }
    if (pact.creatorUserId !== userId) {
        handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.joinRequestCreatorOnly'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
        return null;
    }

    if (!requestId) {
        return { pact, request: undefined };
    }

    const request = await Store.pactJoinRequests.getById(requestId);
    if (!request || request.pactId !== id || request.status !== 'pending') {
        handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.joinRequestNotFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
        return null;
    }

    return { pact, request };
};

// READ — the creator's queue of pending requests on one pact.
const getPactJoinRequests: RequestHandler = async (req: any, res: any) => {
    try {
        const resolved = await resolveCreatorRequest(req, res);
        if (!resolved) {
            return undefined;
        }

        const requests = await Store.pactJoinRequests.getPendingByPact(resolved.pact.id);
        return res.status(200).send({ requests });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

/**
 * The creator approved, but the requester has no free habit slot any more: they had one when they
 * asked (requestToJoinPact checks), and spent it before the creator answered. Refusing would leave
 * the creator a request they can only decline and the requester never knowing they were let in, so
 * the approval is held instead:
 *
 *   - the request moves to `awaiting_capacity`, out of the creator's queue;
 *   - the requester gets an ordinary pending invite (a `pact_members` row), which keeps their seat
 *     and puts the pact in their invites, where Accept already exists on every build;
 *   - they are told, once — the claim on the request is what makes it once, however many times the
 *     creator taps Approve.
 *
 * Accepting goes through acceptPact, which charges a full slot for this invite (not an invite's
 * guest seat — see there), so the paywall meets an at-limit requester at Accept, and the same tap
 * lets them in once they upgrade or archive a habit. The digest withdraws a hold nobody accepted
 * after AWAITING_CAPACITY_HOLD_DAYS (helpers/openPactHandoff.ts).
 *
 * Not used when the creator has already invited the requester directly: that invite keeps its guest
 * seat and never expires, so approveJoinRequest closes the request behind it instead
 * (closeRequestBehindInvite, #3555).
 */
const holdApprovalForCapacity = async (req: any, res: any, {
    pact,
    request,
    existingMember,
    capacityDenial,
}: {
    pact: any;
    request: IPactJoinRequestRow;
    existingMember: any;
    capacityDenial: IHabitCapacityDenial;
}) => {
    const {
        locale,
        userId,
        userName,
        authorization,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const requesterUserId = request.requesterUserId;

    const claimed = await Store.pactJoinRequests.resolvePending(request.id, 'awaiting_capacity');
    if (!claimed) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.joinRequestNotFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    try {
        if (!existingMember) {
            await Store.pactMembers.create({
                pactId: pact.id,
                userId: requesterUserId,
                role: 'partner',
                status: 'pending',
            });
        } else if (existingMember.status !== 'pending') {
            // A past member (left, removed, declined) asking back in: invite them again.
            await Store.pactMembers.updateByPactAndUser(pact.id, requesterUserId, { status: 'pending' });
            // The reminder must not name a former host, who may have sent their first invite (#3928).
            await Store.pactMembers.setInviteSentBy(pact.id, [requesterUserId], userId);
        }
    } catch (err: any) {
        await Store.pactJoinRequests.revertApproval(request.id, 'awaiting_capacity').catch(() => undefined);
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }

    const habitGoal = await Store.habitGoals.getById(pact.habitGoalId).catch(() => undefined);
    const habitName = habitGoal?.name || '';
    const approverName = userName || await resolveUserDisplayName(userId);

    // The in-app invitation is what routes the requester to Accept, push or no push. Deferred into
    // the promise because `createNotification` can throw synchronously on a bad brand.
    Promise.resolve().then(() => Store.notifications.createNotification(brandVariation, {
        userId: requesterUserId,
        type: Notifications.Types.PACT_INVITATION,
        associationId: pact.id,
        isUnread: true,
        messageLocaleKey: Notifications.MessageKeys.PACT_INVITATION,
        messageParams: {
            pactId: pact.id,
            userId,
            fromUserName: approverName,
            habitName,
        },
    })).catch((err) => {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Error creating held pact join approval notification'],
            traceArgs: { 'error.message': err?.message, pactId: pact.id },
        });
    });

    // Which wall they hit decides what will get them in: archiving frees an active slot, but does
    // nothing for the starts-per-window cap, so that copy must not suggest it.
    const reason = capacityDenial.error === 'habit-start-limit-reached' ? 'awaitingCapacityStartLimit' : 'awaitingCapacity';
    sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
        authorization,
        fromUser: { id: userId, userName: approverName },
        locale,
        toUserId: requesterUserId,
        type: PushNotifications.Types.pactJoinApproved,
        whiteLabelOrigin,
        brandVariation,
        pactId: pact.id,
        habitName,
        pactJoinApprovedReason: reason,
    }, {
        shouldSendPushNotification: true,
        shouldSendEmail: false,
    }).catch((err) => {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Error sending held pact join approval notification'],
            traceArgs: { 'error.message': err?.message, pactId: pact.id },
        });
    });

    logSpan({
        level: 'info',
        messageOrigin: 'API_SERVER',
        messages: ['Open pact approval held for requester capacity'],
        traceArgs: {
            pactId: pact.id,
            requestId: request.id,
            'capacity.reason': capacityDenial.error,
        },
    });

    // 200, not an error: the creator's part is done. `awaitingCapacity` lets a client say so; a
    // build that predates it treats this as an ordinary approval and refetches the pact, where the
    // requester now shows as invited.
    return res.status(200).send({
        ...pact,
        awaitingCapacity: true,
        joinRequestStatus: claimed.status,
    });
};

/**
 * The creator approved a requester who has no free habit slot but already holds a pending invite to
 * this pact, sent directly. The invite is the better of the two: Accept on it spends the invite's
 * guest seat, and the digest never withdraws it. A held approval would turn it into a full-slot
 * invite that expires (acceptPact reads the `awaiting_capacity` row, the digest withdraws it).
 *
 * So the request is closed as `approved`, nothing becomes `awaiting_capacity`, and the invite and
 * its notification are left exactly as they were. No new push: the requester already has the
 * invitation, and the held-approval copy ("free a slot") would be wrong for it.
 */
const closeRequestBehindInvite = async (res: any, {
    pact,
    request,
    locale,
}: {
    pact: any;
    request: IPactJoinRequestRow;
    locale: string;
}) => {
    const claimed = await Store.pactJoinRequests.resolvePending(request.id, 'approved');
    if (!claimed) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.joinRequestNotFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    logSpan({
        level: 'info',
        messageOrigin: 'API_SERVER',
        messages: ['Open pact approval closed behind an existing invite'],
        traceArgs: { pactId: pact.id, requestId: request.id },
    });

    // `awaitingCapacity` still applies from the creator's side: the requester is invited, not in.
    return res.status(200).send({
        ...pact,
        awaitingCapacity: true,
        joinRequestStatus: claimed.status,
    });
};

// UPDATE — the creator lets the requester in. From here they are an ordinary active member.
const approveJoinRequest: RequestHandler = async (req: any, res: any) => {
    const {
        locale,
        userId,
        userName,
        authorization,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);

    try {
        const resolved = await resolveCreatorRequest(req, res);
        if (!resolved || !resolved.request) {
            return undefined;
        }
        const { pact, request } = resolved;
        const requesterUserId = request.requesterUserId;

        if (!isPactRunning(pact)) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.notAcceptingMembers'),
                statusCode: 400,
                errorCode: ErrorCodes.BAD_REQUEST,
            });
        }

        const existingMember = await Store.pactMembers.getByPactAndUser(pact.id, requesterUserId);
        const alreadyIn = existingMember && (existingMember.status === 'active' || existingMember.status === 'pending');
        if (!alreadyIn && await Store.pacts.countSeats(pact.id) >= MAX_OPEN_PACT_MEMBERS) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.notAcceptingMembers'),
                statusCode: 400,
                errorCode: ErrorCodes.BAD_REQUEST,
            });
        }

        // Checked against the requester, not the caller: it is their slot the join spends. They had
        // one when they asked; if they have spent it since, the approval is held rather than refused.
        if (!existingMember || existingMember.status !== 'active') {
            const capacityDenial = await checkHabitCapacityForGoal({
                userId: requesterUserId, habitGoalId: pact.habitGoalId, brandVariation, locale,
            });
            if (capacityDenial && existingMember?.status === 'pending') {
                // The creator already invited them directly. That invite carries a guest seat over
                // the cap (acceptPact) and never expires with a hold, so holding this request would
                // only take both away (#3555). Close the request and let the invite stand.
                return closeRequestBehindInvite(res, { pact, request, locale })
                    .catch((err: any) => handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' }));
            }
            if (capacityDenial) {
                // Its own catch: a returned promise's rejection would skip this handler's.
                return holdApprovalForCapacity(req, res, {
                    pact,
                    request,
                    existingMember,
                    capacityDenial,
                }).catch((err: any) => handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' }));
            }
        }

        // Claim the request before joining, so a double tap or a racing cancel resolves once.
        const claimed = await Store.pactJoinRequests.resolvePending(request.id, 'approved');
        if (!claimed) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.joinRequestNotFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            });
        }

        let updatedPact;
        try {
            if (!existingMember) {
                await Store.pactMembers.create({
                    pactId: pact.id,
                    userId: requesterUserId,
                    role: 'partner',
                    status: 'pending',
                });
            }
            updatedPact = await activatePactMembership(pact, requesterUserId);
        } catch (err) {
            await Store.pactJoinRequests.revertApproval(request.id).catch(() => undefined);
            throw err;
        }

        // Joining through an open pact pays both sides: the newcomer for taking the step, and the
        // creator for letting a stranger in. Once each, because the request was claimed exactly once
        // above. Neither throws.
        awardLeaderboardPoints(
            { ...req.headers, 'x-userid': requesterUserId },
            LeaderboardXpValues.openPactJoined,
            `open-pact-joined:${request.id}`,
        );
        awardLeaderboardPoints(req.headers, LeaderboardXpValues.openPactMemberWelcomed, `open-pact-welcomed:${request.id}`);

        const habitGoal = await Store.habitGoals.getById(pact.habitGoalId).catch(() => undefined);
        sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
            authorization,
            fromUser: { id: userId, userName },
            locale,
            toUserId: requesterUserId,
            type: PushNotifications.Types.pactJoinApproved,
            whiteLabelOrigin,
            brandVariation,
            pactId: pact.id,
            habitName: habitGoal?.name || '',
        }, {
            shouldSendPushNotification: true,
            shouldSendEmail: false,
        }).catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Error sending pact join approved notification'],
                traceArgs: { 'error.message': err?.message, pactId: pact.id },
            });
        });

        return res.status(200).send(updatedPact);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

// UPDATE — the creator says no. Deliberately silent to the requester: their request simply stops
// being pending, and the open-pact list offers them the button again for other pacts.
const declineJoinRequest: RequestHandler = async (req: any, res: any) => {
    const { locale } = parseHeaders(req.headers);

    try {
        const resolved = await resolveCreatorRequest(req, res);
        if (!resolved || !resolved.request) {
            return undefined;
        }

        const declined = await Store.pactJoinRequests.resolvePending(resolved.request.id, 'declined');
        if (!declined) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.joinRequestNotFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            });
        }
        return res.status(200).send(declined);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

export {
    getOpenPacts,
    setPactOpen,
    requestToJoinPact,
    cancelJoinRequest,
    getPactJoinRequests,
    approveJoinRequest,
    declineJoinRequest,
};
