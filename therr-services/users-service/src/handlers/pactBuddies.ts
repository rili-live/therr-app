import { RequestHandler } from 'express';
import { validate as isUuid } from 'uuid';
import {
    ErrorCodes,
    MetricNames,
    PushNotifications,
} from 'therr-js-utilities/constants';
import { isTestAccount, parseHeaders } from 'therr-js-utilities/http';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../store';
import handleHttpError from '../utilities/handleHttpError';
import translate from '../utilities/translator';
import sendEmailAndOrPushNotification from '../utilities/sendEmailAndOrPushNotification';
import recordFunnelMetric from '../utilities/recordFunnelMetric';
import { resolveUserDisplayName } from '../utilities/notificationNames';
import { validatePactParams } from '../utilities/pactHelpers';
import { getHabitMatchKey } from '../utilities/openPacts';
import {
    getBuddyMatchKey,
    getDeadBuddySlotReason,
    isBlockedEitherWay,
    MAX_SEARCHING_BUDDY_REQUESTS_PER_USER,
    PACT_BUDDY_MATCH_ATTEMPTS,
} from '../utilities/pactBuddies';
import { checkHabitCapacityForGoal } from './helpers/habitCapacity';
import { activatePactMembership, ensureActiveHabitTracking } from './helpers/pactMembership';

/**
 * Pact buddies: "I have nobody to invite — pair me with someone on this habit." The first person on
 * a habit waits in their own pending pact; the next person on the same habit is seated in it, and
 * both are told. See utilities/pactBuddies.ts for the rules and why there is one slot per habit.
 */

const IN_FLIGHT_WAIT_MS = 250;

const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

const badRequest = (res: any, locale: string, key: string, params?: Record<string, any>) => handleHttpError({
    res,
    message: translate(locale, key, params),
    statusCode: 400,
    errorCode: ErrorCodes.BAD_REQUEST,
});

/**
 * 409s carry a `reason`, because the two are answered differently:
 *   - `busy`: the slot could not be settled in a few tries (a race). Asking again is safe and
 *     will usually succeed.
 *   - `unavailable`: the person waiting on this habit is someone the caller cannot be paired with
 *     (a block either way, or the caller already in a pact on that person's goal). Asking again
 *     gets the same answer for as long as they hold the slot, so a client should not offer a retry.
 * Both stay 409 so installed builds, which only read the status, keep working.
 */
const busy = (res: any, locale: string) => handleHttpError({
    res,
    message: translate(locale, 'errorMessages.pacts.buddyBusy'),
    statusCode: 409,
    errorCode: ErrorCodes.BAD_REQUEST,
    resBody: { reason: 'busy' },
});

const unavailable = (res: any, locale: string) => handleHttpError({
    res,
    message: translate(locale, 'errorMessages.pacts.buddyUnavailable'),
    statusCode: 409,
    errorCode: ErrorCodes.BAD_REQUEST,
    resBody: { reason: 'unavailable' },
});

const USER_COLUMNS = ['id', 'userName', 'blockedUsers', 'settingsIsAccountSoftDeleted'];

/** How many open pacts on the same habit the asker could join instead. Cheap, and never fails the request. */
const countOpenPactsOnHabit = (userId: string, goal: any, isTest: boolean): Promise<number> => Store.pacts
    .getOpenPacts(userId, getHabitMatchKey(goal), undefined, isTest)
    .then((pacts) => pacts.length)
    .catch(() => 0);

// CREATE — find me a buddy on this habit.
//
//   200 { status: 'matched', pact, buddyRequest, buddy }  — seated in a waiting buddy's pact
//   201 { status: 'searching', pact, buddyRequest, openPactCount } — nobody waiting; this is your pact, and the slot is yours
//   200 { status: 'searching', … } — asked again while already waiting on this habit (idempotent)
//   402 — free-tier habit cap (same body as creating a pact)
//   409 { reason: 'busy' } — the slot could not be settled in a few tries; asking again is safe
//   409 { reason: 'unavailable' } — the person waiting cannot be paired with the caller; do not retry
const findPactBuddy: RequestHandler = async (req: any, res: any) => {
    const {
        locale,
        userId,
        authorization,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);
    const { habitGoalId, durationDays, pactType } = req.body || {};

    if (!habitGoalId || !isUuid(String(habitGoalId))) {
        return badRequest(res, locale, 'errorMessages.pacts.habitGoalRequired');
    }

    const validation = validatePactParams({ durationDays });
    if (!validation.valid) {
        return badRequest(res, locale, validation.errorKey || 'errorMessages.pacts.invalidParams', validation.errorParams);
    }

    try {
        const goal = await Store.habitGoals.getByIdForUser(habitGoalId, userId);
        if (!goal) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.habits.habitGoalNotFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            });
        }

        const isTest = isTestAccount(req.headers);
        const matchKey = getBuddyMatchKey(goal, isTest);
        if (!matchKey) {
            return badRequest(res, locale, 'errorMessages.pacts.buddyHabitUnmatchable');
        }

        // Asking again while already waiting on this habit answers with the wait, before any check
        // the waiting pact itself would trip.
        const currentSlot = await Store.pactBuddyRequests.getSearchingByMatchKey(matchKey);
        if (currentSlot && currentSlot.userId === userId && currentSlot.pactId) {
            const pact = await Store.pacts.getById(currentSlot.pactId);
            return res.status(200).send({
                status: 'searching',
                pact,
                buddyRequest: currentSlot,
                openPactCount: await countOpenPactsOnHabit(userId, goal, isTest),
            });
        }

        if ((await Store.pacts.getUnfinishedByUserAndHabitGoal(userId, habitGoalId)).length) {
            return badRequest(res, locale, 'errorMessages.pacts.buddyAlreadyInPact');
        }

        if (await Store.pactBuddyRequests.countSearchingByUser(userId) >= MAX_SEARCHING_BUDDY_REQUESTS_PER_USER) {
            return badRequest(res, locale, 'errorMessages.pacts.tooManyBuddyRequests', { limit: MAX_SEARCHING_BUDDY_REQUESTS_PER_USER });
        }

        // Either outcome puts the caller on a habit, so the cap applies as it does to creating a pact.
        // Which habit depends on the outcome: their own goal while they wait, the waiter's when they
        // are paired. So it is checked in each branch below, before anything is claimed.
        const getCapacityDenial = (goalId: string) => checkHabitCapacityForGoal({
            userId, habitGoalId: goalId, brandVariation, locale,
        });

        const [caller] = await Store.users.findUsers({ ids: [userId] }, USER_COLUMNS);

        for (let attempt = 0; attempt < PACT_BUDDY_MATCH_ATTEMPTS; attempt += 1) {
            // eslint-disable-next-line no-await-in-loop
            const slot = await Store.pactBuddyRequests.getSearchingByMatchKey(matchKey);

            if (!slot) {
                // eslint-disable-next-line no-await-in-loop
                const waitDenial = await getCapacityDenial(habitGoalId);
                if (waitDenial) {
                    return res.status(402).send(waitDenial);
                }
                // Nobody waiting: take the slot, then make the pact to wait in. The insert comes first
                // because it is the claim — whoever loses it goes round and pairs with the winner.
                // eslint-disable-next-line no-await-in-loop
                const claimed = await Store.pactBuddyRequests.claimSlot(userId, habitGoalId, matchKey);
                if (!claimed) {
                    // eslint-disable-next-line no-continue
                    continue;
                }

                let pact;
                let buddyRequest;
                try {
                    // The same three writes as an ordinary pact with nobody invited yet
                    // (handlers/pacts.ts → createPact): the pact, the creator's member row, and the
                    // tracking row the dashboard and the habit cap read.
                    // eslint-disable-next-line no-await-in-loop
                    pact = await Store.pacts.create({
                        creatorUserId: userId,
                        habitGoalId,
                        pactType,
                        durationDays,
                    });
                    // eslint-disable-next-line no-await-in-loop
                    await Store.pactMembers.create({
                        pactId: pact.id,
                        userId,
                        role: 'creator',
                        status: 'active',
                    });
                    // eslint-disable-next-line no-await-in-loop
                    await ensureActiveHabitTracking(userId, habitGoalId);
                    // eslint-disable-next-line no-await-in-loop
                    buddyRequest = await Store.pactBuddyRequests.attachPact(claimed.id, pact.id);
                } catch (err) {
                    // eslint-disable-next-line no-await-in-loop
                    await Store.pactBuddyRequests.deleteUnattached(claimed.id).catch(() => undefined);
                    throw err;
                }

                recordFunnelMetric(MetricNames.FUNNEL_PACT_CREATED, userId, {
                    brandVariation: brandVariation || '',
                });

                return res.status(201).send({
                    status: 'searching',
                    pact,
                    buddyRequest: buddyRequest || { ...claimed, pactId: pact.id },
                    // eslint-disable-next-line no-await-in-loop
                    openPactCount: await countOpenPactsOnHabit(userId, goal, isTest),
                });
            }

            if (slot.userId === userId) {
                // Our own claim from a concurrent tap, still attaching its pact. Let it land.
                // eslint-disable-next-line no-await-in-loop
                await wait(IN_FLIGHT_WAIT_MS);
                // eslint-disable-next-line no-continue
                continue;
            }

            // Someone is waiting. Check the slot is still what they left before seating anyone in it.
            // eslint-disable-next-line no-await-in-loop
            const [pact, seats, waiters] = await Promise.all([
                slot.pactId ? Store.pacts.getById(slot.pactId) : Promise.resolve(undefined),
                slot.pactId ? Store.pacts.countSeats(slot.pactId) : Promise.resolve(0),
                Store.users.findUsers({ ids: [slot.userId] }, USER_COLUMNS),
            ]);
            const waiter = waiters?.[0];

            const deadReason = getDeadBuddySlotReason({
                request: slot,
                pact,
                seats,
                waiterIsSoftDeleted: !waiter || !!waiter.settingsIsAccountSoftDeleted,
            });
            if (deadReason) {
                // eslint-disable-next-line no-await-in-loop
                await Store.pactBuddyRequests.endSearching(slot.id, 'expired');
                logSpan({
                    level: 'info',
                    messageOrigin: 'API_SERVER',
                    messages: ['Pact buddy slot expired'],
                    traceArgs: { reason: deadReason, requestId: slot.id },
                });
                // eslint-disable-next-line no-continue
                continue;
            }
            if (!slot.pactId || !pact) {
                // Mid-creation: the waiter claimed a moment ago and their pact is not attached yet.
                // eslint-disable-next-line no-await-in-loop
                await wait(IN_FLIGHT_WAIT_MS);
                // eslint-disable-next-line no-continue
                continue;
            }

            // A block either way, or the caller already in a pact on the waiter's own goal, is a pairing
            // that cannot happen. The slot is still good for the next person, so it is left alone.
            if (caller && waiter && isBlockedEitherWay(caller, waiter)) {
                return unavailable(res, locale);
            }
            if (pact.habitGoalId !== habitGoalId
                // eslint-disable-next-line no-await-in-loop
                && (await Store.pacts.getUnfinishedByUserAndHabitGoal(userId, pact.habitGoalId)).length) {
                return unavailable(res, locale);
            }

            // eslint-disable-next-line no-await-in-loop
            const pairDenial = await getCapacityDenial(pact.habitGoalId);
            if (pairDenial) {
                return res.status(402).send(pairDenial);
            }

            // Claim the pairing before seating anyone, so two newcomers racing for one waiter pair once.
            // eslint-disable-next-line no-await-in-loop
            const matched = await Store.pactBuddyRequests.claimMatch(slot.id, userId);
            if (!matched) {
                // eslint-disable-next-line no-continue
                continue;
            }

            let updatedPact;
            try {
                // eslint-disable-next-line no-await-in-loop
                await Store.pactMembers.create({
                    pactId: pact.id,
                    userId,
                    role: 'partner',
                    status: 'pending',
                });
                // The same join path as accepting an invite or an approved join request: activates the
                // pact and the waiter with it, and makes the two of them connections.
                // eslint-disable-next-line no-await-in-loop
                updatedPact = await activatePactMembership(pact, userId);
            } catch (err) {
                // eslint-disable-next-line no-await-in-loop
                await Store.pactBuddyRequests.revertMatch(slot.id).catch(() => undefined);
                throw err;
            }

            // eslint-disable-next-line no-await-in-loop
            const ownRecord = await Store.pactBuddyRequests.createMatched({
                userId,
                habitGoalId,
                pactId: pact.id,
                matchKey,
                matchedUserId: slot.userId,
            }).catch(() => undefined);

            // The waiter may be anywhere: tell them they have a buddy. Their pact's own push type, with
            // a copy selector, so the tap opens the pact on builds already installed.
            // eslint-disable-next-line no-await-in-loop
            const [habitGoal, callerName] = await Promise.all([
                Store.habitGoals.getById(pact.habitGoalId).catch(() => undefined),
                resolveUserDisplayName(userId).catch(() => caller?.userName || ''),
            ]);
            sendEmailAndOrPushNotification(Store.users.findUser, req.headers, {
                authorization,
                fromUser: { id: userId, userName: callerName },
                locale,
                toUserId: slot.userId,
                type: PushNotifications.Types.pactJoinApproved,
                whiteLabelOrigin,
                brandVariation,
                pactId: pact.id,
                habitName: habitGoal?.name || '',
                pactJoinApprovedReason: 'buddyMatched',
            }, {
                shouldSendPushNotification: true,
                shouldSendEmail: false,
            }).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Error sending pact buddy matched notification'],
                    traceArgs: { 'error.message': err?.message, pactId: pact.id },
                });
            });

            logSpan({
                level: 'info',
                messageOrigin: 'API_SERVER',
                messages: ['Pact buddies matched'],
                traceArgs: { pactId: pact.id, waitedMs: Date.now() - new Date(slot.createdAt).getTime() },
            });

            return res.status(200).send({
                status: 'matched',
                pact: updatedPact,
                buddyRequest: ownRecord || matched,
                buddy: { id: slot.userId, userName: waiter?.userName || '' },
            });
        }

        return busy(res, locale);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

// READ — the habits the caller is waiting on a buddy for. Lets a pending pact show "looking for a buddy".
const getMyBuddyRequests: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);

    try {
        const requests = await Store.pactBuddyRequests.getSearchingByUser(userId);
        return res.status(200).send({ requests, maxSearching: MAX_SEARCHING_BUDDY_REQUESTS_PER_USER });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

// DELETE — stop looking. The waiting pact stays the caller's: they keep tracking the habit, and can
// still invite a friend or open it to join requests.
const cancelBuddyRequest: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { requestId } = req.params;

    try {
        const request = isUuid(String(requestId)) ? await Store.pactBuddyRequests.getById(requestId) : undefined;
        if (!request || request.userId !== userId || request.status !== 'searching') {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.pacts.buddyRequestNotFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            });
        }

        const cancelled = await Store.pactBuddyRequests.endSearching(request.id, 'cancelled');
        if (!cancelled) {
            // Paired in the meantime — that answer is better than the cancel.
            return res.status(200).send(await Store.pactBuddyRequests.getById(request.id));
        }
        return res.status(200).send(cancelled);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:PACTS_ROUTES:ERROR' });
    }
};

export {
    findPactBuddy,
    getMyBuddyRequests,
    cancelBuddyRequest,
};
