import { getAnalytics, logEvent } from '@react-native-firebase/analytics';

/**
 * Buddy Quest play logging, to Firebase Analytics (GA4).
 *
 * Two events, so the game can be judged on whether it brings people back rather than on
 * whether anyone taps it once:
 *
 *   - `buddy_quest_start` — every run begun: the first from the ready card, and every replay
 *     (a new map from pause, "Play again", "Try again").
 *   - `buddy_quest_win` — every run won, whether or not it paid today's bonus point.
 *
 * Starts never reach the server, which is why this lives on the device. Wins are also logged
 * by users-service ("Buddy quest completed" span) when the bonus request lands, but only this
 * event counts a win whose request failed.
 *
 * In GA4, a cohort exploration with `buddy_quest_start` as the inclusion criterion, compared
 * against everyone else, gives week-2 retention for players vs non-players. Parameters show in
 * reports only once registered as custom dimensions / metrics.
 *
 * Best-effort: a failed log is printed and dropped, never thrown into the game.
 */

export type QuestStartSource = 'ready' | 'new_map' | 'play_again' | 'try_again';

interface IQuestStartLog {
    source: QuestStartSource;
    biome: string;
    /** The buddy's growth stage id (egg, hatchling, …). */
    buddyStage: string;
}

interface IQuestWinLog {
    score: number;
    durationMs: number;
    enemiesDefeated: number;
    heartsLeft: number;
    biome: string;
    buddyStage: string;
}

const send = (name: string, params: Record<string, string | number>) => {
    try {
        logEvent(getAnalytics(), name, params).catch((err) => console.log(err));
    } catch (err) {
        // A missing native module (unrebuilt app, tests) must not break a game.
        console.log(err);
    }
};

export const logQuestStarted = ({ source, biome, buddyStage }: IQuestStartLog) => {
    send('buddy_quest_start', {
        source,
        biome: biome.slice(0, 100),
        buddy_stage: buddyStage.slice(0, 100),
    });
};

export const logQuestWon = ({
    score, durationMs, enemiesDefeated, heartsLeft, biome, buddyStage,
}: IQuestWinLog) => {
    send('buddy_quest_win', {
        score: Math.round(score),
        duration_seconds: Math.round(durationMs / 1000),
        enemies_defeated: enemiesDefeated,
        hearts_left: heartsLeft,
        biome: biome.slice(0, 100),
        buddy_stage: buddyStage.slice(0, 100),
    });
};
