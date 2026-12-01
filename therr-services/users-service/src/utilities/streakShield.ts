import { hasHabitsPremiumEntitlement } from 'therr-js-utilities/constants';
import { MAX_GRACE_PERIOD_DAYS } from './streakHelpers';

/**
 * Streak Shield — the Plus perk tied to what users actually care about, their
 * streak (#3276). Pure rules; the check-in handler and the repair endpoint apply them.
 *
 *   - Bigger pool: a Plus account's habit can hold up to PLUS_MAX_GRACE_PERIOD_DAYS
 *     freezes instead of MAX_GRACE_PERIOD_DAYS (3).
 *   - Weekly refill: one freeze back every SHIELD_REFILL_INTERVAL_MS, applied lazily
 *     at the next check-in (before any freeze is spent) and stamped in
 *     `habits.streaks."shieldRefilledAt"` so it can never be granted twice in a week.
 *   - Repair: once per break, within STREAK_REPAIR_WINDOW_MS of the reset, put the
 *     streak back to what it was plus anything rebuilt since.
 *
 * "Plus" here means `hasHabitsPremiumEntitlement`, so a Founder Pass holder gets the
 * perk too — the founder page promises every premium feature we add.
 */

export const PLUS_MAX_GRACE_PERIOD_DAYS = 5;
export const SHIELD_REFILL_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
export const STREAK_REPAIR_WINDOW_MS = 48 * 60 * 60 * 1000;
export const STREAK_REPAIRED_EVENT = 'repaired';

export const getMaxFreezes = (isPlus: boolean): number => (isPlus ? PLUS_MAX_GRACE_PERIOD_DAYS : MAX_GRACE_PERIOD_DAYS);

/**
 * Cheap pre-filter from the gateway's `x-user-access-levels` (the JWT's levels). A
 * free account is never read from the DB for the shield; a likely-Plus one is
 * confirmed from the DB, so a stale token after a lapse grants nothing.
 */
export const mayBePlus = (headerAccessLevels: string[] | undefined): boolean => hasHabitsPremiumEntitlement(headerAccessLevels || []);

interface IShieldStreak {
    gracePeriodDays?: number | null;
    graceDaysUsed?: number | null;
    shieldRefilledAt?: Date | string | null;
}

/**
 * The write the weekly refill makes, or null when nothing is due.
 *
 * Gives back a spent freeze first (graceDaysUsed − 1); with none spent, grows the
 * pool by one up to the Plus cap. A pool already full is not stamped, so the refill
 * is waiting the moment a freeze is spent.
 */
export const planShieldRefill = (
    streak: IShieldStreak,
    now: number,
): { graceDaysUsed?: number; gracePeriodDays?: number; shieldRefilledAt: Date } | null => {
    const last = streak.shieldRefilledAt ? new Date(streak.shieldRefilledAt).getTime() : null;
    if (last !== null && !Number.isNaN(last) && now - last < SHIELD_REFILL_INTERVAL_MS) {
        return null;
    }

    const pool = Number(streak.gracePeriodDays) || 0;
    const used = Number(streak.graceDaysUsed) || 0;
    const stampedAt = new Date(now);

    if (used > 0) {
        return { graceDaysUsed: used - 1, shieldRefilledAt: stampedAt };
    }
    if (pool < PLUS_MAX_GRACE_PERIOD_DAYS) {
        return { gracePeriodDays: pool + 1, shieldRefilledAt: stampedAt };
    }
    return null;
};

interface IHistoryRow {
    eventType: string;
    streakBefore: number;
    createdAt: Date | string;
}

/**
 * The break a repair would undo: the most recent `missed` event, if it happened
 * within the window and no repair has been recorded since. Null otherwise.
 * `history` may be in any order.
 */
export const findRepairableBreak = <T extends IHistoryRow>(history: T[], now: number): T | null => {
    const byNewest = [...history].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const latestMiss = byNewest.find((row) => row.eventType === 'missed');
    if (!latestMiss || !(Number(latestMiss.streakBefore) > 0)) {
        return null;
    }

    const missedAt = new Date(latestMiss.createdAt).getTime();
    if (now - missedAt > STREAK_REPAIR_WINDOW_MS) {
        return null;
    }

    const repairedSince = byNewest.some((row) => row.eventType === STREAK_REPAIRED_EVENT
        && new Date(row.createdAt).getTime() >= missedAt);

    return repairedSince ? null : latestMiss;
};

/** The streak a repair restores: the run that broke, plus whatever was rebuilt since. */
export const getRepairedStreak = (streakBefore: number, currentStreak: number): number => (Number(streakBefore) || 0)
    + (Number(currentStreak) || 0);
