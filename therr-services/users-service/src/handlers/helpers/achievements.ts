import { achievements, achievementsByClass, isAchievementClassEnabledForBrand } from 'therr-js-utilities/config';
import { Notifications } from 'therr-js-utilities/constants';
import { getBrandContext } from 'therr-js-utilities/http';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { internalRestRequest, InternalConfigHeaders } from 'therr-js-utilities/internal-rest-request';
import Store from '../../store';
import { ICreateOrUpdateResponse, IDBAchievement } from '../../store/UserAchievementsStore';
import notifyUserOfUpdate from '../../utilities/notifyUserOfUpdate';
import { LeaderboardXpValues } from '../../utilities/leaderboardHelpers';
import { awardLeaderboardPoints } from './leaderboards';

const NO_OP_RESPONSE: ICreateOrUpdateResponse = {
    created: [],
    updated: [],
    action: 'incomplete',
};

const getAchIdNumber = (id: string) => {
    const arr = id.split('_');
    arr.shift();
    return parseInt(arr.join(''), 10);
};

/**
 * Progress still missing before every rung up to `reachedLevel` is complete, given the user's latest
 * row in the tier. 0 once those rungs are complete, so the same level can be reported any number of times.
 */
const getProgressToReachLevel = (
    tierAchievements: { id: string; countToComplete: number }[],
    latestAch: IDBAchievement | undefined,
    reachedLevel: number,
): number => {
    const latestIndex = latestAch ? tierAchievements.findIndex((ach) => ach.id === latestAch.achievementId) : -1;
    const banked = tierAchievements.slice(0, latestIndex + 1).reduce((sum, ach, index) => {
        const isInProgress = index === latestIndex && !latestAch?.completedAt;
        return sum + (isInProgress ? (latestAch?.progressCount || 0) : ach.countToComplete);
    }, 0);
    const needed = tierAchievements
        .filter((ach) => ach.countToComplete <= reachedLevel)
        .reduce((sum, ach) => sum + ach.countToComplete, 0);

    return Math.max(0, needed - banked);
};

/**
 * Pass `progressCount` for activity that adds up ("one more invite"). Pass `reachedLevel` instead when
 * each rung asks for a level held at one moment ("3 habits at once"): reporting it again adds nothing,
 * and a level between two rungs counts as the lower one.
 */
const createOrUpdateAchievement: (
    requesterDetails: InternalConfigHeaders,
    requestBody: any,
) => Promise<ICreateOrUpdateResponse> = (headers: InternalConfigHeaders, {
    achievementClass,
    achievementTier,
    progressCount,
    reachedLevel,
}) => {
    if (!achievementsByClass[achievementClass]) {
        return Promise.reject(Error('invalid-achievement-class'));
    }

    const { brandVariation } = getBrandContext(headers as Record<string, any>);

    // Skip when the achievement class isn't enabled for the request's brand. For example,
    // a HABITS user creating a connection would otherwise trigger 'socialite_1_1' and write
    // a Therr-themed row stamped with brandVariation='habits' — it passes the SQL brand
    // filter but surfaces a Therr-shaped achievement (and ACHIEVEMENT_COMPLETED push) in
    // the niche app. The HABITS class allow-list (see therr-js-utilities/config/achievements)
    // now also includes the 8 streak/pact-themed classes plus reused `socialite` for invites.
    if (!isAchievementClassEnabledForBrand(achievementClass, brandVariation)) {
        return Promise.resolve(NO_OP_RESPONSE);
    }

    return Store.userAchievements.get(brandVariation, {
        userId: headers['x-userid'] || '',
        achievementTier,
        achievementClass,
    }).then((results) => {
        const sortedResults = results.sort((a, b) => getAchIdNumber(a.achievementId) - getAchIdNumber(b.achievementId));
        const latestAch: IDBAchievement = sortedResults[sortedResults.length - 1];
        const achievementsInClass = achievementsByClass[achievementClass];
        const tierAchievementKeys = Object.keys(achievementsInClass)
            .filter((key:string) => achievementsInClass[key].tier === achievementTier);
        const tierAchievementsArr = tierAchievementKeys.map((key) => ({ ...achievementsInClass[key], id: key }));

        // Worked out from the same read as the write below. A caller doing its own read first could be
        // overtaken by another check-in and add the difference to the next rung.
        const progressToApply = reachedLevel === undefined
            ? progressCount
            : getProgressToReachLevel(tierAchievementsArr, latestAch, reachedLevel);
        if (reachedLevel !== undefined && progressToApply === 0) {
            return { result: NO_OP_RESPONSE, priorInProgressCount: 0 };
        }

        // Progress already banked on the in-progress row before this call — needed below to
        // compute the XP-eligible delta actually applied by this activity.
        const priorInProgressCount = (latestAch && !latestAch.completedAt) ? latestAch.progressCount : 0;

        return Store.userAchievements.updateAndCreateConsecutive(brandVariation, {
            userId: headers['x-userid'] || '',
            achievementClass,
            achievementTier,
        }, progressToApply, tierAchievementsArr, latestAch).then((result) => ({ result, priorInProgressCount }));
    })
        .then(({ result, priorInProgressCount }) => {
            // Leaderboard XP: valued off the progress the store actually applied (created rows'
            // progress + the delta added to the in-progress row), so repeat calls that no-op on
            // an already-complete tier award nothing — the XP path inherits the achievement
            // system's idempotency. Completions add the achievement's own `xp` value as a bonus.
            const createdProgress = result.created.reduce((sum, ach) => sum + (ach.progressCount || 0), 0);
            const updatedProgress = result.updated.reduce((sum, ach) => sum + (ach.progressCount || 0), 0);
            const appliedProgress = createdProgress + Math.max(0, updatedProgress - priorInProgressCount);
            const completionBonusXp = [...result.created, ...result.updated]
                .filter((ach) => ach.completedAt)
                .reduce((sum, ach) => sum + (achievements[ach.achievementId]?.xp || 0), 0);
            const totalXp = (appliedProgress * LeaderboardXpValues.activityUnit) + completionBonusXp;
            if (totalXp > 0) {
                awardLeaderboardPoints(headers, totalXp, `achievement:${achievementClass}`);
            }

            return result;
        })
        .then((result) => {
            [...result.created, ...result.updated].forEach((achievement) => {
                // NOTE: Does not include e-mail because scheduler will e-mail users
                // who have not claimed rewards
                if (headers.authorization && achievement.completedAt) {
                    notifyUserOfUpdate(headers, {
                        userId: headers['x-userid'] || '',
                        type: Notifications.Types.ACHIEVEMENT_COMPLETED,
                        associationId: achievement.id,
                        isUnread: true,
                        messageLocaleKey: Notifications.MessageKeys.ACHIEVEMENT_COMPLETED,
                    }, {
                        toUserId: headers['x-userid'] || '',
                    }, {
                        shouldCreateDBNotification: true,
                        shouldSendPushNotification: true,
                        shouldSendEmail: true,
                    }).catch((err) => logSpan({
                        level: 'error',
                        messageOrigin: 'API_SERVER',
                        messages: ['Failed to send ACHIEVEMENT_COMPLETED notification'],
                        traceArgs: {
                            'error.message': err?.message,
                        },
                    }));
                }
            });

            return result;
        });
};

export {
    createOrUpdateAchievement,
};
