import { RequestHandler } from 'express';
import { achievementsByClass } from 'therr-js-utilities/config';
import { getBrandContext, parseHeaders } from 'therr-js-utilities/http';
import Store from '../store';
import { ClaimOutcome } from '../store/UserAchievementsStore';
import handleHttpError from '../utilities/handleHttpError';
import translate from '../utilities/translator';
import { createOrUpdateAchievement } from './helpers/achievements';
import { getUserFriendship, isCompletedConnection, isUserInfoPublic } from './helpers/user';

// CREATE
const updateAndCreateUserAchievements: RequestHandler = async (req: any, res: any) => {
    const { locale } = parseHeaders(req.headers);
    const {
        achievementClass,
        achievementTier,
        progressCount,
    } = req.body;

    if (!achievementsByClass[achievementClass]) {
        return handleHttpError({
            res,
            message: translate(locale, 'errorMessages.userAchievements.invalidAchievementClass'),
            statusCode: 400,
        });
    }

    // Brand-allow-list enforcement is centralized in createOrUpdateAchievement via
    // isAchievementClassEnabledForBrand. A non-allowed class becomes a NO_OP_RESPONSE
    // (silent skip) rather than an HTTP error so side-effect callers don't fail.
    return createOrUpdateAchievement(req.headers, {
        achievementClass,
        achievementTier,
        progressCount,
    }).then((result) => res.status(201).send(result)).catch((err) => handleHttpError({
        err,
        res,
        message: 'SQL:USER_ACHIEVEMENTS_ROUTES:ERROR',
    }));
};

// READ
const getUserAchievements = (req, res) => {
    const { brandVariation } = getBrandContext(req.headers);
    return Store.userAchievements.get(brandVariation, {
        userId: req.headers['x-userid'],
    })
        .then((results) => res.status(200).send(results))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ACHIEVEMENTS_ROUTES:ERROR' }));
};

// Classes that say something personal about their owner, so only the owner and connections see them.
// `cleanBreak` is earned by breaking a habit, which tells whoever sees it that the person is quitting something.
const CONNECTIONS_ONLY_ACHIEVEMENT_CLASSES = ['cleanBreak'];

// READ — variant for viewing another user's completed achievements (badges).
// Anonymous-readable, and it opens for the same viewers as the profile itself (`isUserInfoPublic`):
// anyone on a public profile, otherwise only the owner and completed connections they haven't blocked. Everyone else, and
// a soft-deleted or missing user, gets 404 to avoid disclosing existence. Strips unclaimedRewardPts
// and other private fields so a viewer never sees in-progress progress counts or pending
// point balances on a non-self profile.
const getPublicUserAchievements: RequestHandler = (req: any, res: any) => {
    const { brandVariation } = getBrandContext(req.headers);
    const targetUserId = req.params.userId;
    // Empty when signed out. The gateway fills it from the verified token (`authenticateOptional`).
    const viewerId = req.headers['x-userid'];
    if (!targetUserId) {
        return handleHttpError({ res, message: 'NotFound', statusCode: 404 });
    }
    return Store.users.getUserById(
        targetUserId,
        ['id', 'settingsIsProfilePublic', 'settingsIsAccountSoftDeleted', 'blockedUsers'],
    )
        .then(async (userRows) => {
            const target = userRows?.[0];
            if (!target || target.settingsIsAccountSoftDeleted) {
                return handleHttpError({ res, message: 'NotFound', statusCode: 404 });
            }

            const friendship = await getUserFriendship(viewerId === target.id, target, viewerId);
            if (!isUserInfoPublic(target, friendship)) {
                return handleHttpError({ res, message: 'NotFound', statusCode: 404 });
            }

            const isOwnerOrConnection = friendship?.isMe || isCompletedConnection(friendship);
            const results = await Store.userAchievements.getCompleted(brandVariation, { userId: targetUserId });
            const sanitized = (results || [])
                .filter((row: any) => isOwnerOrConnection || !CONNECTIONS_ONLY_ACHIEVEMENT_CLASSES.includes(row.achievementClass))
                .map((row: any) => ({
                    id: row.id,
                    userId: row.userId,
                    achievementId: row.achievementId,
                    achievementClass: row.achievementClass,
                    achievementTier: row.achievementTier,
                    progressCount: row.progressCount,
                    completedAt: row.completedAt,
                }));
            return res.status(200).send(sanitized);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ACHIEVEMENTS_ROUTES:ERROR' }));
};

// UPDATE
const CLAIM_REFUSALS: Record<Exclude<ClaimOutcome, 'claimed'>, { message: string; statusCode: number }> = {
    'not-found': { message: 'NotFound', statusCode: 404 },
    incomplete: { message: 'IncompleteAchievement', statusCode: 400 },
    'already-claimed': { message: 'AlreadyClaimed', statusCode: 400 },
};

const claimAchievement = (req, res) => {
    const userId = req.headers['x-userid'];
    const { brandVariation } = getBrandContext(req.headers);

    return Store.userAchievements.claimPoints(
        brandVariation,
        { id: req.params.id, userId },
        (client, points) => Store.users.updateUser({ settingsTherrCoinTotal: points }, { id: userId }, client),
    )
        .then(({ outcome, achievement }) => {
            if (outcome !== 'claimed') {
                return handleHttpError({ res, ...CLAIM_REFUSALS[outcome] });
            }

            return res.status(200).send(achievement);
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:USER_ACHIEVEMENTS_ROUTES:ERROR' }));
};

export {
    updateAndCreateUserAchievements,
    getUserAchievements,
    getPublicUserAchievements,
    claimAchievement,
};
