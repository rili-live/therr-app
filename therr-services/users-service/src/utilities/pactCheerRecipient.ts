import { PushNotifications } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../store';
import { INotificationQueueRow } from '../store/NotificationQueueStore';
import { createHabitNotificationPreferenceResolver } from './habitNotificationPreferences';
import { isBlockedEitherWay } from './pactBuddies';

/**
 * Whether someone may be notified of a cheer (handlers/helpers/pactCheers.ts). Asked when the cheer is
 * queued and again when it is sent, because the queue's spacing can hold it for hours, in which the
 * recipient may block the sender, mute the pact or leave it (#3862).
 */

export const PACT_CHEER_TYPES: Set<string> = new Set([
    String(PushNotifications.Types.partnerCelebrated),
]);

export interface ICheerRecipient {
    /** Why they must not be notified, or undefined when they may be. */
    withheldReason?: string;
    /** The language the push is written in. */
    locale?: string;
}

export const resolveCheerRecipient = async ({
    pactId, habitGoalId, senderId, recipientId,
}: {
    pactId: string; habitGoalId: string; senderId: string; recipientId: string;
}): Promise<ICheerRecipient> => {
    const [member, users, preferences] = await Promise.all([
        Store.pactMembers.getByPactAndUser(pactId, recipientId),
        Store.users.findUsers({ ids: [senderId, recipientId] }, ['id', 'blockedUsers', 'settingsLocale']),
        createHabitNotificationPreferenceResolver().get(recipientId, habitGoalId),
    ]);
    const sender = users.find((user: any) => user.id === senderId);
    const recipient = users.find((user: any) => user.id === recipientId);

    // A pact that pre-dates pact_members has no row to go by.
    if (member && member.status !== 'active') {
        return { withheldReason: 'no-longer-a-member' };
    }
    if (member?.shouldMuteNotifs) {
        return { withheldReason: 'pact-muted' };
    }
    if (!sender || !recipient || isBlockedEitherWay(sender, recipient)) {
        return { withheldReason: 'blocked' };
    }
    if (!preferences.notifyPartnerActivity) {
        return { withheldReason: 'partner-activity-off' };
    }
    return { locale: recipient.settingsLocale || undefined };
};

/** The send-time gate. Fails open like the others in checkinNudgeFreshness.ts. */
const evaluatePactCheerFreshness = async (row: INotificationQueueRow): Promise<{ shouldSend: boolean; reason?: string }> => {
    const { pactId, habitGoalId, fromUserId } = row.payload || {};
    if (!pactId || !habitGoalId || !fromUserId) {
        return { shouldSend: true };
    }

    try {
        const { withheldReason } = await resolveCheerRecipient({
            pactId, habitGoalId, senderId: fromUserId, recipientId: row.userId,
        });
        return withheldReason ? { shouldSend: false, reason: withheldReason } : { shouldSend: true };
    } catch (err: any) {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Notification queue: pact cheer freshness read failed; sending anyway'],
            traceArgs: {
                'error.message': err?.message,
                'notificationQueue.id': row.id,
                'notificationQueue.type': row.type,
                'user.id': row.userId,
                source: 'users-service',
            },
        });
        return { shouldSend: true };
    }
};

export default evaluatePactCheerFreshness;
