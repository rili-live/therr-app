import { isAchievementClassEnabledForBrand } from 'therr-js-utilities/config';
import { BrandVariations } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { getBrandContext } from 'therr-js-utilities/http';
import { InternalConfigHeaders } from 'therr-js-utilities/internal-rest-request';
import Store from '../../store';
import { IDBUserDailyStreak } from '../../store/UserDailyStreaksStore';
import { IDailyStreakDay, IMovedFreeze } from '../../store/DailyStreakDaysStore';
import {
    addDays,
    daysBetween,
    getLocalDate,
    getWeekEnd,
    getWeekStart,
    isDailyStreakMilestone,
    isDailyStreakAtStakeToday,
    isDateString,
    isWeekEnd,
    isWeekPerfectThrough,
    resolveCheckinTimeZone,
    walkDailyStreakDays,
    DAILY_STREAK_MILESTONES,
    DailyStreakDayStatus,
    IDailyStreakWalkEvents,
    IDailyStreakWalkState,
    IFreezeSource,
} from '../../utilities/dailyStreak';
import {
    computeRequiredDates,
    getCadence,
    getCadenceEffectiveFrom,
    getRequiredFrom,
} from '../../utilities/habitCadence';
import {
    buildMonthDays,
    countFrozenDays,
    getMonthBounds,
    IStreakCalendarDay,
    IStreakCalendarFreezes,
    resolveRequestedMonth,
    summarizeFreezes,
} from '../../utilities/streakCalendar';
import { IUserHabitCadence } from '../../store/UserHabitsStore';
import { createOrUpdateAchievement } from './achievements';
import { awardLeaderboardPoints } from './leaderboards';
import { getPendingPlacementsForUser, IPendingPlacement } from './leaderboardPeriods';
import { awardDailyBonus, getDailyBonusForDay, IDailyBonusView } from './dailyBonus';
import { loadFreezeLending } from './liveStreakRead';

/**
 * Leaderboard XP for each day the daily streak is upheld by a real check-in (frozen days earn
 * nothing). Configurable server-side; 0 disables it. Awarded at check-in time, once per local
 * day, so it lands in the period the day belongs to.
 */
export const DAILY_STREAK_BONUS_XP = Math.max(0, parseInt(process.env.DAILY_STREAK_BONUS_XP || '5', 10) || 0);

/** How many users the scheduled evaluate-all pass loads per page. */
const EVALUATE_ALL_PAGE_SIZE = 200;

/** How far back the ledger is scanned when the consecutive-perfect-weeks counter is rebuilt. */
const MAX_PERFECT_WEEK_LOOKBACK_WEEKS = 52;

// The achievement ladder rung for each milestone is the *delta* from the previous one — the
// store banks progress cumulatively per tier (see UserAchievementsStore.updateAndCreateConsecutive),
// so passing the delta completes each rung exactly at its milestone with no overshoot.
const milestoneDelta = (milestone: number): number => {
    const idx = DAILY_STREAK_MILESTONES.indexOf(milestone);
    if (idx === -1) {
        return 0;
    }
    return milestone - (idx === 0 ? 0 : DAILY_STREAK_MILESTONES[idx - 1]);
};

/**
 * Headers for an award that is not on a request path (the scheduled pass). No authorization:
 * the achievement row persists and its push is skipped, exactly as headersForOtherUser does.
 */
export const headersForDailyStreakUser = (userId: string): InternalConfigHeaders => ({
    'x-platform': 'mobile',
    'x-brand-variation': BrandVariations.HABITS,
    'x-localecode': 'en-us',
    'x-userid': userId,
});

const swallow = (label: string, userId: string) => (err: any) => {
    logSpan({
        level: 'warn',
        messageOrigin: 'API_SERVER',
        messages: [`Daily streak: ${label} failed`],
        traceArgs: { 'error.message': err?.message, 'user.id': userId },
    });
    return null;
};

/**
 * How many of these perfect weeks were never counted before. A finished Sunday can be re-opened and
 * close perfect again, once per check-in backdated to it, so each week is claimed in the
 * `habits.daily_bonuses` ledger first (#3888). A failed claim counts nothing, and a claimed week whose award then fails stays uncounted,
 * like the streak-day XP: missing one is better than paying twice.
 */
const claimPerfectWeeks = async (headers: InternalConfigHeaders, weekEnds: string[]): Promise<number> => {
    const { brandVariation } = getBrandContext(headers as Record<string, any>);
    // The ledger's key has no brand: a brand that can't earn the achievement must not use up the week.
    if (!isAchievementClassEnabledForBrand('dailyStreak', brandVariation)) {
        return 0;
    }
    const userId = headers['x-userid'] || '';
    const claims = await Promise.all(weekEnds.map((weekEnd) => Store.dailyBonuses.claim({
        userId,
        brandVariation,
        source: 'perfect-week',
        sourceKey: weekEnd,
        tier: 'standard',
        rarity: 'common',
        bonusXp: 0,
    }).catch(swallow('perfect week claim', userId))));

    return claims.filter(Boolean).length;
};

/**
 * Turn walk events into achievement progress. Re-evaluation never double-awards: a completed
 * single-rung tier absorbs further progress as a no-op, the milestone ladder only receives
 * first-time milestones (see walkDailyStreakDays), and perfect weeks, whose tier has two rungs,
 * are claimed once per week. Fire-and-forget.
 */
export const awardDailyStreakAchievements = (headers: InternalConfigHeaders, events: IDailyStreakWalkEvents): void => {
    const userId = headers['x-userid'] || '';
    const award = (tier: string, progressCount: number, label: string) => createOrUpdateAchievement(headers, {
        achievementClass: 'dailyStreak',
        achievementTier: tier,
        progressCount,
    }).catch(swallow(`achievement ${label}`, userId));

    events.milestonesReached.forEach((milestone) => {
        const delta = milestoneDelta(milestone);
        if (delta > 0) {
            award('1_1', delta, `milestone:${milestone}`);
        }
    });
    if (events.perfectWeekEnds.length > 0) {
        claimPerfectWeeks(headers, events.perfectWeekEnds)
            .then((newWeeks) => (newWeeks > 0 ? award('1_2', newWeeks, 'perfect-week') : null))
            .catch(swallow('perfect week award', userId));
    }
    if (events.reachedConsecutivePerfectWeeks) {
        award('1_3', 1, 'perfect-week-x4');
    }
    if (events.comeback) {
        award('1_4', 1, 'comeback');
    }
    if (events.freezeSaved) {
        award('1_5', 1, 'freeze-saved');
    }
};

const loadActiveStreaks = async (userId: string): Promise<any[]> => (await Store.streaks.getByUserId(userId) || [])
    .filter((streak: any) => streak.isActive !== false);

/** The freezes the user's habits hold. `lending` says which of them a habit's own streak needs (#3859). */
const toFreezeSources = (
    streaks: any[],
    lending: Awaited<ReturnType<typeof loadFreezeLending>>,
    movedFreezes: IMovedFreeze[],
): IFreezeSource[] => (
    streaks
        .map((streak: any) => ({
            streakId: streak.id,
            habitGoalId: streak.habitGoalId,
            freezesRemaining: Math.max(0, (Number(streak.gracePeriodDays) || 0) - (Number(streak.graceDaysUsed) || 0)),
            currentStreak: Number(streak.currentStreak) || 0,
            createdAt: streak.createdAt || null,
            canLendFor: lending.get(streak.id),
            paidDates: new Set(movedFreezes.filter(({ streakId }) => streakId === streak.id).map(({ localDate }) => localDate)),
        }))
);

/**
 * The zone to read a weekly-quota habit's start day in, or null when no such habit started near
 * the evaluated weeks. The start day decides whether that week could reach its target at all, so
 * the UTC date is not close enough: Wednesday evening in Chicago is already Thursday there.
 */
const loadZoneForRecentStarts = async (userId: string, habits: IUserHabitCadence[], weekStart: string): Promise<string | null> => {
    const oldestThatMatters = Date.parse(addDays(weekStart, -1));
    const hasRecentStart = habits.some((habit) => habit.startedAt
        && getCadence(habit).kind === 'weeklyQuota'
        && new Date(habit.startedAt).getTime() >= oldestThatMatters);
    if (!hasRecentStart) {
        return null;
    }
    const [user] = await Store.users.getUserById(userId, ['id', 'settingsTimezone']);
    return resolveCheckinTimeZone(user?.settingsTimezone);
};

/**
 * Which local days in [fromDate, upTo] any of the user's active habits required — what separates
 * a rest day from a missed one in the walk.
 *
 * Two reads, both indexed and both scoped to this user. They are a real addition to a per-user
 * path that the scheduled pass runs for every user with a habit streak, and the cheaper option
 * was considered and rejected: the freeze pool is read from `habits.streaks`, which only has a
 * row once a habit has been checked in at least once, so joining cadence onto it would make a
 * habit the user started but never logged invisible — and a brand-new habit is exactly the one
 * whose cadence can make today required.
 *
 * Completions reach back to the Monday of `fromDate`'s week because a weekly quota's verdict on
 * a day depends on what was already done earlier that week, including before the walk begins.
 */
const loadRequiredDates = async (
    userId: string,
    fromDate: string,
    upTo: string,
): Promise<{ requiredDates: Set<string>; habits: IUserHabitCadence[] }> => {
    const weekStart = getWeekStart(fromDate);
    // Deliberately not caught. An empty cadence list reads as "nothing was required", which
    // writes every unfilled day to the append-only ledger as 'rest' — a transient read failure
    // would permanently excuse real misses. Failing the evaluation instead leaves the days
    // unevaluated for the next pass, the same as a failure of `getCompletedLocalDates`.
    const [habits, completions]: [IUserHabitCadence[], { habitGoalId: string; localDate: string }[]] = await Promise.all([
        Store.userHabits.getActiveCadencesByUser(userId),
        Store.habitCheckins.getCompletedHabitLocalDates(userId, weekStart, upTo),
    ]);

    const recentStartZone = await loadZoneForRecentStarts(userId, habits, weekStart);

    const requiredDates = computeRequiredDates({
        fromDate,
        upTo,
        completions,
        habits: habits.map((habit) => {
            const cadence = getCadence(habit);
            const startedOn = habit.startedAt ? new Date(habit.startedAt).toISOString().slice(0, 10) : null;
            const localStart = habit.startedAt && recentStartZone
                ? getLocalDate(recentStartZone, new Date(habit.startedAt))
                : startedOn;
            return {
                habitGoalId: habit.habitGoalId,
                cadence,
                startedOn,
                runStartedOn: habit.currentStreakStartDate || null,
                effectiveFrom: getRequiredFrom(cadence, getCadenceEffectiveFrom(habit), localStart),
                // A paused day is not required by this habit, so a day only paused habits would
                // have required is a rest day: no break, no freeze (utilities/habitPause.ts).
                pausedRanges: Array.isArray(habit.pausedRanges) ? habit.pausedRanges : [],
            };
        }),
    });
    return { requiredDates, habits };
};

const loadPriorWeekStatuses = async (userId: string, fromDate: string): Promise<Map<string, DailyStreakDayStatus>> => {
    const weekStart = getWeekStart(fromDate);
    const statuses = new Map<string, DailyStreakDayStatus>();
    if (weekStart === fromDate) {
        return statuses;
    }
    const rows = await Store.dailyStreakDays.getRange(userId, weekStart, addDays(fromDate, -1));
    rows.forEach((row) => statuses.set(row.localDate, row.status));
    return statuses;
};

/** The finalized streak length as of `date`: the ledger row's streakAfter, or 0 with no row. */
const streakAsOf = async (userId: string, date: string | null): Promise<number> => {
    if (!date) {
        return 0;
    }
    const [row] = await Store.dailyStreakDays.getRange(userId, date, date);
    return row ? row.streakAfter : 0;
};

/** How often a settlement is worked out again after another one for the same user got there first. */
const MAX_SETTLE_ATTEMPTS = 5;

/**
 * Work out a settlement and write it, again from fresh reads whenever another run changed the same
 * user's streak in between (#3853). A check-in, the daily pass and the app's own read can all settle
 * one user at once. `attempt` resolves to undefined when its write was refused.
 *
 * Throws when it keeps losing. The days then stay open for the next pass, like any failed read.
 */
const settleWithRetry = async <T>(userId: string, attempt: () => Promise<T | undefined>): Promise<T> => {
    for (let i = 0; i < MAX_SETTLE_ATTEMPTS; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        const result = await attempt();
        if (result !== undefined) {
            return result;
        }
    }
    throw new Error(`Daily streak for user ${userId} kept changing while it was being settled`);
};

const laterDate = (a: string | null, b: string | null): string | null => {
    if (!a) {
        return b;
    }
    if (!b) {
        return a;
    }
    return a > b ? a : b;
};

export interface IEvaluateDailyStreakResult {
    state: IDBUserDailyStreak;
    events: IDailyStreakWalkEvents | null;
    daysEvaluated: number;
}

const evaluateOnce = async (userId: string, upTo: string): Promise<IEvaluateDailyStreakResult | undefined> => {
    const state = await Store.userDailyStreaks.getOrCreate(userId);
    if (!isDateString(upTo)) {
        return { state, events: null, daysEvaluated: 0 };
    }

    const isBackfill = !state.lastEvaluatedDate;
    const fromDate = state.lastEvaluatedDate
        ? addDays(state.lastEvaluatedDate, 1)
        : await Store.habitCheckins.getEarliestCompletedLocalDate(userId);

    if (!fromDate || daysBetween(fromDate, upTo) < 0) {
        // Nothing new to finalize (already evaluated through upTo, or no check-ins yet).
        return { state, events: null, daysEvaluated: 0 };
    }

    const [upheldDates, streaks, priorWeekStatuses, startStreak, { requiredDates, habits }] = await Promise.all([
        Store.habitCheckins.getCompletedLocalDates(userId, fromDate, upTo),
        isBackfill ? Promise.resolve([]) : loadActiveStreaks(userId),
        loadPriorWeekStatuses(userId, fromDate),
        streakAsOf(userId, state.lastEvaluatedDate),
        loadRequiredDates(userId, fromDate, upTo),
    ]);

    // Read only when a freeze could be borrowed at all: a required day went by empty, and there is a
    // streak to save and a freeze to save it with.
    const mayBorrow = (startStreak > 0 || upheldDates.size > 0)
        && [...requiredDates].some((date) => !upheldDates.has(date));
    const lenders = mayBorrow
        ? streaks.filter((streak: any) => (Number(streak.gracePeriodDays) || 0) > (Number(streak.graceDaysUsed) || 0))
        : [];
    const [lending, movedFreezes] = await Promise.all([
        loadFreezeLending(lenders, habits, upTo),
        mayBorrow && streaks.length ? Store.dailyStreakDays.getMovedFreezes(userId, fromDate, upTo) : Promise.resolve([]),
    ]);
    const freezeSources = toFreezeSources(streaks, lending, movedFreezes);

    const walkState: IDailyStreakWalkState = {
        currentStreak: startStreak,
        longestStreak: state.longestStreak,
        consecutivePerfectWeeks: state.consecutivePerfectWeeks,
        lastResetFromStreak: state.lastResetFromStreak,
    };

    const result = walkDailyStreakDays({
        state: walkState,
        fromDate,
        upTo,
        upheldDates,
        requiredDates,
        freezeSources,
        priorWeekStatuses,
        allowFreezes: !isBackfill,
    });

    // `currentStreak` on the row is the live number the client shows. Today may already be
    // upheld (a live row past upTo): keep that unless the finalized range says the streak is
    // dead, in which case the live apply below will rebuild today from the finalized state.
    const liveTodayRow = state.lastUpheldDate && state.lastUpheldDate > upTo
        ? (await Store.dailyStreakDays.getRange(userId, state.lastUpheldDate, state.lastUpheldDate))[0]
        : undefined;
    const currentStreak = liveTodayRow ? result.state.currentStreak + 1 : result.state.currentStreak;
    const longestStreak = Math.max(result.state.longestStreak, currentStreak);

    const days = liveTodayRow && liveTodayRow.streakAfter !== currentStreak
        ? [...result.days, { ...liveTodayRow, streakAfter: currentStreak }]
        : result.days;

    const settled = await Store.dailyStreakDays.settle(userId, {
        basedOn: state,
        days,
        freezesBorrowed: result.freezesBorrowed,
        freezesReused: result.freezesReused,
        state: {
            currentStreak,
            longestStreak,
            consecutivePerfectWeeks: result.state.consecutivePerfectWeeks,
            lastResetFromStreak: result.state.lastResetFromStreak,
            lastEvaluatedDate: upTo,
            lastUpheldDate: laterDate(state.lastUpheldDate, result.events.lastUpheldDate),
        },
    });

    return settled && { state: settled, events: result.events, daysEvaluated: result.days.length };
};

/**
 * Finalize every local day from `lastEvaluatedDate + 1` through `upTo` (normally the user's
 * local yesterday). Idempotent: an already-evaluated range is skipped outright, and the walk
 * itself is a pure function of the check-ins plus the freeze pool.
 *
 * First contact (no `lastEvaluatedDate`) walks from the user's earliest completed local day in
 * backfill mode — gaps reset, no freezes are borrowed — so the one-time history pass cannot
 * drain the freezes the user needs for tomorrow.
 */
export const evaluateDailyStreak = async (
    userId: string,
    upTo: string,
    headers: InternalConfigHeaders = headersForDailyStreakUser(userId),
): Promise<IEvaluateDailyStreakResult> => {
    const result = await settleWithRetry(userId, () => evaluateOnce(userId, upTo));

    // Only the run that wrote the days awards for them.
    if (result.events) {
        awardDailyStreakAchievements(headers, result.events);
    }

    return result;
};

const applyLiveTodayOnce = async (
    userId: string,
    today: string,
): Promise<{ state: IDBUserDailyStreak; events: IDailyStreakWalkEvents | null } | undefined> => {
    const state = await Store.userDailyStreaks.getOrCreate(userId);
    if (state.lastUpheldDate === today) {
        return { state, events: null };
    }

    const completedToday = await Store.habitCheckins.countCompletedOnLocalDate(userId, today);
    if (completedToday === 0) {
        return { state, events: null };
    }

    if (state.lastEvaluatedDate && state.lastEvaluatedDate >= today) {
        // The scheduled pass finalized today, in a zone ahead of the user's, before it could see the
        // check-in. Writing over that day would leave its freeze spent, so re-open it and start again.
        // eslint-disable-next-line @typescript-eslint/no-use-before-define
        await rewindOnce(userId, today, state);
        return undefined;
    }

    const yesterday = addDays(today, -1);
    const [startStreak, priorWeekStatuses] = await Promise.all([
        streakAsOf(userId, yesterday),
        loadPriorWeekStatuses(userId, today),
    ]);

    const result = walkDailyStreakDays({
        state: {
            currentStreak: startStreak,
            longestStreak: state.longestStreak,
            consecutivePerfectWeeks: state.consecutivePerfectWeeks,
            lastResetFromStreak: state.lastResetFromStreak,
        },
        fromDate: today,
        upTo: today,
        upheldDates: new Set([today]),
        freezeSources: [],
        priorWeekStatuses,
    });

    const settled = await Store.dailyStreakDays.settle(userId, {
        basedOn: state,
        days: result.days,
        state: {
            currentStreak: result.state.currentStreak,
            longestStreak: result.state.longestStreak,
            lastResetFromStreak: result.state.lastResetFromStreak,
            lastUpheldDate: today,
        },
    });

    return settled && { state: settled, events: result.events };
};

/**
 * Credit today live, without finalizing it: once the user has a completed check-in with
 * `localDate = today`, write today's ledger row as upheld and bump the live streak so the
 * celebration (and the leaderboard chip) reflect it now rather than after the nightly pass.
 *
 * `lastEvaluatedDate` is left alone — the nightly walk re-derives today from the check-ins and
 * lands on the identical row (upsert), and the walk starts from the finalized streak at
 * `lastEvaluatedDate`, not from the live number, so today is never counted twice. Perfect-week
 * bookkeeping (`consecutivePerfectWeeks`) is also left to the finalizing walk for the same
 * reason; the celebration screen judges a perfect week from the ledger directly.
 */
export const applyLiveToday = async (
    userId: string,
    today: string,
    headers: InternalConfigHeaders = headersForDailyStreakUser(userId),
): Promise<IDBUserDailyStreak> => {
    const { state: applied, events } = await settleWithRetry(userId, () => applyLiveTodayOnce(userId, today));

    // Only the run that credited today awards for it.
    if (events) {
        // Milestone and comeback fire now; perfect-week events wait for the finalizing walk.
        awardDailyStreakAchievements(headers, {
            ...events,
            perfectWeekEnds: [],
            reachedConsecutivePerfectWeeks: false,
            freezeSaved: false,
        });
    }

    return applied;
};

/**
 * Rebuild `consecutivePerfectWeeks` from the ledger: count perfect Monday–Sunday weeks ending at
 * the last week that closed strictly before `beforeDate`, walking backwards until one is not.
 */
const recomputeConsecutivePerfectWeeks = async (userId: string, beforeDate: string): Promise<number> => {
    const lastClosedWeekEnd = addDays(getWeekStart(beforeDate), -1); // the Sunday before this week
    const rangeStart = addDays(lastClosedWeekEnd, -(7 * MAX_PERFECT_WEEK_LOOKBACK_WEEKS) + 1);
    const rows = await Store.dailyStreakDays.getRange(userId, rangeStart, lastClosedWeekEnd);
    const statuses = new Map<string, DailyStreakDayStatus>();
    rows.forEach((row) => statuses.set(row.localDate, row.status));

    let count = 0;
    for (
        let weekEnd = lastClosedWeekEnd;
        daysBetween(rangeStart, weekEnd) >= 6 && isWeekPerfectThrough(weekEnd, statuses);
        weekEnd = addDays(weekEnd, -7)
    ) {
        count += 1;
    }
    return count;
};

/** Re-open from `fromDate` as judged on `state`. Undefined, with nothing written, if that changed. */
const rewindOnce = async (
    userId: string,
    fromDate: string,
    state: IDBUserDailyStreak,
): Promise<IDBUserDailyStreak | undefined> => {
    const reopened = await Store.dailyStreakDays.getOnOrAfter(userId, fromDate);
    const [previous, previousUpheld, consecutivePerfectWeeks] = await Promise.all([
        Store.dailyStreakDays.getLatestBefore(userId, fromDate),
        Store.dailyStreakDays.getLatestUpheldBefore(userId, fromDate),
        reopened.some((row: IDailyStreakDay) => isWeekEnd(row.localDate))
            ? recomputeConsecutivePerfectWeeks(userId, fromDate)
            : Promise.resolve(state.consecutivePerfectWeeks),
    ]);

    return Store.dailyStreakDays.settle(userId, {
        basedOn: state,
        reopenFrom: fromDate,
        state: {
            currentStreak: previous ? previous.streakAfter : 0,
            lastUpheldDate: previousUpheld ? previousUpheld.localDate : null,
            lastEvaluatedDate: state.lastEvaluatedDate && state.lastEvaluatedDate >= fromDate
                ? addDays(fromDate, -1)
                : state.lastEvaluatedDate,
            consecutivePerfectWeeks,
        },
    });
};

/**
 * Re-open every day from `fromDate` on: delete those ledger rows, refund any freeze they
 * borrowed, and roll the state back to the day before, so the next evaluation re-derives them
 * from the check-ins as they now stand. This is the only path that touches an already-
 * finalized day, and it is how a backdated check-in that fills a frozen day refunds the freeze
 * (the re-walk finds the day upheld and borrows nothing) and how deleting the only check-in for
 * a day re-opens it.
 */
export const rewindDailyStreak = async (userId: string, fromDate: string): Promise<void> => {
    await settleWithRetry(userId, async () => rewindOnce(userId, fromDate, await Store.userDailyStreaks.getOrCreate(userId)));
};

/** Evaluate through yesterday, then credit today live if it is already upheld. */
export const syncDailyStreak = async (
    userId: string,
    today: string,
    headers?: InternalConfigHeaders,
): Promise<IDBUserDailyStreak> => {
    await evaluateDailyStreak(userId, addDays(today, -1), headers);
    return applyLiveToday(userId, today, headers);
};

export interface ICheckinDailyStreakArgs {
    userId: string;
    /** The check-in's local day, already resolved by the caller. */
    localDate: string;
    /** The user's local today. */
    today: string;
    headers: InternalConfigHeaders;
}

/**
 * Pay the fixed XP for upholding a day, once per local day. Which check-in is the first of its day
 * is read from the rows, and an undo takes a row away, so the payment is claimed in the
 * `habits.daily_bonuses` ledger first (#3732). Never throws: the check-in has already committed.
 */
const awardStreakDayXp = async (userId: string, localDate: string, headers: InternalConfigHeaders): Promise<void> => {
    try {
        const { brandVariation } = getBrandContext(headers as Record<string, any>);
        const claimed = await Store.dailyBonuses.claim({
            userId,
            brandVariation,
            source: 'streak-day',
            sourceKey: localDate,
            tier: 'standard',
            rarity: 'common',
            bonusXp: DAILY_STREAK_BONUS_XP,
        });
        if (claimed) {
            awardLeaderboardPoints(headers, DAILY_STREAK_BONUS_XP, `daily-streak-day:${localDate}`);
        }
    } catch (err: any) {
        swallow('streak day XP', userId)(err);
    }
};

/**
 * Hook for a completed check-in. Today and yesterday move the daily streak; anything older
 * counts for the habit only. Yesterday goes through the rewind so a day the nightly pass
 * already froze or missed is re-derived (and its freeze refunded).
 *
 * The per-day XP bonus is awarded here, once per local day, when this check-in is the first
 * completed one on that day — the count includes the row just written, so "== 1" is exact.
 */
export const onCheckinCompleted = async ({
    userId, localDate, today, headers, isRedo = false,
}: ICheckinDailyStreakArgs & {
    /** The same check-in was made and undone before: its day is credited, not paid a second time. */
    isRedo?: boolean;
}): Promise<IDBUserDailyStreak | null> => {
    const yesterday = addDays(today, -1);
    if (localDate !== today && localDate !== yesterday) {
        return null;
    }

    const [completedOnDay, existing] = await Promise.all([
        Store.habitCheckins.countCompletedOnLocalDate(userId, localDate),
        Store.userDailyStreaks.getOrCreate(userId),
    ]);
    const isFirstForDay = completedOnDay === 1 && !isRedo;

    // A day the evaluator has already finalized must be re-opened, not overwritten: the live
    // apply would upsert it as upheld but leave a borrowed freeze spent and a reset's
    // bookkeeping in place. That is always yesterday's case, and it is today's whenever the
    // scheduled pass judged this user's day in a zone ahead of their real one (no saved
    // `settingsTimezone`, device west of the America/Chicago fallback).
    const isFinalized = !!existing.lastEvaluatedDate && existing.lastEvaluatedDate >= localDate;
    if (localDate === yesterday || isFinalized) {
        await rewindDailyStreak(userId, localDate);
    }
    const state = await syncDailyStreak(userId, today, headers);

    if (isFirstForDay && DAILY_STREAK_BONUS_XP > 0) {
        await awardStreakDayXp(userId, localDate, headers);
    }
    if (isFirstForDay) {
        // Awaited so the check-in response's celebration can reveal it. Never throws.
        // `existing.lastUpheldDate` is the streak as it stood before this check-in, which is
        // what tells a comeback (days since the last upheld day) from an ordinary day. A
        // backdated check-in that fills yesterday is judged against the same reading.
        const previousUpheldDate = existing.lastUpheldDate && existing.lastUpheldDate < localDate
            ? existing.lastUpheldDate
            : null;
        await awardDailyBonus(userId, localDate, state, headers, previousUpheldDate);
    }

    return state;
};

/**
 * Hook for a deleted check-in: if it was the only completed check-in on a day the streak still
 * cares about (today or yesterday), re-open that day.
 */
export const onCheckinDeleted = async ({
    userId, localDate, today, headers,
}: ICheckinDailyStreakArgs): Promise<void> => {
    const yesterday = addDays(today, -1);
    if (localDate !== today && localDate !== yesterday) {
        return;
    }
    const remaining = await Store.habitCheckins.countCompletedOnLocalDate(userId, localDate);
    if (remaining > 0) {
        return;
    }
    await rewindDailyStreak(userId, localDate);
    await syncDailyStreak(userId, today, headers);
};

// ---------------------------------------------------------------------------------------------
// Read model
// ---------------------------------------------------------------------------------------------

export type WeekDayStatus = DailyStreakDayStatus | 'future' | 'pending';

export interface IWeekDay {
    date: string;
    /** 0 = Monday … 6 = Sunday. */
    dow: number;
    status: WeekDayStatus;
    isToday: boolean;
}

export interface IPendingCelebration {
    kind: 'day' | 'milestone';
    streak: number;
    isPerfectWeek: boolean;
    isNewLongest: boolean;
    /**
     * The day's bonus, already paid at check-in, for the celebration to reveal. Null when there
     * is none (off, not Friends with Habits, or the read failed) — the celebration still shows.
     */
    dailyBonus?: IDailyBonusView | null;
}

export interface IDailyStreakView {
    currentStreak: number;
    longestStreak: number;
    today: string;
    week: IWeekDay[];
    pendingCelebration: IPendingCelebration | null;
}

export interface IDailyStreakSummary extends IDailyStreakView {
    timeZone: string;
    pendingPlacements: IPendingPlacement[];
    /**
     * Whether today, left as it is, finalizes as a miss — see `isDailyStreakAtStakeToday`. Read by
     * the Friends with Habits home-screen streak widget. False, never an error, when the cadence
     * read fails: the widget then simply does not warn.
     */
    isAtStakeToday: boolean;
}

export const buildWeek = (today: string, rows: IDailyStreakDay[]): IWeekDay[] => {
    const byDate = new Map<string, DailyStreakDayStatus>();
    rows.forEach((row) => byDate.set(row.localDate, row.status));
    const weekStart = getWeekStart(today);

    return Array.from({ length: 7 }, (_, dow) => {
        const date = addDays(weekStart, dow);
        let status: WeekDayStatus;
        if (date > today) {
            status = 'future';
        } else if (byDate.has(date)) {
            status = byDate.get(date) as DailyStreakDayStatus;
        } else {
            status = date === today ? 'pending' : 'missed';
        }
        return {
            date, dow, status, isToday: date === today,
        };
    });
};

/**
 * Whether the server owes the client a celebration right now. Server-decided; the client never
 * infers it: last upheld day is today AND today has not been celebrated yet.
 */
export const getPendingCelebration = (state: IDBUserDailyStreak, today: string, week: IWeekDay[]): IPendingCelebration | null => {
    if (state.lastUpheldDate !== today || state.lastCelebratedDate === today) {
        return null;
    }
    const statuses = new Map<string, WeekDayStatus>(week.map((day) => [day.date, day.status]));
    return {
        kind: isDailyStreakMilestone(state.currentStreak) ? 'milestone' : 'day',
        streak: state.currentStreak,
        isPerfectWeek: isWeekEnd(today) && isWeekPerfectThrough(today, statuses),
        isNewLongest: state.currentStreak > 1 && state.currentStreak === state.longestStreak,
    };
};

/**
 * The streak the client renders: the numbers, this week's strip, and whether a celebration is
 * owed. Reads only — call `syncDailyStreak` first when the state may be stale.
 */
export const getDailyStreakView = async (
    userId: string,
    today: string,
    state?: IDBUserDailyStreak,
): Promise<IDailyStreakView> => {
    const resolvedState = state || await Store.userDailyStreaks.getOrCreate(userId);
    const rows = await Store.dailyStreakDays.getRange(userId, getWeekStart(today), getWeekEnd(today));
    const week = buildWeek(today, rows);
    const pendingCelebration = getPendingCelebration(resolvedState, today, week);

    return {
        currentStreak: resolvedState.currentStreak,
        longestStreak: resolvedState.longestStreak,
        today,
        week,
        pendingCelebration: pendingCelebration
            ? { ...pendingCelebration, dailyBonus: await getDailyBonusForDay(userId, today) }
            : null,
    };
};

/**
 * Whether the user's daily streak is at stake today (`isDailyStreakAtStakeToday`), with today's
 * requirement decided by the evaluator's own `loadRequiredDates` so the answer cannot drift from
 * the verdict tonight's pass will write. Skips the cadence read when the answer is already no.
 */
export const getIsAtStakeToday = async (userId: string, view: IDailyStreakView): Promise<boolean> => {
    const todayStatus = view.week.find((day) => day.isToday)?.status;
    if (view.currentStreak <= 0 || todayStatus === 'upheld') {
        return false;
    }
    const { requiredDates } = await loadRequiredDates(userId, view.today, view.today);
    return isDailyStreakAtStakeToday({
        currentStreak: view.currentStreak,
        todayStatus,
        isTodayRequired: requiredDates.has(view.today),
    });
};

export const getDailyStreakSummary = async (
    userId: string,
    headers: InternalConfigHeaders,
    { settingsTimezone, deviceTimezone, brand }: { settingsTimezone: unknown; deviceTimezone?: unknown; brand: string },
    now: Date = new Date(),
): Promise<IDailyStreakSummary> => {
    const timeZone = resolveCheckinTimeZone(settingsTimezone, deviceTimezone);
    const today = getLocalDate(timeZone, now);

    const state = await syncDailyStreak(userId, today, headers);
    const [view, pendingPlacements] = await Promise.all([
        getDailyStreakView(userId, today, state),
        getPendingPlacementsForUser(brand as any, userId, now).catch((err) => {
            swallow('pending placements', userId)(err);
            return [] as IPendingPlacement[];
        }),
    ]);

    // Best-effort, like the placements: `loadRequiredDates` deliberately throws on a failed read
    // (the evaluator must not mistake it for a rest day), but here a failure only costs a warning.
    const isAtStakeToday = await getIsAtStakeToday(userId, view).catch((err) => {
        swallow('at-stake read', userId)(err);
        return false;
    });

    return {
        ...view, timeZone, pendingPlacements, isAtStakeToday,
    };
};

export interface IDailyStreakCalendar {
    /** YYYY-MM — the month actually returned (junk or a future month resolves to today's). */
    month: string;
    today: string;
    timeZone: string;
    currentStreak: number;
    longestStreak: number;
    days: IStreakCalendarDay[];
    /** Ledger days in this month a freeze covered. */
    freezesUsedThisMonth: number;
    /** The live freeze pool — not as of `month`; the pool has no history. */
    freezes: IStreakCalendarFreezes;
    /** Whether any ledger row predates this month, i.e. whether "previous month" has anything to show. */
    hasPreviousMonth: boolean;
}

/**
 * One month of the daily streak ledger, for the streak detail screen. Syncs first (exactly as
 * the summary does) so today and the current numbers are right for a user the scheduled pass
 * has not reached yet.
 */
export const getDailyStreakCalendar = async (
    userId: string,
    headers: InternalConfigHeaders,
    { settingsTimezone, deviceTimezone, month: requestedMonth }: { settingsTimezone: unknown; deviceTimezone?: unknown; month?: unknown },
    now: Date = new Date(),
): Promise<IDailyStreakCalendar> => {
    const timeZone = resolveCheckinTimeZone(settingsTimezone, deviceTimezone);
    const today = getLocalDate(timeZone, now);
    const month = resolveRequestedMonth(requestedMonth, today);
    const { start, end } = getMonthBounds(month);

    const state = await syncDailyStreak(userId, today, headers);
    const [rows, earlier, streaks] = await Promise.all([
        Store.dailyStreakDays.getRange(userId, start, end < today ? end : today),
        Store.dailyStreakDays.getLatestBefore(userId, start),
        Store.streaks.getByUserId(userId),
    ]);
    const days = buildMonthDays(month, today, rows);

    return {
        month,
        today,
        timeZone,
        currentStreak: state.currentStreak,
        longestStreak: state.longestStreak,
        days,
        freezesUsedThisMonth: countFrozenDays(days),
        freezes: summarizeFreezes(streaks || []),
        hasPreviousMonth: !!earlier,
    };
};

export interface IEvaluateAllCounters {
    usersEvaluated: number;
    daysEvaluated: number;
    errors: number;
}

/**
 * The scheduled pass: finalize yesterday (in each user's own zone) for every user with a habit
 * streak, so leaderboard chips, achievements and celebrations stay current for people who do
 * not open the app. Safe to run at any cadence — hourly covers "03:00 in every timezone" without
 * bucketing, since evaluating through yesterday is a no-op once done.
 */
export const evaluateAllDailyStreaks = async (now: Date = new Date()): Promise<IEvaluateAllCounters> => {
    const counters: IEvaluateAllCounters = { usersEvaluated: 0, daysEvaluated: 0, errors: 0 };
    let afterUserId: string | undefined;

    // eslint-disable-next-line no-constant-condition
    while (true) {
        // eslint-disable-next-line no-await-in-loop
        const targets = await Store.userDailyStreaks.getEvaluationTargets(EVALUATE_ALL_PAGE_SIZE, afterUserId);
        if (!targets.length) {
            break;
        }
        // eslint-disable-next-line no-await-in-loop
        await Promise.all(targets.map(async (target) => {
            const timeZone = resolveCheckinTimeZone(target.settingsTimezone);
            const yesterday = addDays(getLocalDate(timeZone, now), -1);
            try {
                const result = await evaluateDailyStreak(target.userId, yesterday);
                counters.usersEvaluated += 1;
                counters.daysEvaluated += result.daysEvaluated;
            } catch (err: any) {
                counters.errors += 1;
                swallow('scheduled evaluation', target.userId)(err);
            }
        }));
        afterUserId = targets[targets.length - 1].userId;
    }

    return counters;
};
