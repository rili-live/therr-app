import { hasHabitsPremiumEntitlement } from 'therr-js-utilities/constants';
import Store from '../../store';
import {
    Cadence,
    describeWeekProgress,
    getCadence,
    getCadenceEffectiveFrom,
    getRunStartedOn,
    getStreakJudgedFrom,
    getWeekDates,
    isCheckinPressing,
    isRequiredOn,
    isStreakSafeOn,
} from '../../utilities/habitCadence';
import {
    addDays, getLocalDate, getWeekStart, resolveCheckinTimeZone,
} from '../../utilities/dailyStreak';
import { computeLiveStreak, ILiveStreak, ILiveStreakInput } from '../../utilities/liveStreak';
import { normalizeDateString } from '../../utilities/streakHelpers';
import { planShieldRefill } from '../../utilities/streakShield';
import { loadExcusedDatesForHabit } from './habitPause';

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
const loadHabitStartedOn = async (userId: string, habitGoalId: string): Promise<string | null> => {
    const [trackedHabit, [user]] = await Promise.all([
        Store.userHabits.getByUserAndHabit(userId, habitGoalId),
        Store.users.getUserById(userId, ['id', 'settingsTimezone']),
    ]);
    return trackedHabit?.startedAt
        ? getLocalDate(resolveCheckinTimeZone(user?.settingsTimezone), new Date(trackedHabit.startedAt))
        : null;
};

interface ICoveredDates {
    /** Counted by a check-in made today. */
    now: Set<string>;
    /** Still counted by the check-in that will judge today. Without them a warning about tonight would be true. */
    later: Set<string>;
}

/** Later than any time zone's next day ends, after a day or a week that is judged once it has closed. */
const PACT_OUTLASTS_DAYS = 2;

/**
 * The days the user's active pacts on this habit won. The check-in reads the same ones, even when it
 * names one pact. It reads them from the pacts active at that moment, so the days of a pact about to
 * end don't count later. A day is judged from the next one on, a weekly quota's from the next week on.
 */
const loadCoveredDates = async (
    userId: string,
    habitGoalId: string,
    cadence: Cadence,
    from: string,
    today: string,
): Promise<ICoveredDates> => {
    const closesOn = cadence.kind === 'weeklyQuota' ? getWeekDates(today)[6] : today;
    const pacts: any[] = (await Store.pacts.getActiveByUserAndHabitGoal(userId, habitGoalId)) || [];
    const lasting = pacts.filter((pact) => !pact.endDate
        || normalizeDateString(pact.endDate) > addDays(closesOn, PACT_OUTLASTS_DAYS));
    const daysWonBy = (some: any[]) => Store.pactStreakDays.getCreditedDatesForPacts(some.map((pact) => pact.id), from, today);
    const now = await daysWonBy(pacts);
    return { now, later: lasting.length === pacts.length ? now : await daysWonBy(lasting) };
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
    /** The covered days that count when today is judged. Undefined when none were needed or read. */
    coveredDates?: Set<string>;
    /** The streak looked broken and a read failed, so `live` is only what was stored. */
    isUnconfirmed?: boolean;
}

type IsPlus = (userId: string) => Promise<boolean>;

/**
 * The risk is about a later check-in, so it is judged on the covered days that still count then.
 */
const computeWithCover = (input: ILiveStreakInput, covered?: ICoveredDates): ILiveStreak => {
    const live = computeLiveStreak({ ...input, coveredDates: covered?.now });
    if (!covered || live.isBroken || covered.now === covered.later) {
        return live;
    }
    const later = computeLiveStreak({ ...input, coveredDates: covered.later });
    return { ...live, risk: later.isBroken ? 'critical' : later.risk };
};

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

/**
 * One streak as it stands today, reading only what its state calls for. Never rejects. `refillAt` is the
 * time a Plus member's weekly freeze must be due by.
 */
export const judgeStreak = async (
    streak: IStreakLike,
    cadence: Cadence,
    effectiveFrom: string | null | undefined,
    today: string,
    isPlus: IsPlus,
    refillAt: number = Date.now(),
): Promise<IJudgedStreak> => {
    let live: ILiveStreak | undefined;
    let covered: ICoveredDates | undefined;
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
            const from = isQuota ? getWeekStart(lastCompleted) : lastCompleted;
            const [excusedDates, frozenDates, coveredDates, weekRows, startedOn] = await Promise.all([
                loadExcusedDatesForHabit(streak.userId, streak.habitGoalId, from, today),
                Store.dailyStreakDays.getDatesFrozenByHabit(streak.userId, streak.habitGoalId, from, today),
                loadCoveredDates(streak.userId, streak.habitGoalId, cadence, from, today),
                isQuota
                    ? Store.habitCheckins.getByUserAndDateRange(streak.userId, from, lastCompleted, streak.habitGoalId)
                    : Promise.resolve(undefined),
                isQuota ? loadHabitStartedOn(streak.userId, streak.habitGoalId) : Promise.resolve(null),
            ]);
            covered = coveredDates;
            const streakStartedOn = streak.currentStreakStartDate
                ? normalizeDateString(streak.currentStreakStartDate)
                : null;
            judged = {
                ...base,
                effectiveFrom: getStreakJudgedFrom(cadence, effectiveFrom, getRunStartedOn(startedOn, streakStartedOn)),
                excusedDates,
                frozenDates,
                completedDates: weekRows ? toCompletedDates(weekRows) : undefined,
            };
            live = computeWithCover(judged, covered);
        } else if (live.risk !== 'safe' && streak.lastCompletedDate) {
            // Nothing missed yet, but today is needed. A day the pact won, today included, is not held
            // against the streak (#3815), and a paused day, or one a freeze paid for (#3842), means its
            // week won't be judged (#3799).
            // Only the warning can change here, never the count, and a failed read keeps the warning.
            const lastCompleted = normalizeDateString(streak.lastCompletedDate as any);
            const [pausedDays, frozenDays, coveredDates] = await Promise.all([
                isQuota
                    ? loadExcusedDatesForHabit(streak.userId, streak.habitGoalId, getWeekStart(today), today)
                        .catch(() => new Set<string>())
                    : Promise.resolve(new Set<string>()),
                isQuota
                    ? Store.dailyStreakDays.getDatesFrozenByHabit(streak.userId, streak.habitGoalId, getWeekStart(today), today)
                        .catch(() => new Set<string>())
                    : Promise.resolve(new Set<string>()),
                loadCoveredDates(streak.userId, streak.habitGoalId, cadence, lastCompleted, today).catch(() => undefined),
            ]);
            covered = coveredDates;
            live = pausedDays.size || frozenDays.size ? { ...live, risk: 'safe' } : computeWithCover(judged, covered);
        }

        // The check-in applies a Plus member's weekly freeze before it judges the gap, so one that is
        // due decides whether the streak is lost, and whether missing today would lose it (#3807).
        if (live.missedPeriods > 0 || live.risk !== 'safe') {
            const pool = await loadRefilledPool(streak, isPlus, refillAt);
            if (pool) {
                live = computeWithCover({ ...judged, ...pool }, covered);
            }
        }
        return { live, coveredDates: covered?.later };
    } catch {
        // What is known without the failed read, warning included, unless that says broken.
        return live && !live.isBroken
            ? { live, coveredDates: covered?.later }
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
        if (!quick.isBroken && !(isRunning && hasClosedQuotaWeek(cadence, streak.lastCompletedDate, today))) {
            return quick.liveStreak;
        }
        const { live } = await judgeStreak(streak, cadence, effectiveFrom, today, createPlusLookup());
        return live.liveStreak;
    } catch {
        return streak.isActive === false ? 0 : Math.max(0, Number(streak.currentStreak) || 0);
    }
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
    const { later: coveredDates } = await loadCoveredDates(userId, habitGoalId, cadence, weekStart, today);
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
        // `critical` with a freeze left: a day won by a pact about to end will need it.
        nudge.freezesRemaining = live.risk === 'critical' ? 0 : Math.max(0, live.freezesRemaining - live.missedPeriods);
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
    const goals: any[] = await Store.habitGoals.getByIds(habitGoalIds);
    const covered = await Promise.all(goals.map((goal) => loadCoveredDates(userId, goal.id, getCadence(goal), date, date)));
    return new Set(goals.filter((_goal, index) => covered[index].later.has(date)).map((goal) => goal.id));
};
