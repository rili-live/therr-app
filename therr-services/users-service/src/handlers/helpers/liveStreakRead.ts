import { hasHabitsPremiumEntitlement } from 'therr-js-utilities/constants';
import Store from '../../store';
import {
    Cadence,
    describeWeekProgress,
    expandExcusedDates,
    getCadence,
    getCadenceEffectiveFrom,
    getRunStartedOn,
    getStreakJudgedFrom,
    isCheckinPressing,
    isRequiredOn,
    isStreakSafeOn,
} from '../../utilities/habitCadence';
import {
    addDays, getLocalDate, getStartOfLocalDate, getWeekStart, resolveCheckinTimeZone,
} from '../../utilities/dailyStreak';
import { computeLiveStreak, ILiveStreak, ILiveStreakInput } from '../../utilities/liveStreak';
import { normalizeDateString } from '../../utilities/streakHelpers';
import { planShieldRefill } from '../../utilities/streakShield';
import { groupExcusedRangesByHabit } from '../../utilities/habitPause';
import { loadExcusedDatesForHabit } from './habitPause';
import { getFirstDayAsMember, loadDaysWonAsMember } from './pactCover';

/**
 * Applies `computeLiveStreak` to stored streak rows for the read endpoints and the digest (#3285).
 *
 * Reads only what a lapsed streak needs: the goals' cadence in one query, and — only for a streak
 * that has a gap to judge — that habit's pauses, the days its pacts covered or a freeze of its own
 * already paid for and, for a weekly quota,
 * the last completion's week and the day the habit was started. A weekly quota has a gap to judge as
 * soon as the week of its last check-in has closed. An ordinary streak checked in yesterday or today
 * costs one goals read for the batch, when nothing is at stake today. A streak that today's check-in
 * is needed for also reads the days its pacts covered, and a weekly quota its pauses. A streak at risk
 * or with a missed period reads whether its owner has Plus when a refill is due.
 *
 * Fails open to the stored values: a read error never makes a streak look broken.
 */

interface IStreakLike {
    userId: string;
    habitGoalId: string;
    currentStreak: number;
    isActive?: boolean;
    lastCompletedDate?: string | Date | null;
    /** Decides whether the week the streak began in is judged. Not optional, so that a caller cannot forget it. */
    currentStreakStartDate: string | Date | null | undefined;
    gracePeriodDays?: number;
    graceDaysUsed?: number;
    /** Decides whether a Plus member's weekly freeze is due. Not optional, for the same reason. */
    shieldRefilledAt: string | Date | null | undefined;
}

const storedView = (streak: IStreakLike): ILiveStreak => ({
    liveStreak: streak.isActive === false ? 0 : Math.max(0, Number(streak.currentStreak) || 0),
    isBroken: false,
    risk: 'safe',
    missedPeriods: 0,
    freezesRemaining: Math.max(0, (Number(streak.gracePeriodDays) || 0) - (Number(streak.graceDaysUsed) || 0)),
});

/** The local day this user started the habit, or null when it is not tracked or cannot be read. */
export const loadHabitStartedOn = async (userId: string, habitGoalId: string): Promise<string | null> => {
    const [trackedHabit, [user]] = await Promise.all([
        Store.userHabits.getByUserAndHabit(userId, habitGoalId),
        Store.users.getUserById(userId, ['id', 'settingsTimezone']),
    ]);
    return trackedHabit?.startedAt
        ? getLocalDate(resolveCheckinTimeZone(user?.settingsTimezone), new Date(trackedHabit.startedAt))
        : null;
};

const toCompletedDates = (rows: any[] | undefined): Set<string> => new Set<string>((rows || [])
    .filter((row: any) => row.status === 'completed')
    .map((row: any) => normalizeDateString(row.scheduledDate)));

/**
 * Whether the week of a weekly quota's last check-in has closed. The next check-in judges that week
 * on what was done in it, so it can't be given the benefit of the doubt any more (#3805). A target of
 * one is met by that check-in alone.
 */
const hasClosedQuotaWeek = (cadence: Cadence, lastCompletedDate: string | Date | null | undefined, today: string): boolean => (
    cadence.kind === 'weeklyQuota'
    && cadence.count > 1
    && !!lastCompletedDate
    && getWeekStart(normalizeDateString(lastCompletedDate as any)) < getWeekStart(today)
);

/** The user's own today, from their saved zone, else the zone the client sent. */
export const resolveUserToday = async (userId: string, deviceTimezone?: unknown): Promise<string> => {
    const [user] = await Store.users.getUserById(userId, ['id', 'settingsTimezone']).catch(() => [] as any[]);
    return getLocalDate(resolveCheckinTimeZone(user?.settingsTimezone, deviceTimezone));
};

interface IJudgedStreak {
    live: ILiveStreak;
    /** The days the user's pacts won. Undefined when none were needed or read. */
    coveredDates?: Set<string>;
    /** The streak looked broken and a read failed, so `live` is only what was stored. */
    isUnconfirmed?: boolean;
}

type IsPlus = (userId: string) => Promise<boolean>;

/** Read from the DB, like the check-in, and once per person however many of their streaks are judged. */
export const createPlusLookup = (): IsPlus => {
    const plusByUser = new Map<string, Promise<boolean>>();
    return (userId) => {
        const cached = plusByUser.get(userId) || Store.users.findUser({ id: userId }, ['accessLevels'])
            .then(([user]) => hasHabitsPremiumEntitlement(user?.accessLevels as string[] | undefined));
        plusByUser.set(userId, cached);
        return cached;
    };
};

/** The freeze pool once a Plus member's weekly freeze due by `at` is in it, or null when none is due. */
const loadRefilledPool = async (streak: IStreakLike, isPlus: IsPlus, at: number = Date.now()) => {
    const refill = planShieldRefill(streak, at);
    if (!refill || !(await isPlus(streak.userId))) {
        return null;
    }
    return {
        gracePeriodDays: refill.gracePeriodDays ?? streak.gracePeriodDays,
        graceDaysUsed: refill.graceDaysUsed ?? streak.graceDaysUsed,
    };
};

/** What a gap is judged on, for one streak whose last check-in was on `lastCompleted`. */
interface IGapReads {
    excusedDates: (streak: IStreakLike, from: string, today: string) => Promise<Set<string>>;
    /** The days a freeze of this habit already paid for (#3842). */
    frozenDates: (streak: IStreakLike, from: string, today: string) => Promise<Set<string>>;
    /** The days won by the user's pacts, as `loadDaysWonAsMember` has them. */
    wonDates: (streak: IStreakLike, from: string, today: string) => Promise<Set<string>>;
    /** The completed days from `from` to `lastCompleted`, for a weekly quota. */
    completedDates: (streak: IStreakLike, from: string, lastCompleted: string) => Promise<Set<string>>;
    startedOn: (streak: IStreakLike) => Promise<string | null>;
}

const READ_PER_STREAK: IGapReads = {
    excusedDates: (streak, from, today) => loadExcusedDatesForHabit(streak.userId, streak.habitGoalId, from, today),
    frozenDates: (streak, from, today) => Store.dailyStreakDays.getDatesFrozenByHabit(streak.userId, streak.habitGoalId, from, today),
    wonDates: (streak, from, today) => loadDaysWonAsMember(streak.userId, streak.habitGoalId, from, today),
    completedDates: async (streak, from, lastCompleted) => toCompletedDates(
        await Store.habitCheckins.getByUserAndDateRange(streak.userId, from, lastCompleted, streak.habitGoalId),
    ),
    startedOn: (streak) => loadHabitStartedOn(streak.userId, streak.habitGoalId),
};

/** The first day a streak's gap is judged from: its last check-in, or that week's Monday for a quota. */
const getGapStart = (cadence: Cadence, lastCompleted: string): string => (
    cadence.kind === 'weeklyQuota' ? getWeekStart(lastCompleted) : lastCompleted
);

/** Everything the check-in weighs when it judges the gap after `lastCompleted`, for `computeLiveStreak`. */
const loadGapFacts = async (
    streak: IStreakLike,
    cadence: Cadence,
    effectiveFrom: string | null | undefined,
    lastCompleted: string,
    today: string,
    reads: IGapReads,
) => {
    const isQuota = cadence.kind === 'weeklyQuota';
    const from = getGapStart(cadence, lastCompleted);
    const [excusedDates, frozenDates, coveredDates, completedDates, startedOn] = await Promise.all([
        reads.excusedDates(streak, from, today),
        reads.frozenDates(streak, from, today),
        reads.wonDates(streak, from, today),
        isQuota ? reads.completedDates(streak, from, lastCompleted) : Promise.resolve(undefined),
        isQuota ? reads.startedOn(streak) : Promise.resolve(null),
    ]);
    const streakStartedOn = streak.currentStreakStartDate
        ? normalizeDateString(streak.currentStreakStartDate)
        : null;
    return {
        effectiveFrom: getStreakJudgedFrom(cadence, effectiveFrom, getRunStartedOn(startedOn, streakStartedOn)),
        excusedDates,
        frozenDates,
        coveredDates,
        completedDates,
    };
};

/**
 * One streak as it stands today, reading only what its state calls for. Never rejects. `refillAt` is the
 * time a Plus member's weekly freeze must be due by. `reads` is where the facts about a gap come from.
 */
export const judgeStreak = async (
    streak: IStreakLike,
    cadence: Cadence,
    effectiveFrom: string | null | undefined,
    today: string,
    isPlus: IsPlus,
    refillAt: number = Date.now(),
    reads: IGapReads = READ_PER_STREAK,
): Promise<IJudgedStreak> => {
    let live: ILiveStreak | undefined;
    let coveredDates: Set<string> | undefined;
    try {
        const base = {
            cadence,
            currentStreak: streak.currentStreak,
            isActive: streak.isActive,
            lastCompletedDate: streak.lastCompletedDate,
            gracePeriodDays: streak.gracePeriodDays,
            graceDaysUsed: streak.graceDaysUsed,
            effectiveFrom,
            today,
        };
        live = computeLiveStreak(base);
        let judged: ILiveStreakInput = base;
        const isQuota = cadence.kind === 'weeklyQuota';

        // Only a streak with something already missed, or a quota whose last week closed and may
        // have closed short, can be changed by pauses, by pact-covered days or by that week's
        // real tally.
        const isActiveStreak = live.liveStreak > 0 || live.isBroken;
        const hasGapToJudge = live.missedPeriods > 0
            || (isActiveStreak && hasClosedQuotaWeek(cadence, streak.lastCompletedDate, today));
        if (hasGapToJudge && streak.lastCompletedDate) {
            const lastCompleted = normalizeDateString(streak.lastCompletedDate as any);
            const { coveredDates: wonDates, ...facts } = await loadGapFacts(streak, cadence, effectiveFrom, lastCompleted, today, reads);
            coveredDates = wonDates;
            judged = { ...base, ...facts };
            live = computeLiveStreak({ ...judged, coveredDates });
        } else if (live.risk !== 'safe' && streak.lastCompletedDate) {
            // Nothing missed yet, but today is needed. A day the pact won, today included, is not held
            // against the streak (#3815), and a paused day, or one a freeze paid for (#3842), means its
            // week won't be judged (#3799).
            // Only the warning can change here, never the count, and a failed read keeps the warning.
            const lastCompleted = normalizeDateString(streak.lastCompletedDate as any);
            const [pausedDays, frozenDays, wonDates] = await Promise.all([
                isQuota
                    ? loadExcusedDatesForHabit(streak.userId, streak.habitGoalId, getWeekStart(today), today)
                        .catch(() => new Set<string>())
                    : Promise.resolve(new Set<string>()),
                isQuota
                    ? Store.dailyStreakDays.getDatesFrozenByHabit(streak.userId, streak.habitGoalId, getWeekStart(today), today)
                        .catch(() => new Set<string>())
                    : Promise.resolve(new Set<string>()),
                loadDaysWonAsMember(streak.userId, streak.habitGoalId, lastCompleted, today).catch(() => undefined),
            ]);
            coveredDates = wonDates;
            live = pausedDays.size || frozenDays.size ? { ...live, risk: 'safe' } : computeLiveStreak({ ...judged, coveredDates });
        }

        // The check-in applies a Plus member's weekly freeze before it judges the gap, so one that is
        // due decides whether the streak is lost, and whether missing today would lose it (#3807).
        if (live.missedPeriods > 0 || live.risk !== 'safe') {
            const pool = await loadRefilledPool(streak, isPlus, refillAt);
            if (pool) {
                live = computeLiveStreak({ ...judged, ...pool, coveredDates });
            }
        }
        return { live, coveredDates };
    } catch {
        // What is known without the failed read, warning included, unless that says broken.
        return live && !live.isBroken
            ? { live, coveredDates }
            : { live: storedView(streak), isUnconfirmed: true };
    }
};

export const loadLiveStreaks = async <T extends IStreakLike>(
    streaks: T[],
    todayForUser: (userId: string) => string,
): Promise<Map<T, ILiveStreak>> => {
    const result = new Map<T, ILiveStreak>();
    if (!streaks.length) {
        return result;
    }

    const goalIds = [...new Set(streaks.map((streak) => streak.habitGoalId).filter(Boolean))];
    const goals: any[] = await Store.habitGoals.getByIds(goalIds).catch(() => [] as any[]);
    const goalsById = new Map((goals || []).map((goal: any) => [goal.id, goal]));
    const isPlus = createPlusLookup();

    await Promise.all(streaks.map(async (streak) => {
        const goal = goalsById.get(streak.habitGoalId);
        if (!goal) {
            result.set(streak, storedView(streak));
            return;
        }
        const { live } = await judgeStreak(
            streak,
            getCadence(goal),
            getCadenceEffectiveFrom(goal),
            todayForUser(streak.userId),
            isPlus,
        );
        result.set(streak, live);
    }));

    return result;
};

/**
 * The fields a streak response carries about where the streak stands today. `currentStreak` is
 * the live count — what the next check-in would extend — so every client shows a broken streak
 * as 0 without changes; the stored value stays readable as `storedCurrentStreak`.
 */
export const liveStreakFields = (streak: IStreakLike, live: ILiveStreak) => ({
    currentStreak: live.liveStreak,
    storedCurrentStreak: streak.currentStreak,
    isBroken: live.isBroken,
    riskLevel: live.risk,
});

/** The live count when the row alone settles it, or null when the reads of `judgeStreak` could change it. */
const countFromRow = (streak: IStreakLike, cadence: Cadence, effectiveFrom: string | null | undefined, today: string): number | null => {
    const quick = computeLiveStreak({
        cadence,
        currentStreak: streak.currentStreak,
        isActive: streak.isActive,
        lastCompletedDate: streak.lastCompletedDate,
        gracePeriodDays: streak.gracePeriodDays,
        graceDaysUsed: streak.graceDaysUsed,
        effectiveFrom,
        today,
    });
    const isRunning = quick.liveStreak > 0;
    return quick.isBroken || (isRunning && hasClosedQuotaWeek(cadence, streak.lastCompletedDate, today))
        ? null
        : quick.liveStreak;
};

/**
 * The streak count a check-in nudge may cite: the live one, or 0 when the streak is already
 * broken, so no "your N-day streak is on the line" push ever names a streak that is gone.
 * Decided from the row alone in the common case. A streak that looks broken is confirmed against
 * pauses, pact-covered days and a Plus member's due freeze, and a quota whose last week closed is
 * judged on what was done in it. Fails open to the stored count.
 */
export const liveStreakCountForNudge = async (
    streak: IStreakLike,
    cadence: Cadence,
    effectiveFrom: string | null | undefined,
    today: string,
): Promise<number> => {
    try {
        const settled = countFromRow(streak, cadence, effectiveFrom, today);
        if (settled !== null) {
            return settled;
        }
        const { live } = await judgeStreak(streak, cadence, effectiveFrom, today, createPlusLookup());
        return live.liveStreak;
    } catch {
        return streak.isActive === false ? 0 : Math.max(0, Number(streak.currentStreak) || 0);
    }
};

interface IStreakToJudge<T extends IStreakLike> {
    streak: T;
    cadence: Cadence;
    effectiveFrom: string | null;
    today: string;
}

const pairKeyOf = ({ userId, habitGoalId }: IStreakLike) => `${userId}:${habitGoalId}`;

/** Runs `load` on the first call only. Every caller gets the same promise, a rejected one included. */
const once = <R>(load: () => Promise<R>): (() => Promise<R>) => {
    let result: Promise<R> | undefined;
    return () => {
        result = result || load();
        return result;
    };
};

/** The same facts as `READ_PER_STREAK` and `createPlusLookup`, each read once for all these streaks. */
const createBatchedReads = (items: IStreakToJudge<IStreakLike>[]): {
    reads: IGapReads;
    isPlus: IsPlus;
    timeZoneOf: (userId: string) => Promise<string>;
} => {
    const pairs = items.map(({ streak }) => ({ userId: streak.userId, habitGoalId: streak.habitGoalId }));
    const windows = items.map(({ streak, cadence }) => {
        const endDate = normalizeDateString(streak.lastCompletedDate as any);
        return {
            userId: streak.userId, habitGoalId: streak.habitGoalId, startDate: getGapStart(cadence, endDate), endDate,
        };
    });
    const earliest = windows.map(({ startDate }) => startDate).sort()[0];
    const latest = items.map(({ today }) => today).sort().slice(-1)[0];
    const quotas = items.flatMap(({ cadence }, index) => (cadence.kind === 'weeklyQuota' ? [index] : []));
    const userIds = [...new Set(pairs.map(({ userId }) => userId))];

    const pauses = once(() => Store.habitPauses.getOverlappingForPairs(pairs, earliest, latest));
    const frozenDays = once(() => Store.dailyStreakDays.getFrozenForUsers(userIds, earliest, latest));
    const pactDays = once(async () => {
        const pactsByPair = await Store.pacts.getCoveringByUserHabitPairs(pairs);
        const pactIds = [...new Set(Object.values(pactsByPair).flat().map((pact) => pact.id))];
        return { pactsByPair, daysByPact: await Store.pactStreakDays.getCreditedDatesByPact(pactIds, earliest, latest) };
    });
    const weeks = once(() => Store.habitCheckins.getCompletedDatesForWindows(quotas.map((index) => windows[index])));
    const starts = once(() => Store.userHabits.getStartedAtForPairs(quotas.map((index) => pairs[index])));
    const timeZones = once(() => Store.users.getTimeZonesByIds(userIds));
    const timeZoneOf = async (userId: string) => resolveCheckinTimeZone((await timeZones())[userId]);
    const plusUserIds = once(async () => new Set((await Store.users.findUsers({ ids: userIds }, ['id', 'accessLevels']))
        .filter((user: any) => hasHabitsPremiumEntitlement(user.accessLevels))
        .map((user: any) => user.id)));

    return {
        timeZoneOf,
        isPlus: async (userId) => (await plusUserIds()).has(userId),
        reads: {
            excusedDates: async (streak, from, today) => {
                const own = (await pauses()).filter((row) => pairKeyOf(row as any) === pairKeyOf(streak));
                return own.length
                    ? expandExcusedDates(groupExcusedRangesByHabit(own).get(streak.habitGoalId), from, today)
                    : new Set<string>();
            },
            frozenDates: async (streak, from, today) => new Set((await frozenDays())
                .filter((day) => day.userId === streak.userId && day.freezeHabitGoalId === streak.habitGoalId
                    && day.localDate >= from && day.localDate <= today)
                .map((day) => day.localDate)),
            wonDates: async (streak, from, today) => {
                const { pactsByPair, daysByPact } = await pactDays();
                const pacts = pactsByPair[pairKeyOf(streak)] || [];
                const timeZone = pacts.some(({ joinedAt }) => joinedAt) ? await timeZoneOf(streak.userId) : '';
                return new Set(pacts.flatMap(({ id, joinedAt }) => {
                    const first = getFirstDayAsMember(joinedAt, timeZone);
                    return (daysByPact[id] || []).filter((day) => day >= from && day <= today && (!first || day >= first));
                }));
            },
            completedDates: async (streak) => new Set((await weeks())[pairKeyOf(streak)] || []),
            startedOn: async (streak) => {
                const startedAt = (await starts())[pairKeyOf(streak)];
                return startedAt ? getLocalDate(await timeZoneOf(streak.userId), new Date(startedAt)) : null;
            },
        },
    };
};

/**
 * The live count of many people's streaks, for screens that show the number and not the risk (#3843).
 * The same count as `loadLiveStreaks`, but the number of reads doesn't grow with the list: most
 * streaks are settled by their row, and the rest are judged on one batch of reads (eight at most).
 * One row per person and habit. `goalsById` is the habit goals the caller has already read; a streak
 * whose goal is missing keeps its stored count. Fails open to the stored count too.
 */
export const loadLiveStreakCounts = async <T extends IStreakLike>(
    streaks: T[],
    goalsById: Record<string, any>,
    todayForUser: (userId: string) => string,
): Promise<Map<T, number>> => {
    const counts = new Map<T, number>();
    const toJudge: IStreakToJudge<T>[] = [];
    streaks.forEach((streak) => {
        counts.set(streak, storedView(streak).liveStreak);
        const goal = goalsById[streak.habitGoalId];
        if (!goal) {
            return;
        }
        const item = {
            streak, cadence: getCadence(goal), effectiveFrom: getCadenceEffectiveFrom(goal), today: todayForUser(streak.userId),
        };
        const settled = countFromRow(streak, item.cadence, item.effectiveFrom, item.today);
        if (settled === null) {
            toJudge.push(item);
        } else {
            counts.set(streak, settled);
        }
    });
    if (toJudge.length) {
        const { reads, isPlus } = createBatchedReads(toJudge);
        await Promise.all(toJudge.map(async ({
            streak, cadence, effectiveFrom, today,
        }) => {
            const { live } = await judgeStreak(streak, cadence, effectiveFrom, today, isPlus, undefined, reads);
            counts.set(streak, live.liveStreak);
        }));
    }
    return counts;
};

/** Whether a habit's own streak survives lending the daily streak a freeze. See `IFreezeSource.canLendFor`. */
type CanLendFor = (localDate: string, borrowedOn: string[]) => boolean;

/**
 * For each of one person's streaks: may it lend the daily streak a freeze for a missed day (#3859)?
 * Not when the habit's next check-in, on the day after, would then lack a freeze for its own misses.
 * The gap is judged as that check-in judges it, a Plus member's due weekly freeze included. Keyed by
 * streak id. The reads are batched, eight at most.
 *
 * A streak that is lost either way has nothing to protect, and neither has a habit missing from `habits`
 * (archived, or no longer tracked): those lend freely.
 *
 * Rejects on a failed read. The days then stay open for the next pass, like any other failed read of the
 * daily streak: a guess could cost a streak for good.
 */
export const loadFreezeLending = async <T extends IStreakLike & { id: string }>(
    streaks: T[],
    habits: (Parameters<typeof getCadenceEffectiveFrom>[0] & { habitGoalId: string })[],
    upTo: string,
): Promise<Map<string, CanLendFor>> => {
    const habitsByGoal = new Map(habits.map((habit) => [habit.habitGoalId, habit]));
    const through = addDays(upTo, 1);
    const items = streaks.flatMap((streak) => {
        const habit = habitsByGoal.get(streak.habitGoalId);
        return habit && streak.isActive !== false && Number(streak.currentStreak) > 0 && streak.lastCompletedDate
            ? [{
                streak, cadence: getCadence(habit), effectiveFrom: getCadenceEffectiveFrom(habit), today: through,
            }]
            : [];
    });
    if (!items.length) {
        return new Map();
    }

    const { reads, isPlus, timeZoneOf } = createBatchedReads(items);
    const lending = await Promise.all(items.map(async ({ streak, cadence, effectiveFrom }): Promise<[string, CanLendFor]> => {
        const lastCompletedDate = normalizeDateString(streak.lastCompletedDate as any);
        const facts = await loadGapFacts(streak, cadence, effectiveFrom, lastCompletedDate, through, reads);
        // With a freeze spent there is always room for the weekly one, so only its date matters here.
        // Read generously here, as if the day began at once; `heldOn` goes by the person's own midnight.
        const hasPlus = !!planShieldRefill({ ...streak, graceDaysUsed: 1 }, Date.parse(addDays(through, 1))) && await isPlus(streak.userId);
        const timeZone = hasPlus ? await timeZoneOf(streak.userId) : '';

        const missedOn = (nextDay: string, paidFor: string[]) => computeLiveStreak({
            ...facts,
            cadence,
            currentStreak: streak.currentStreak,
            lastCompletedDate,
            today: nextDay,
            frozenDates: new Set([...facts.frozenDates, ...paidFor]),
        }).missedPeriods;
        const heldOn = (nextDay: string, lent: number) => {
            const pool = Number(streak.gracePeriodDays) || 0;
            const used = (Number(streak.graceDaysUsed) || 0) + lent;
            const refill = hasPlus
                ? planShieldRefill(
                    { gracePeriodDays: pool, graceDaysUsed: used, shieldRefilledAt: streak.shieldRefilledAt },
                    getStartOfLocalDate(timeZone, nextDay),
                )
                : null;
            return Math.max(0, (refill?.gracePeriodDays ?? pool) - (refill?.graceDaysUsed ?? used));
        };

        return [streak.id, (localDate, borrowedOn) => {
            const nextDay = addDays(localDate, 1);
            // A freeze lent for a day this habit missed too pays for both.
            return missedOn(nextDay, [...borrowedOn, localDate]) <= heldOn(nextDay, borrowedOn.length + 1)
                || missedOn(nextDay, borrowedOn) > heldOn(nextDay, borrowedOn.length);
        }];
    }));
    return new Map(lending);
};

/** What a check-in nudge says about one habit: the fields of `ICheckinNudgeCandidate` that depend on its streak. */
export interface INudgeStreak {
    streakCount: number;
    /** Absent when it could not be confirmed: 0 would tell the user they are out of freezes. */
    freezesRemaining?: number;
    weekDone: number;
    weekTarget: number;
    daysLeft: number;
    isRequiredToday: boolean;
    isStreakSafeToday: boolean;
}

interface INudgeStreakArgs {
    /** Absent when the habit has no streak row. */
    streak?: IStreakLike | null;
    cadence: Cadence;
    effectiveFrom: string | null | undefined;
    /** From `getWarnableFrom`. */
    warnableFrom: string | null;
    today: string;
    /** The user's own check-ins this week, before today. */
    completionsEarlierThisWeek: number;
    /** One per run (`createPlusLookup`), so a person with several habits is read once. */
    isPlus?: IsPlus;
    /**
     * The user's own date when the push arrives, when that may not be `today`. Read only for a day the
     * pact has won: that says nothing about the next one.
     */
    getArrivalDate?: () => Promise<string>;
}

/**
 * Can this week go without a check-in today, thanks to the days its pacts won? For a weekly quota.
 * `isRequiredOn` and `isCheckinPressing` decide, as for the user's own check-ins, with the covered
 * days added to the tally the way the check-in adds them.
 *
 * A freeze that already paid for a day of this week has paid for the week (#3842). Today is still
 * asked for then, because the daily streak needs it.
 */
const loadQuotaCover = async (
    { userId, habitGoalId }: IStreakLike,
    cadence: Cadence,
    today: string,
    countsToday: () => Promise<boolean>,
): Promise<{ isSafe: boolean; isRequired: boolean } | null> => {
    const weekStart = getWeekStart(today);
    const frozenDates = await Store.dailyStreakDays.getDatesFrozenByHabit(userId, habitGoalId, weekStart, today)
        .catch(() => new Set<string>());
    if (frozenDates.size) {
        return { isSafe: true, isRequired: true };
    }
    const coveredDates = await loadDaysWonAsMember(userId, habitGoalId, weekStart, today);
    if (!coveredDates.size) {
        return null;
    }
    if (coveredDates.has(today) && await countsToday()) {
        return { isSafe: true, isRequired: false };
    }
    const rows: any[] = await Store.habitCheckins.getByUserAndDateRange(userId, weekStart, today, habitGoalId);
    const tally = [...new Set([...toCompletedDates(rows), ...coveredDates])].filter((day) => day < today).length;
    return {
        isSafe: !isCheckinPressing(cadence, today, tally),
        isRequired: isRequiredOn(cadence, today, tally),
    };
};

/**
 * Where a habit's streak stands, for a check-in nudge. The one place the three producers (the pact
 * loop, the reminder pass and the hourly pass) get it from, so their pushes agree:
 *
 * - `streakCount` is the live count, 0 once the streak is broken (#3285).
 * - `freezesRemaining` is what would be left after today's check-in: a missed day has already claimed
 *   its freeze, and a Plus member's due freeze counts (#3807). Above 0, the copy says a miss is covered.
 * - `isStreakSafeToday` is also true on a day the user's pact has already won (#3815).
 *
 * Fails open to the warning, never to a number of freezes that isn't there.
 */
export const loadNudgeStreak = async ({
    streak, cadence, effectiveFrom, warnableFrom, today, completionsEarlierThisWeek, isPlus = createPlusLookup(), getArrivalDate,
}: INudgeStreakArgs): Promise<INudgeStreak> => {
    const week = describeWeekProgress(cadence, today, completionsEarlierThisWeek, warnableFrom);
    const nudge: INudgeStreak = {
        streakCount: 0,
        freezesRemaining: streak ? storedView(streak).freezesRemaining : 0,
        weekDone: week.done,
        weekTarget: week.target,
        daysLeft: week.daysLeft,
        isRequiredToday: week.isRequiredToday,
        isStreakSafeToday: isStreakSafeOn(cadence, today, warnableFrom),
    };
    if (!streak || !(storedView(streak).liveStreak > 0)) {
        return nudge;
    }

    const { live, coveredDates, isUnconfirmed } = await judgeStreak(streak, cadence, effectiveFrom, today, isPlus);
    nudge.streakCount = live.liveStreak;
    if (isUnconfirmed) {
        nudge.freezesRemaining = undefined;
    } else {
        nudge.freezesRemaining = Math.max(0, live.freezesRemaining - live.missedPeriods);
    }
    if (!live.liveStreak || isUnconfirmed || nudge.isStreakSafeToday) {
        return nudge;
    }
    const countsToday = async () => !getArrivalDate || (await getArrivalDate().catch(() => null)) === today;

    if (cadence.kind !== 'weeklyQuota') {
        // `risk` alone won't do: it is `safe` for a streak with no last check-in to judge from.
        if (coveredDates && (live.risk === 'safe' || coveredDates.has(today)) && await countsToday()) {
            nudge.isStreakSafeToday = true;
            nudge.isRequiredToday = false;
        }
        return nudge;
    }

    // A quota's `risk` is about a week that closes tonight. The nudge warns earlier, on any day the
    // week is close to slipping, so the week is judged here.
    if (live.risk === 'safe' && !live.missedPeriods) {
        const pool = await loadRefilledPool(streak, isPlus).catch(() => null);
        if (pool) {
            nudge.freezesRemaining = storedView({ ...streak, ...pool }).freezesRemaining;
        }
    }
    const cover = await loadQuotaCover(streak, cadence, today, countsToday).catch(() => null);
    if (cover) {
        nudge.isStreakSafeToday = cover.isSafe;
        nudge.isRequiredToday = nudge.isRequiredToday && cover.isRequired;
    }
    return nudge;
};

/**
 * Of these habits, the ones whose streak the user's pact has already kept safe on `date`. Asked when
 * the evening "last chance" is about to go out, hours after it was queued.
 */
export const loadHabitsCoveredOn = async (userId: string, habitGoalIds: string[], date: string): Promise<Set<string>> => {
    if (!habitGoalIds.length) {
        return new Set();
    }
    const covered = await Promise.all(habitGoalIds.map((id) => loadDaysWonAsMember(userId, id, date, date)));
    return new Set(habitGoalIds.filter((_id, index) => covered[index].has(date)));
};
