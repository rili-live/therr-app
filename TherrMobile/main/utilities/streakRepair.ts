import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { readApiError } from './apiErrorMessage';

/**
 * Streak Shield repair (a Plus perk): a broken streak can be restored once, within
 * 48 hours of the check-in that reset it (`POST /habits/streaks/:id/repair`).
 *
 * The server reports the break on the check-in response as `streakBroken`
 * (`{ streakId, streakBefore, repairableUntil }`). Losing a run is the moment the
 * perk is worth something, so the dashboard keeps the offer up until it is used,
 * dismissed or expires — persisted, because the paywall round trip and an app
 * restart both happen inside the window.
 *
 * A server that predates `streakBroken` sends nothing, which reads as "no break".
 *
 * The stored offer carries the id of the account whose streak broke, because it outlives a logout
 * (like the check-in queue, #3330). Without an owner the next account to sign in on the device saw
 * someone else's habit, and could buy Plus for a repair the server then refuses (403).
 */

/** Below this, a lost run is not worth an ask: a 1–2 day streak is a fresh start. */
export const MIN_REPAIR_OFFER_STREAK = 3;

export const PENDING_STREAK_REPAIR_STORAGE_KEY = 'habitsPendingStreakRepair';

export interface IPendingStreakRepair {
    /** The account whose streak broke. Only that account is ever shown the offer. */
    userId: string;
    streakId: string;
    streakBefore: number;
    /** ISO timestamp; the server refuses the repair after it. */
    repairableUntil: string;
    habitName?: string;
}

const isUsable = (repair: IPendingStreakRepair | null | undefined, now: number): repair is IPendingStreakRepair => !!repair
    && typeof repair.streakId === 'string'
    && !!repair.streakId
    && !!repair.userId
    && Number(repair.streakBefore) >= MIN_REPAIR_OFFER_STREAK
    && new Date(repair.repairableUntil).getTime() > now;

/** The repair offer a check-in response carries, or null when there is none worth making. */
export const readStreakBroken = (
    checkin: any,
    userId: string | null | undefined,
    habitName?: string,
    now: number = Date.now(),
): IPendingStreakRepair | null => {
    const broken = checkin?.streakBroken;
    const candidate = broken && userId ? {
        userId,
        streakId: broken.streakId,
        streakBefore: Number(broken.streakBefore),
        repairableUntil: broken.repairableUntil,
        habitName,
    } : null;

    return isUsable(candidate, now) ? candidate : null;
};

/** Whole hours left to repair, at least 1 while the window is open. */
export const getRepairHoursLeft = (repair: IPendingStreakRepair, now: number = Date.now()): number => Math.max(
    1,
    Math.floor((new Date(repair.repairableUntil).getTime() - now) / (60 * 60 * 1000)),
);

export const savePendingStreakRepair = (repair: IPendingStreakRepair): Promise<void> => AsyncStorage
    .setItem(PENDING_STREAK_REPAIR_STORAGE_KEY, JSON.stringify(repair));

export const clearPendingStreakRepair = (): Promise<void> => AsyncStorage
    .removeItem(PENDING_STREAK_REPAIR_STORAGE_KEY);

/**
 * The signed-in user's stored offer while it can still be used; an expired or unreadable one is
 * dropped. Another account's offer reads as none but stays stored, so its owner still finds it.
 */
export const loadPendingStreakRepair = async (
    userId: string | null | undefined,
    now: number = Date.now(),
): Promise<IPendingStreakRepair | null> => {
    try {
        const raw = await AsyncStorage.getItem(PENDING_STREAK_REPAIR_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (isUsable(parsed, now)) {
            return parsed.userId === userId ? parsed : null;
        }
        if (raw) {
            await clearPendingStreakRepair();
        }
    } catch {
        // Storage is a convenience here; an unreadable value just means no offer.
    }
    return null;
};

/**
 * Not in therr-react's StreaksService yet; kept local so the niche app can ship it
 * without a shared-library release. Resolves with the restored streak, including
 * `restoredFrom`. 402 for a free account, 409 when there is nothing left to repair.
 */
export const requestStreakRepair = (streakId: string) => axios({
    method: 'post',
    url: `/users-service/habits/streaks/${streakId}/repair`,
}).then((response) => response.data);

/** A 409 means the break is gone (repaired elsewhere, or out of the window): stop offering it. */
export const isNothingToRepairError = (err: any): boolean => {
    const { status, body } = readApiError(err);
    return status === 409 || body?.error === 'nothing-to-repair';
};

/**
 * For check-in surfaces other than the dashboard (habit detail, check-in detail, a
 * push quick action): store the offer so the dashboard shows it when it next gains
 * focus. Never throws — a check-in's success path must not fail on it.
 */
export const rememberStreakBroken = (checkin: any, userId: string | null | undefined, habitName?: string): void => {
    const repair = readStreakBroken(checkin, userId, habitName);
    if (repair) {
        savePendingStreakRepair(repair).catch(() => null);
    }
};
