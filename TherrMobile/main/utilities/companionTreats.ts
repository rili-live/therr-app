import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * How many treats this device has given the habit buddy, per user. Purely for fun — it is
 * shown on the Habit Buddy screen and never affects growth (growth is derived from
 * achievements and account age; see companionGrowth.ts). Kept on the device only, and every
 * read and write is best-effort: a storage failure shows 0 and never breaks the screen.
 */

const storageKey = (userId: string) => `therr:habitBuddy:treatsGiven:${userId}`;

const parseCount = (raw: string | null): number => {
    const parsed = Number.parseInt(raw || '0', 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

export const getTreatsGiven = async (userId: string | undefined | null): Promise<number> => {
    if (!userId) return 0;
    try {
        return parseCount(await AsyncStorage.getItem(storageKey(userId)));
    } catch {
        return 0;
    }
};

/** Records `count` as the new total. Fire-and-forget; failures are swallowed. */
export const saveTreatsGiven = async (userId: string | undefined | null, count: number): Promise<void> => {
    if (!userId) return;
    try {
        await AsyncStorage.setItem(storageKey(userId), String(Math.max(0, Math.floor(count))));
    } catch {
        // A lost count is harmless — it is a toy.
    }
};
