import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Buddy Quest high scores, per user, kept on this device only — just for fun, like the treat
 * counter (companionTreats.ts). The bonus point a win earns is the server's business
 * (POST /habits/buddy-quest/me/completed); nothing here affects it.
 *
 * Every read and write is best-effort: a storage failure shows no records and never breaks the
 * game.
 */

export const MAX_QUEST_RECORDS = 5;

export interface IQuestRecord {
    score: number;
    durationMs: number;
    enemiesDefeated: number;
    /** ISO timestamp of the win. */
    at: string;
}

export interface IQuestRecords {
    /** Best wins, highest score first. */
    top: IQuestRecord[];
    wins: number;
}

const EMPTY: IQuestRecords = { top: [], wins: 0 };

const storageKey = (userId: string) => `therr:habitBuddy:questRecords:${userId}`;

const isRecord = (value: any): value is IQuestRecord => !!value
    && Number.isFinite(value.score)
    && Number.isFinite(value.durationMs)
    && Number.isFinite(value.enemiesDefeated)
    && typeof value.at === 'string';

const byScoreThenSpeed = (a: IQuestRecord, b: IQuestRecord) => (b.score - a.score) || (a.durationMs - b.durationMs);

const parseRecords = (raw: string | null): IQuestRecords => {
    try {
        const parsed = JSON.parse(raw || 'null');
        if (!parsed || !Array.isArray(parsed.top)) return EMPTY;
        return {
            top: parsed.top.filter(isRecord).sort(byScoreThenSpeed).slice(0, MAX_QUEST_RECORDS),
            wins: Number.isFinite(parsed.wins) && parsed.wins > 0 ? Math.floor(parsed.wins) : 0,
        };
    } catch {
        return EMPTY;
    }
};

export const getQuestRecords = async (userId: string | undefined | null): Promise<IQuestRecords> => {
    if (!userId) return EMPTY;
    try {
        return parseRecords(await AsyncStorage.getItem(storageKey(userId)));
    } catch {
        return EMPTY;
    }
};

export interface IRecordedWin {
    records: IQuestRecords;
    /** True when this win beat every earlier one. */
    isNewBest: boolean;
}

/** Add a win to the records. Resolves with the new records even if saving them failed. */
export const recordQuestWin = async (userId: string | undefined | null, win: IQuestRecord): Promise<IRecordedWin> => {
    const previous = await getQuestRecords(userId);
    const previousBest = previous.top[0]?.score ?? -1;
    const records: IQuestRecords = {
        top: [...previous.top, win].sort(byScoreThenSpeed).slice(0, MAX_QUEST_RECORDS),
        wins: previous.wins + 1,
    };
    if (userId) {
        try {
            await AsyncStorage.setItem(storageKey(userId), JSON.stringify(records));
        } catch {
            // A lost record is harmless — it is a game.
        }
    }
    return { records, isNewBest: win.score > previousBest };
};
