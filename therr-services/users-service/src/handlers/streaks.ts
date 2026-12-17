import { RequestHandler } from 'express';
import { ErrorCodes, hasHabitsPremiumEntitlement } from 'therr-js-utilities/constants';
import { parseHeaders } from 'therr-js-utilities/http';
import Store from '../store';
import type { StreakRepairSource } from '../store/StreaksStore';
import handleHttpError from '../utilities/handleHttpError';
import translate from '../utilities/translator';
import {
    getMilestoneProgress,
    formatStreakDisplay,
    getStreakEmoji,
    DEFAULT_STARTING_GRACE_PERIOD_DAYS,
} from '../utilities/streakHelpers';
import { getLocalDate, resolveCheckinTimeZone } from '../utilities/dailyStreak';
import { liveStreakFields, loadLiveStreaks, resolveUserToday } from './helpers/liveStreakRead';
import {
    STREAK_REPAIRED_EVENT,
    findRepairableBreak,
    getRepairedStreak,
} from '../utilities/streakShield';

/**
 * The computed fields every streak response carries, judged on the streak as it stands today
 * (#3285) rather than as last written: a lapsed streak reads 0 and `isBroken`, and `riskLevel`
 * follows the habit's own cadence, pauses and freezes instead of wall-clock hours since a date.
 * `todayForUser` is each streak owner's own calendar day.
 */
const enrichStreaks = async (streaks: any[], todayForUser: (userId: string) => string) => {
    const live = await loadLiveStreaks(streaks, todayForUser);
    return streaks.map((streak) => {
        const view = live.get(streak);
        const fields = view ? liveStreakFields(streak, view) : { currentStreak: streak.currentStreak, riskLevel: 'safe' };
        return {
            ...streak,
            ...fields,
            milestoneProgress: getMilestoneProgress(fields.currentStreak),
            displayText: formatStreakDisplay(fields.currentStreak),
            emoji: getStreakEmoji(fields.currentStreak),
        };
    });
};

/** For streaks belonging to several users: each judged on their own zone's today. */
const todayByOwner = async (streaks: any[]): Promise<(userId: string) => string> => {
    const zones = await Store.users.getTimeZonesByIds([...new Set(streaks.map((streak) => streak.userId))])
        .catch(() => ({} as Record<string, string>));
    const cache = new Map<string, string>();
    return (owner: string) => {
        if (!cache.has(owner)) {
            cache.set(owner, getLocalDate(resolveCheckinTimeZone(zones[owner])));
        }
        return cache.get(owner) as string;
    };
};

// READ
const getStreak: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;

    return Store.streaks.getById(id)
        .then(async (streak) => {
            if (!streak) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.streaks.notFound'),
                    statusCode: 404,
                    errorCode: ErrorCodes.NOT_FOUND,
                });
            }

            // Verify ownership
            if (streak.userId !== userId) {
                return handleHttpError({
                    res,
                    message: translate(locale, 'errorMessages.streaks.notAuthorizedToView'),
                    statusCode: 403,
                    errorCode: ErrorCodes.NOT_PERMITTED,
                });
            }

            const today = await resolveUserToday(userId, req.query?.timeZone);
            const [enriched] = await enrichStreaks([streak], () => today);
            return res.status(200).send(enriched);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:STREAKS_ROUTES:ERROR' }));
};

const getUserStreaks: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);
    const { isActive } = req.query;

    let activeFilter: boolean | undefined;
    if (isActive === 'true') {
        activeFilter = true;
    } else if (isActive === 'false') {
        activeFilter = false;
    }

    return Store.streaks.getByUserId(userId, activeFilter)
        .then(async (streaks) => {
            const today = await resolveUserToday(userId, req.query?.timeZone);
            return res.status(200).send(await enrichStreaks(streaks, () => today));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:STREAKS_ROUTES:ERROR' }));
};

const getActiveStreaks: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);

    return Store.streaks.getActiveStreaksByUserId(userId)
        .then(async (streaks) => {
            const today = await resolveUserToday(userId, req.query?.timeZone);
            return res.status(200).send(await enrichStreaks(streaks, () => today));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:STREAKS_ROUTES:ERROR' }));
};

const getStreakByHabit: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);
    const { habitGoalId } = req.params;

    return Store.streaks.getByUserAndHabit(userId, habitGoalId)
        .then(async (streak) => {
            if (!streak) {
                // No streak row yet — the ladder is created on the first check-in
                // (or on pact acceptance), so every habit looks like this between
                // being created and being done once.
                //
                // The placeholder has to carry the *same shape* a real row does,
                // not just the fields this handler happens to compute. It used to
                // omit the two grace columns, and the mobile habit detail screen
                // renders `gracePeriodDays - graceDaysUsed` into its "Streak
                // Freezes Left" tile — `undefined - undefined` is NaN, so a
                // brand-new solo habit told the user "NaN" until they checked in.
                //
                // The values are the ones `StreaksStore.create` is about to write,
                // which also makes them true rather than merely non-NaN: a habit
                // with no check-ins does start with one freeze.
                return res.status(200).send({
                    userId,
                    habitGoalId,
                    currentStreak: 0,
                    longestStreak: 0,
                    gracePeriodDays: DEFAULT_STARTING_GRACE_PERIOD_DAYS,
                    graceDaysUsed: 0,
                    lastCompletedDate: null,
                    isActive: false,
                    riskLevel: 'safe',
                    milestoneProgress: getMilestoneProgress(0),
                    displayText: formatStreakDisplay(0),
                    emoji: getStreakEmoji(0),
                });
            }

            const today = await resolveUserToday(userId, req.query?.timeZone);
            const [enriched] = await enrichStreaks([streak], () => today);
            return res.status(200).send(enriched);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:STREAKS_ROUTES:ERROR' }));
};

const getPactStreaks: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { pactId } = req.params;

    // Verify user is participant in pact
    const pact = await Store.pacts.getById(pactId);
    if (!pact) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    if (pact.creatorUserId !== userId && pact.partnerUserId !== userId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.pacts.notParticipant'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    return Store.streaks.getByPactId(pactId)
        .then(async (streaks) => res.status(200).send(await enrichStreaks(streaks, await todayByOwner(streaks))))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:STREAKS_ROUTES:ERROR' }));
};

const getStreakHistory: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;
    const { limit } = req.query;

    // Verify ownership
    const streak = await Store.streaks.getById(id);
    if (!streak) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.streaks.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    if (streak.userId !== userId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.streaks.notAuthorizedToViewHistory'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    return Store.streaks.getHistoryByStreakId(id, limit ? parseInt(limit, 10) : undefined)
        .then((history) => res.status(200).send(history))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:STREAKS_ROUTES:ERROR' }));
};

const getMilestones: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);

    return Store.streaks.getMilestoneHistory(userId)
        .then((milestones) => res.status(200).send(milestones))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:STREAKS_ROUTES:ERROR' }));
};

const getTopStreaks: RequestHandler = async (req: any, res: any) => {
    const { limit } = req.query;

    const count = limit ? parseInt(limit, 10) : 10;
    // Over-read, because a lapsed streak still sits high in the stored ranking: broken ones are
    // dropped and the rest re-ranked on the live count, so the board never shows a dead streak.
    return Store.streaks.getTopStreaks(count * 3)
        .then(async (streaks) => {
            const enriched = await enrichStreaks(streaks, await todayByOwner(streaks));
            return res.status(200).send(enriched
                .filter((streak: any) => !streak.isBroken && streak.currentStreak > 0)
                .sort((a: any, b: any) => b.currentStreak - a.currentStreak)
                .slice(0, count));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:STREAKS_ROUTES:ERROR' }));
};

// UPDATE
const useGraceDay: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;

    // Verify ownership
    const streak = await Store.streaks.getById(id);
    if (!streak) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.streaks.notFound'),
            statusCode: 404,
            errorCode: ErrorCodes.NOT_FOUND,
        });
    }

    if (streak.userId !== userId) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.streaks.notAuthorizedToModify'),
            statusCode: 403,
            errorCode: ErrorCodes.NOT_PERMITTED,
        });
    }

    // Check if grace period available
    if (streak.gracePeriodDays <= 0 || streak.graceDaysUsed >= streak.gracePeriodDays) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.streaks.noGraceDaysAvailable'),
            statusCode: 400,
        });
    }

    // The history row is dated in the user's own zone, matching the habit day the check-in
    // path stamps — a freeze spent at 19:00 on the 15th has to file under the 15th, or it
    // covers a day the streak logic never looks at.
    const [graceUser] = await Store.users.getUserById(userId, ['id', 'settingsTimezone']).catch(() => [] as any[]);
    const today = getLocalDate(resolveCheckinTimeZone(graceUser?.settingsTimezone, req.query?.timeZone));

    return Store.streaks.useGraceDay(id)
        .then(async (updatedStreak) => {
            // Record the grace day usage
            await Store.streaks.recordGraceUsed(
                id,
                userId,
                today,
                updatedStreak.currentStreak,
            );

            const [enriched] = await enrichStreaks([updatedStreak], () => today);
            return res.status(200).send(enriched);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:STREAKS_ROUTES:ERROR' }));
};

/**
 * Streak Shield repair (#3276): a Plus account undoes its most recent streak break,
 * once, within 48 hours of it. The streak becomes the run that broke plus whatever
 * was rebuilt since (`getRepairedStreak`).
 *
 * 402 for a free account — the client shows the Plus paywall from that, never before
 * the user asked. 409 when there is nothing to repair (no recent break, already
 * repaired, or a concurrent repair won). The repair is recorded as a `repaired`
 * history event, which is what makes it once-per-break.
 *
 * `currentStreakStartDate` is left as it is: the reset cleared the old run's start
 * and history does not hold it, so the date marks the rebuilt run. Only the count is
 * restored, which is what every surface renders.
 */
const repairStreak: RequestHandler = async (req: any, res: any) => {
    const { locale, userId } = parseHeaders(req.headers);
    const { id } = req.params;

    try {
        const streak = await Store.streaks.getById(id);
        if (!streak) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.streaks.notFound'),
                statusCode: 404,
                errorCode: ErrorCodes.NOT_FOUND,
            });
        }
        if (streak.userId !== userId) {
            return handleHttpError({
                res,
                message: translate(locale, 'errorMessages.streaks.notAuthorizedToModify'),
                statusCode: 403,
                errorCode: ErrorCodes.NOT_PERMITTED,
            });
        }

        // From the DB, not the token: a lapsed subscriber's JWT can still say premium.
        const [user] = await Store.users.findUser({ id: userId }, ['accessLevels']);
        if (!hasHabitsPremiumEntitlement(user?.accessLevels as string[] | undefined)) {
            return res.status(402).send({
                error: 'plus-required',
                message: translate(locale, 'errorMessages.streaks.repairRequiresPlus'),
            });
        }

        const history = await Store.streaks.getHistoryByStreakId(id, 30);
        const brokenRun = findRepairableBreak(history, Date.now());
        if (!brokenRun) {
            return res.status(409).send({
                error: 'nothing-to-repair',
                message: translate(locale, 'errorMessages.streaks.nothingToRepair'),
            });
        }

        const restored = getRepairedStreak(brokenRun.streakBefore, streak.currentStreak);
        const updated = await Store.streaks.repairStreak(
            id,
            streak.currentStreak,
            restored,
            Math.max(Number(streak.longestStreak) || 0, restored),
        );
        if (!updated) {
            return res.status(409).send({
                error: 'nothing-to-repair',
                message: translate(locale, 'errorMessages.streaks.nothingToRepair'),
            });
        }

        const [tzUser] = await Store.users.getUserById(userId, ['id', 'settingsTimezone']).catch(() => [] as any[]);
        const today = getLocalDate(resolveCheckinTimeZone(tzUser?.settingsTimezone, req.query?.timeZone));
        await Store.streaks.createHistoryEntry({
            streakId: id,
            userId,
            eventType: STREAK_REPAIRED_EVENT,
            eventDate: today,
            streakBefore: streak.currentStreak,
            streakAfter: restored,
            // Only Plus repairs exist today; Earn Back and a one-off SKU will add their own (#3491).
            metadata: { source: 'plus' satisfies StreakRepairSource },
        });

        // Judged live like every other streak read (#3285). A repair only ever follows the
        // check-in that reset the streak, so `lastCompletedDate` is recent and the restored
        // count is what comes back.
        const [enriched] = await enrichStreaks([updated], () => today);
        return res.status(200).send({
            ...enriched,
            restoredFrom: brokenRun.streakBefore,
        });
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:STREAKS_ROUTES:ERROR' });
    }
};

export {
    getStreak,
    getUserStreaks,
    getActiveStreaks,
    getStreakByHabit,
    getPactStreaks,
    getStreakHistory,
    getMilestones,
    getTopStreaks,
    useGraceDay,
    repairStreak,
};
