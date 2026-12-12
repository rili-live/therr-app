// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect, beforeEach, jest } from '@jest/globals';
import { getAnalytics, logEvent } from '@react-native-firebase/analytics';
import { logQuestStarted, logQuestWon } from '../../main/utilities/buddyQuestAnalytics';

jest.mock('@react-native-firebase/analytics', () => ({
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

const logged = logEvent as unknown as jest.Mock<any>;
const analytics = getAnalytics as unknown as jest.Mock<any>;

/** Buddy Quest's play logging: two GA4 events, and never an error thrown into the game. */
describe('buddyQuestAnalytics', () => {
    beforeEach(() => {
        logged.mockReset();
        logged.mockImplementation(() => Promise.resolve());
        analytics.mockReset();
        analytics.mockImplementation(() => ({}));
    });

    it('logs a start with where it came from', () => {
        logQuestStarted({ source: 'try_again', biome: 'frost', buddyStage: 'hatchling' });
        expect(logged).toHaveBeenCalledWith({}, 'buddy_quest_start', { source: 'try_again', biome: 'frost', buddy_stage: 'hatchling' });
    });

    it('logs a win in whole seconds', () => {
        logQuestWon({
            score: 2200, durationMs: 70500, enemiesDefeated: 3, heartsLeft: 2, biome: 'autumn', buddyStage: 'egg',
        });
        expect(logged).toHaveBeenCalledWith({}, 'buddy_quest_win', {
            score: 2200, duration_seconds: 71, enemies_defeated: 3, hearts_left: 2, biome: 'autumn', buddy_stage: 'egg',
        });
    });

    it('swallows a rejected log and a missing native module', async () => {
        const consoleLog = jest.spyOn(console, 'log').mockImplementation(() => undefined);
        logged.mockImplementation(() => Promise.reject(new Error('offline')));
        expect(() => logQuestStarted({ source: 'ready', biome: 'meadow', buddyStage: 'egg' })).not.toThrow();
        await Promise.resolve();

        analytics.mockImplementation(() => { throw new Error('native module missing'); });
        expect(() => logQuestStarted({ source: 'ready', biome: 'meadow', buddyStage: 'egg' })).not.toThrow();
        expect(consoleLog).toHaveBeenCalledTimes(2);
        consoleLog.mockRestore();
    });
});
