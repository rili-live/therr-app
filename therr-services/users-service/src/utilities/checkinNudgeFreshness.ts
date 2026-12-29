import { PushNotifications } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../store';
import { loadHabitsCoveredOn } from '../handlers/helpers/liveStreakRead';
import { INotificationQueueRow } from '../store/NotificationQueueStore';
import { getLocalDate, resolveCheckinTimeZone } from './dailyStreak';
import evaluatePactCheerFreshness, { PACT_CHEER_TYPES } from './pactCheerRecipient';
import evaluatePactMessageFreshness, { PACT_MESSAGE_TYPES } from './pactMessageFreshness';

/**
 * "Is this check-in nudge still worth sending?", asked at send time.
 *
 * ## Why a producer-side decision is not enough
 *
 * Every other notification in the queue is a fact: a partner checked in, a pact
 * ended, a milestone was crossed. Those are still true whenever the row drains.
 * A check-in nudge is the opposite — it is a statement about something the user
 * has *not yet done*, and the whole point of scheduling it for their local
 * evening is that hours pass between deciding and sending.
 *
 * In those hours the user very often does the thing. Sending "last chance,
 * your 12-day streak is on the line" to someone who checked in at lunchtime is
 * not a small blemish: it is the single fastest way to teach someone that the
 * app's reminders do not know what they have done, which is the same lesson
 * that makes people turn notifications off. `docs/PUSH_NOTIFICATIONS_ENGAGEMENT_ROADMAP.md`
 * is explicit that past a point frequency *reduces* DAU, and a wrong
 * notification costs more than an extra one.
 *
 * So the gate is not an optimisation. It is what makes deferring a nudge into
 * the evening safe at all, and it is the reason the digest is allowed to queue
 * a second reminder per day without that being spam.
 *
 * ## What it checks
 *
 * The producer stamps the row with the habit goals the nudge covers and the
 * local calendar date it lands on. This re-reads `habits.habit_checkins` for
 * exactly those pairs on that date, in one query, and suppresses the row only
 * when **every** habit it names is already complete. A partial completion still
 * sends — there is something left to do, and the copy names the count.
 *
 * The evening "last chance" is narrower: it is dropped once no streak it is about can end tonight,
 * because each is done or its pact has won the day (`atStakeHabitGoalIds`).
 *
 * ## Fail open, deliberately
 *
 * A read failure returns "send". The alternative — swallowing the notification
 * when the database hiccups — turns an infrastructure blip into silence that
 * nobody would ever notice, on the feature whose entire purpose is not being
 * silent. A duplicate-feeling nudge is visible and recoverable; a missing one
 * is neither.
 *
 * Rows queued before this landed carry no `habitGoalIds`, so they pass through
 * unchanged rather than being suppressed for lack of evidence.
 */

/**
 * The types whose relevance can expire between queueing and sending.
 *
 * All three are the same notification wearing different copy — the digest's
 * per-user roll-up picks between them (`utilities/checkinNudgeRollup.ts`) — so
 * they share one gate. Nothing else in the queue belongs here: a `pactEnded` or
 * a `streakMilestone` is a fact about the past and is still true tonight.
 */
export const CHECKIN_NUDGE_TYPES: Set<string> = new Set([
    String(PushNotifications.Types.streakAtRisk),
    String(PushNotifications.Types.dailyHabitReminder),
    String(PushNotifications.Types.eveningCheckIn),
]);

export interface IFreshnessDecision {
    shouldSend: boolean;
    /** Recorded on the skipped row, so suppression is measurable rather than invisible. */
    reason?: string;
}

const SEND: IFreshnessDecision = { shouldSend: true };

export const isCheckinNudgeType = (type: string): boolean => CHECKIN_NUDGE_TYPES.has(type);

/**
 * `partnerCheckedIn` is a fact *and* a nudge: "{partner} hit Day 5 on Running —
 * don't let them lap you", with a Check In button on it. The fact half stays
 * true; the nudge half does not survive the recipient having already checked in
 * on that same habit today, and the push is still sent then — partners who check
 * in first get told to check in by every partner who follows them. That is the
 * exact "a reminder for something I already did" this module exists to stop, so
 * it shares the gate, with one difference: the producer is the *checker's*
 * request, which knows the checker's local date but not the recipient's, so the
 * recipient's day is resolved here, at send time, from their own timezone.
 */
export const PARTNER_CHECKIN_TYPES: Set<string> = new Set([
    String(PushNotifications.Types.partnerCheckedIn),
]);

const evaluatePartnerCheckinFreshness = async (row: INotificationQueueRow): Promise<IFreshnessDecision> => {
    const habitGoalId = row.payload?.habitGoalId;
    if (typeof habitGoalId !== 'string' || !habitGoalId) {
        return SEND;
    }

    try {
        const [recipient] = await Store.users.getUserById(row.userId, ['id', 'settingsTimezone']);
        const recipientDate = getLocalDate(resolveCheckinTimeZone(recipient?.settingsTimezone));
        const completed = await Store.habitCheckins.getCompletedOnDateForPairs(
            [{ userId: row.userId, habitGoalId }],
            recipientDate,
        );

        if (completed.size) {
            return {
                shouldSend: false,
                reason: `already-checked-in (shared habit done on ${recipientDate})`,
            };
        }

        return SEND;
    } catch (err: any) {
        // Fails open, like the nudge gate below: an extra partner push is
        // visible and recoverable, silence is neither.
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Notification queue: partner check-in freshness read failed; sending anyway'],
            traceArgs: {
                'error.message': err?.message,
                'notificationQueue.id': row.id,
                'notificationQueue.type': row.type,
                'user.id': row.userId,
                source: 'users-service',
            },
        });
        return SEND;
    }
};

/**
 * The 7/14/30-day "ready to come back?" pushes queued when a habit is paused
 * (handlers/helpers/habitPause.ts). This gate is how they are cancelled: resuming, checking in
 * (which resumes) and archiving never touch the queue, they just end the pause, and every reminder
 * still waiting finds that here and is skipped. A pause resumed on the day it began is deleted,
 * not closed, so a missing row is a skip too.
 *
 * Fails open like the other gates. A row with no `pauseId` sends.
 */
export const HABIT_PAUSE_REMINDER_TYPES: Set<string> = new Set([
    String(PushNotifications.Types.habitPauseReminder),
]);

const evaluatePauseReminderFreshness = async (row: INotificationQueueRow): Promise<IFreshnessDecision> => {
    const pauseId = row.payload?.pauseId;
    if (typeof pauseId !== 'string' || !pauseId) {
        return SEND;
    }

    try {
        const pause = await Store.habitPauses.getById(pauseId);
        if (!pause) {
            return { shouldSend: false, reason: 'pause-undone' };
        }
        if (pause.resumedOn) {
            return { shouldSend: false, reason: `pause-ended (resumed ${pause.resumedOn})` };
        }
        const tracking = await Store.userHabits.getByUserAndHabit(row.userId, pause.habitGoalId);
        if (!tracking || tracking.status !== 'active') {
            return { shouldSend: false, reason: 'habit-not-active' };
        }
        return SEND;
    } catch (err: any) {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Notification queue: pause reminder freshness read failed; sending anyway'],
            traceArgs: {
                'error.message': err?.message,
                'notificationQueue.id': row.id,
                'notificationQueue.type': row.type,
                'user.id': row.userId,
                source: 'users-service',
            },
        });
        return SEND;
    }
};

/**
 * The queued `pactInvitation` is the invite reminder (handlers/helpers/pactInviteReminderDigest.ts);
 * the original invite is sent inline and never touches the queue. It is queued for the invitee's
 * morning, and an invite accepted, declined or ended before then must not be pushed with an Accept
 * button that can only fail. Fails open like the other gates; a row with no `pactMemberId` sends.
 */
export const PACT_INVITE_TYPES: Set<string> = new Set([
    String(PushNotifications.Types.pactInvitation),
]);

const evaluatePactInviteFreshness = async (row: INotificationQueueRow): Promise<IFreshnessDecision> => {
    const pactMemberId = row.payload?.pactMemberId;
    if (typeof pactMemberId !== 'string' || !pactMemberId) {
        return SEND;
    }

    try {
        if (await Store.pactMembers.isInviteOpen(pactMemberId)) {
            return SEND;
        }
        return { shouldSend: false, reason: 'invite-no-longer-open' };
    } catch (err: any) {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Notification queue: pact invite freshness read failed; sending anyway'],
            traceArgs: {
                'error.message': err?.message,
                'notificationQueue.id': row.id,
                'notificationQueue.type': row.type,
                'user.id': row.userId,
                source: 'users-service',
            },
        });
        return SEND;
    }
};

const readHabitGoalIds = (
    payload: Record<string, any> | null | undefined,
    key: 'habitGoalIds' | 'atStakeHabitGoalIds' = 'habitGoalIds',
): string[] => {
    const raw = payload?.[key];
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw.filter((id): id is string => typeof id === 'string' && !!id);
};

/**
 * Decide whether a claimed queue row should still go out.
 *
 * Only ever consulted for `CHECKIN_NUDGE_TYPES`, `PARTNER_CHECKIN_TYPES`,
 * `PACT_INVITE_TYPES`, `HABIT_PAUSE_REMINDER_TYPES`, `PACT_MESSAGE_TYPES` (utilities/pactMessageFreshness.ts)
 * and `PACT_CHEER_TYPES` (utilities/pactCheerRecipient.ts);
 * every other type returns `shouldSend` without touching
 * the database.
 */
const evaluateCheckinNudgeFreshness = async (row: INotificationQueueRow): Promise<IFreshnessDecision> => {
    if (PARTNER_CHECKIN_TYPES.has(row.type)) {
        return evaluatePartnerCheckinFreshness(row);
    }

    if (PACT_INVITE_TYPES.has(row.type)) {
        return evaluatePactInviteFreshness(row);
    }

    if (HABIT_PAUSE_REMINDER_TYPES.has(row.type)) {
        return evaluatePauseReminderFreshness(row);
    }

    // Pact chat: skipped once the recipient has read the thread past the message.
    if (PACT_MESSAGE_TYPES.has(row.type)) {
        return evaluatePactMessageFreshness(row);
    }

    // A cheer: skipped once the recipient blocked the sender, or muted or left the pact.
    if (PACT_CHEER_TYPES.has(row.type)) {
        return evaluatePactCheerFreshness(row);
    }

    if (!isCheckinNudgeType(row.type)) {
        return SEND;
    }

    const habitGoalIds = readHabitGoalIds(row.payload);
    const checkinDate = row.payload?.checkinDate;

    // A producer that predates the stamp, or one that could not resolve a goal.
    // Sending is the old behaviour and the safe one.
    if (!habitGoalIds.length || typeof checkinDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(checkinDate)) {
        return SEND;
    }

    try {
        const completed = await Store.habitCheckins.getCompletedOnDateForPairs(
            habitGoalIds.map((habitGoalId) => ({ userId: row.userId, habitGoalId })),
            checkinDate,
        );

        // Every habit named is done. There is nothing left for the user to act
        // on, so the honest output is no notification.
        if (completed.size >= habitGoalIds.length) {
            return {
                shouldSend: false,
                reason: `already-checked-in (${completed.size}/${habitGoalIds.length} on ${checkinDate})`,
            };
        }

        // The evening "last chance" says a streak ends tonight. Once every streak it is about is done
        // for the day, or its pact has won the day, that is no longer true (#3815).
        const atStake = readHabitGoalIds(row.payload, 'atStakeHabitGoalIds');
        if (row.type === String(PushNotifications.Types.eveningCheckIn) && atStake.length) {
            const open = atStake.filter((habitGoalId) => !completed.has(`${row.userId}:${habitGoalId}`));
            const covered = await loadHabitsCoveredOn(row.userId, open, checkinDate);
            if (covered.size >= open.length) {
                return {
                    shouldSend: false,
                    reason: `streak-not-at-stake (${covered.size} covered by a pact on ${checkinDate})`,
                };
            }
        }

        return SEND;
    } catch (err: any) {
        logSpan({
            level: 'warn',
            messageOrigin: 'API_SERVER',
            messages: ['Notification queue: check-in freshness read failed; sending anyway'],
            traceArgs: {
                'error.message': err?.message,
                'notificationQueue.id': row.id,
                'notificationQueue.type': row.type,
                'user.id': row.userId,
                source: 'users-service',
            },
        });
        return SEND;
    }
};

export default evaluateCheckinNudgeFreshness;
