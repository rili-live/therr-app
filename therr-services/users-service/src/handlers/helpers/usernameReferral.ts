import { ReferralRewards } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../../store';
import { createOrUpdateAchievement } from './achievements';
import { headersForOtherUser } from './awardHabitAchievements';
import { ensureCompletedUserConnection } from './inviteAcceptance';

/**
 * The username-referral side of sign-up: a registrant who arrived through
 * `/invite/<username>` (or typed that username as an invite code) is credited to the inviter and
 * connected to them.
 *
 * Shared by the e-mail form (`handlers/users.ts → createUser`) and first-time SSO
 * (`helpers/user.ts → validateCredentials`). Before #3259 only the form did it, so an invitee
 * who tapped "Continue with Google" joined without their friend.
 */

/** A PACT-XXXX code is a pact-seat claim, not a username referral. */
export const PACT_CLAIM_CODE_PATTERN = /^PACT-[A-Z0-9]{4}$/i;

/** The code as a username referral, or null when it is empty, not a string, or a pact claim. */
export const asUsernameReferralCode = (inviteCode: unknown): string | null => {
    if (typeof inviteCode !== 'string') {
        return null;
    }
    const trimmed = inviteCode.trim();
    if (!trimmed || trimmed.length > 64 || PACT_CLAIM_CODE_PATTERN.test(trimmed)) {
        return null;
    }
    return trimmed;
};

const logFailure = (message: string, err: any, traceArgs: Record<string, any> = {}) => logSpan({
    level: 'error',
    messageOrigin: 'API_SERVER',
    messages: [message],
    traceArgs: { 'error.message': err?.message, ...traceArgs },
});

/** The inviter's id for a username referral code, or undefined. Never throws. */
export const findReferralInviterId = (code: string): Promise<string | undefined> => Store.users
    // Stored in lowercase, but phone keyboards capitalize
    .findUser({ userName: code.toLowerCase() }, ['id'])
    .then((rows: any[]) => rows?.[0]?.id)
    .catch((err) => {
        logFailure(`failed to look up referral inviter, ${code}`, err);
        return undefined;
    });

/** The inviter's reward for a referral: the communityLeader achievement and referral coins. Fire-and-forget. */
export const rewardReferralInviter = (headers: Record<string, any>, inviterId: string): void => {
    createOrUpdateAchievement(headersForOtherUser(headers as any, inviterId), {
        achievementClass: 'communityLeader',
        achievementTier: '1_1',
        progressCount: 1,
    }).catch((err) => logFailure('Error while updating inviter achievement', err));

    Store.users.updateUser({
        settingsTherrCoinTotal: ReferralRewards.inviterCoins,
    }, {
        id: inviterId,
    }).catch((err) => logFailure('Error while awarding inviter referral coins', err));
};

/** Connect the new user to the inviter so they land in-app already friends. Fire-and-forget. */
export const connectReferralInviter = (inviterId: string, newUserId: string): void => {
    ensureCompletedUserConnection(inviterId, newUserId)
        .catch((err) => logFailure('Failed to connect referral inviter to new user', err, { 'user.id': newUserId }));
};
