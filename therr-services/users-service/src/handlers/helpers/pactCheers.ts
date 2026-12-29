import { BrandVariations, PushNotifications } from 'therr-js-utilities/constants';
import { InternalConfigHeaders } from 'therr-js-utilities/internal-rest-request';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../../store';
import { getLocalDate, resolveCheckinTimeZone } from '../../utilities/dailyStreak';
import enqueueNotification from '../../utilities/enqueueNotification';
import { resolveHabitDisplayName, resolveUserDisplayName } from '../../utilities/notificationNames';
import { resolveCheerRecipient } from '../../utilities/pactCheerRecipient';
import { awardSocialEnergizerReactionAchievement } from './awardHabitAchievements';

/**
 * A cheer: one tap that encourages one other member of a pact, delivered as a push (#3862).
 *
 * One per sender, member, pact and day, where the day is the sender's own. The row in
 * habits.pact_activities is what holds that limit, not the notification queue: a cheer that is
 * withheld from its recipient never reaches the queue, and still must not count twice.
 */

const getSenderDate = async (senderId: string): Promise<string> => {
    const timeZones = await Store.users.getTimeZonesByIds([senderId]);
    return getLocalDate(resolveCheckinTimeZone(timeZones[senderId]));
};

/**
 * Records a cheer and queues its push. The caller has checked that both people are active in the pact.
 * Throws when it could not be recorded or queued, and then leaves no row behind, so the sender can
 * try again. A cheer withheld from its recipient is not reported, because that would tell the sender who
 * blocked or muted them.
 */
export const sendPactCheer = async ({
    headers, pact, senderId, recipientId, locale, whiteLabelOrigin,
}: {
    headers: InternalConfigHeaders;
    pact: any;
    senderId: string;
    recipientId: string;
    locale: string;
    whiteLabelOrigin?: string;
}): Promise<{ isAlreadySent: boolean }> => {
    const localDate = await getSenderDate(senderId);
    // Read before the row is written, so a failed read can't use up the day's cheer.
    const recipient = await resolveCheerRecipient({
        pactId: pact.id, habitGoalId: pact.habitGoalId, senderId, recipientId,
    });

    const cheer = await Store.pactActivities.createCheer({
        pactId: pact.id, userId: senderId, targetUserId: recipientId, localDate,
    });
    if (!cheer) {
        return { isAlreadySent: true };
    }

    if (!recipient.withheldReason) {
        const [partnerName, habitName] = await Promise.all([
            resolveUserDisplayName(senderId),
            resolveHabitDisplayName(pact.habitGoalId),
        ]);
        const outcome = await enqueueNotification({
            // Hard-pinned: pacts exist only in the HABITS app, and a lost header must never address
            // the push to the recipient's Therr install.
            brandVariation: BrandVariations.HABITS,
            toUserId: recipientId,
            type: PushNotifications.Types.partnerCelebrated,
            dedupeKey: `pact-cheer:${pact.id}:${senderId}:${localDate}`,
            payload: {
                locale: recipient.locale || locale,
                whiteLabelOrigin,
                fromUserId: senderId,
                partnerName,
                habitName,
                habitGoalId: pact.habitGoalId,
                pactId: pact.id,
            },
        });
        if (outcome === 'failed') {
            await Store.pactActivities.deleteById(cheer.id);
            throw new Error('Failed to queue the cheer notification');
        }
    }

    awardSocialEnergizerReactionAchievement(headers, 1);

    return { isAlreadySent: false };
};

/**
 * Adds `cheeredToday` to each other active member: whether the viewer has already cheered them today.
 * Only on a running pact the viewer is active in, so its presence also tells the app that a cheer can
 * be sent. Left out if it can't be read.
 */
export const withCheersSentToday = async (pact: any, viewerId: string): Promise<any> => {
    const members: any[] = pact.members || [];
    const isActive = (member: any) => member.status === 'active';
    if (pact.status !== 'active'
        || !members.some((m) => m.userId === viewerId && isActive(m))
        || !members.some((m) => m.userId !== viewerId && isActive(m))) {
        return pact;
    }

    try {
        const cheeredIds = await Store.pactActivities.getCheeredUserIds(pact.id, viewerId, await getSenderDate(viewerId));
        return {
            ...pact,
            members: members.map((m) => (m.userId !== viewerId && isActive(m)
                ? { ...m, cheeredToday: cheeredIds.includes(m.userId) }
                : m)),
        };
    } catch (err: any) {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Failed to read the cheers sent today'],
            traceArgs: { 'error.message': err?.message, 'pact.id': pact.id },
        });
        return pact;
    }
};
