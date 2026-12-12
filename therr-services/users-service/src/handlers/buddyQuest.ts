import { RequestHandler } from 'express';
import { BrandVariations } from 'therr-js-utilities/constants';
import { getBrandContext, parseHeaders } from 'therr-js-utilities/http';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../store';
import handleHttpError from '../utilities/handleHttpError';
import { getLocalDate, resolveCheckinTimeZone } from '../utilities/dailyStreak';
import { awardLeaderboardPoints } from './helpers/leaderboards';

/**
 * Buddy Quest — the habit buddy's mini game (Friends with Habits, Habit Buddy screen).
 *
 * The game runs entirely on the device. Winning it earns one bonus leaderboard point, and that
 * point is the only part the server owns. The rules that keep it honest:
 *
 *   - **Once per local day.** The leaderboard ranks effort (see utilities/dailyBonus.ts), and a
 *     game anyone can replay in a minute must not be farmable into rank. One point a day is a
 *     tenth of a single check-in; a week of daily wins is less than one day's check-in.
 *   - **The server picks the day.** The client sends only its zone (used when the account has
 *     no `settingsTimezone`, as for check-ins); the day is today in that zone, so a hand-made
 *     request cannot name another date to claim a second point.
 *   - **The client is not trusted about the win.** It cannot be: the game is local. The cap is
 *     what makes that acceptable — a forged win is worth at most the same one point a day.
 *
 * The award rides on the `habits.daily_bonuses` ledger (source 'buddy-quest', sourceKey = the
 * local day): its UNIQUE (userId, source, sourceKey) makes a retry, a second win the same day or
 * a second device pay nothing, with no new table.
 *
 * High scores are kept on the device, just for fun; the score sent here is only logged, for
 * measuring whether anyone plays.
 */

export const BUDDY_QUEST_BONUS_XP = 1;

/** Kill switch. On unless explicitly `false`. */
export const isBuddyQuestBonusEnabled = (): boolean => process.env.HABIT_BUDDY_QUEST_BONUS_ENABLED !== 'false';

/** A bounded, finite, non-negative integer for logging, or undefined. Never trusted for anything else. */
const toLoggableCount = (value: unknown, max: number): number | undefined => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) {
        return undefined;
    }
    return Math.min(Math.round(parsed), max);
};

export interface IBuddyQuestCompletion {
    /** Whether this win paid the bonus point. False when today's point was already earned. */
    awarded: boolean;
    bonusXp: number;
    /** The local day the point is counted against (YYYY-MM-DD). */
    localDate: string;
}

/**
 * POST /habits/buddy-quest/me/completed { timeZone?, score?, durationMs?, enemiesDefeated? }
 *
 * The user won a game of Buddy Quest. Pays BUDDY_QUEST_BONUS_XP onto this week's leaderboard the
 * first time per local day; afterwards answers `awarded: false`. Always 200 for a signed-in
 * Friends with Habits user — a win that pays nothing is not an error, and the game shows the
 * result either way.
 */
const completeBuddyQuest: RequestHandler = async (req: any, res: any) => {
    const { userId } = parseHeaders(req.headers);
    const { brandVariation } = getBrandContext(req.headers);
    const {
        timeZone: deviceTimezone, score, durationMs, enemiesDefeated,
    } = req.body || {};

    if (!userId) {
        return handleHttpError({ res, message: 'Unauthorized', statusCode: 401 });
    }

    try {
        const [user] = await Store.users.getUserById(userId, ['id', 'settingsTimezone']);
        const localDate = getLocalDate(resolveCheckinTimeZone(user?.settingsTimezone, deviceTimezone));
        const result: IBuddyQuestCompletion = { awarded: false, bonusXp: 0, localDate };

        // Friends with Habits is the only app with the game, and a Therr leaderboard must not grow
        // points nobody there can earn.
        if (!isBuddyQuestBonusEnabled() || brandVariation !== BrandVariations.HABITS) {
            return res.status(200).send(result);
        }

        const claimed = await Store.dailyBonuses.claim({
            userId,
            brandVariation,
            source: 'buddy-quest',
            sourceKey: localDate,
            tier: 'quest',
            rarity: 'common',
            bonusXp: BUDDY_QUEST_BONUS_XP,
        });

        if (claimed) {
            // A game point is not habit effort: it lands on the board, but it must not earn a
            // rank celebration or push a friend off the podium ("{userName} just passed you").
            // Never throws; a failed award is logged inside.
            await awardLeaderboardPoints(req.headers, claimed.bonusXp, `buddy-quest:${claimed.id}`, { skipRankMilestones: true });
            result.awarded = true;
            result.bonusXp = claimed.bonusXp;
        }

        logSpan({
            level: 'info',
            messageOrigin: 'API_SERVER',
            messages: ['Buddy quest completed'],
            traceArgs: {
                'user.id': userId,
                'buddyQuest.awarded': result.awarded,
                'buddyQuest.score': toLoggableCount(score, 1000000),
                'buddyQuest.durationMs': toLoggableCount(durationMs, 24 * 60 * 60 * 1000),
                'buddyQuest.enemiesDefeated': toLoggableCount(enemiesDefeated, 1000),
            },
        });

        return res.status(200).send(result);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:BUDDY_QUEST_ROUTES:ERROR' });
    }
};

export {
    completeBuddyQuest,
};
