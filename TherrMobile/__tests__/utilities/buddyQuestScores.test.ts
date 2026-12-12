// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect, beforeEach } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getQuestRecords, MAX_QUEST_RECORDS, recordQuestWin } from '../../main/utilities/buddyQuestScores';

/** Buddy Quest's local high scores: best first, capped, per user, and never a crash. */

const win = (score: number, durationMs = 60000) => ({
    score, durationMs, enemiesDefeated: 1, at: '2026-12-12T00:00:00.000Z',
});

beforeEach(async () => {
    await AsyncStorage.clear();
});

describe('buddyQuestScores', () => {
    it('keeps the best wins first, capped, and counts every win', async () => {
        const scores = [900, 2400, 1500, 600, 3000, 1200, 1800];
        let lastIsNewBest = false;
        for (const score of scores) {
            lastIsNewBest = (await recordQuestWin('user-1', win(score))).isNewBest;
        }
        const records = await getQuestRecords('user-1');
        expect(records.wins).toBe(scores.length);
        expect(records.top.map((record) => record.score)).toEqual([3000, 2400, 1800, 1500, 1200]);
        expect(records.top).toHaveLength(MAX_QUEST_RECORDS);
        expect(lastIsNewBest).toBe(false);
    });

    it('calls the first win and only a higher score a new best', async () => {
        expect((await recordQuestWin('user-1', win(1000))).isNewBest).toBe(true);
        expect((await recordQuestWin('user-1', win(1000))).isNewBest).toBe(false);
        expect((await recordQuestWin('user-1', win(1001))).isNewBest).toBe(true);
    });

    it('keeps each account\'s records apart', async () => {
        await recordQuestWin('user-1', win(2000));
        expect((await getQuestRecords('user-2')).top).toEqual([]);
    });

    it('shows no records, rather than failing, when storage holds junk', async () => {
        await AsyncStorage.setItem('therr:habitBuddy:questRecords:user-1', '{not json');
        expect(await getQuestRecords('user-1')).toEqual({ top: [], wins: 0 });
        await AsyncStorage.setItem('therr:habitBuddy:questRecords:user-1', JSON.stringify({ top: [{ score: 'lots' }, win(700)], wins: -3 }));
        expect(await getQuestRecords('user-1')).toEqual({ top: [win(700)], wins: 0 });
    });

    it('needs a user to keep anything', async () => {
        expect((await recordQuestWin(null, win(500))).records.wins).toBe(1);
        expect(await getQuestRecords(null)).toEqual({ top: [], wins: 0 });
    });
});
