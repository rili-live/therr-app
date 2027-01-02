/**
 * The solo-grace reminder (#3267): one pass inside the daily habits digest.
 *
 * A new user's first solo habit is free to track alone for SOLO_GRACE_DAYS
 * (helpers/soloHabitAccess.ts). Nothing used to count down to the end of it, so the user first
 * learned of the rule from an error toast on day 8. This pass tells them a day ahead, once, while
 * an invite still changes the outcome: push when they have a device on Habits, email otherwise.
 *
 * Bounded:
 *   - only grace rows whose window ends in the next SOLO_GRACE_REMINDER_LEAD_HOURS (the digest
 *     fires once a day, so each row is in the window for exactly one run, plus a skipped run's
 *     catch-up because the window is a range);
 *   - once per grace row ever, claimed in habits.onboarding_messages before sending;
 *   - skipped for users who have already sent an invite, shared the link, or pay (the grace does
 *     not apply to them), and for habits now backed by an active pact (filtered in the query).
 */

import { BrandVariations, PushNotifications, hasHabitsPremiumEntitlement } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../../store';
import { soloGraceReminderMessageKey } from '../../store/OnboardingMessagesStore';
import sendSoloGraceEndingEmail from '../../api/email/for-social/sendSoloGraceEndingEmail';
import { resolveReminderSchedule } from '../../utilities/localReminderSchedule';
import translate from '../../utilities/translator';
import { SOLO_GRACE_DAYS, SOLO_GRACE_KEEP_INVITE_COUNT } from './soloHabitAccess';
import { QueueRecapFn } from './weeklyRecapDigest';

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

/** How far ahead of the grace's end the reminder goes. A day: "ends tomorrow". */
export const SOLO_GRACE_REMINDER_LEAD_HOURS = 36;

/** Upper bound per run. Reported via `capped` rather than silently truncated. */
export const SOLO_GRACE_REMINDER_MAX_ROWS = 500;

/**
 * Kill switch. Defaults **on**: the volume is one message per user ever. It stays a flag because it
 * is still a send, and this is the lever that stops it without a deploy.
 */
export const areSoloGraceRemindersEnabled = (): boolean => process.env.HABIT_SOLO_GRACE_REMINDERS_ENABLED !== 'false';

export interface ISoloGraceReminderCounters {
    evaluated: number;
    queued: number;
    emailed: number;
    /** Already claimed by an earlier or overlapping run. */
    deduped: number;
    /** Already invited someone, or entitled: the grace will not lock them. */
    skippedNotNeeded: number;
    /** No device on Habits with reminders on, and no usable email. */
    noChannel: number;
    errors: number;
    capped: boolean;
}

export const EMPTY_SOLO_GRACE_REMINDER_COUNTERS: ISoloGraceReminderCounters = {
    evaluated: 0,
    queued: 0,
    emailed: 0,
    deduped: 0,
    skippedNotNeeded: 0,
    noChannel: 0,
    errors: 0,
    capped: false,
};

export interface ISoloGraceReminderContext {
    brandVariation: BrandVariations;
    whiteLabelOrigin: string;
}

export const runSoloGraceReminderPass = async (
    queuePush: QueueRecapFn,
    context: ISoloGraceReminderContext,
    now: Date = new Date(),
): Promise<ISoloGraceReminderCounters> => {
    const counters: ISoloGraceReminderCounters = { ...EMPTY_SOLO_GRACE_REMINDER_COUNTERS };

    if (!areSoloGraceRemindersEnabled()) {
        return counters;
    }

    const candidates = await Store.onboardingMessages.getSoloGraceEndingCandidates(
        SOLO_GRACE_DAYS,
        now,
        new Date(now.getTime() + SOLO_GRACE_REMINDER_LEAD_HOURS * MS_PER_HOUR),
        SOLO_GRACE_REMINDER_MAX_ROWS,
    );
    counters.evaluated = candidates.length;
    counters.capped = candidates.length >= SOLO_GRACE_REMINDER_MAX_ROWS;
    if (!candidates.length) {
        return counters;
    }

    const userIds = candidates.map((c) => c.userId);
    const [preferencesByUserId, deviceTokens] = await Promise.all([
        Store.users.getHabitReminderPreferences(userIds),
        Store.userDeviceTokens.getTokensForUsers(context.brandVariation, userIds),
    ]);
    const withDevice = new Set((deviceTokens || []).map((row: any) => row.userId));

    // eslint-disable-next-line no-restricted-syntax
    for (const candidate of candidates) {
        try {
            // eslint-disable-next-line no-await-in-loop
            const invitedCount = await Store.pactMembers.countDistinctInvitedByCreator(candidate.userId);
            if (invitedCount >= SOLO_GRACE_KEEP_INVITE_COUNT || hasHabitsPremiumEntitlement(candidate.accessLevels || undefined)) {
                counters.skippedNotNeeded += 1;
                // eslint-disable-next-line no-continue
                continue;
            }

            const preferences: any = (preferencesByUserId as any)[candidate.userId] || {};
            const canPush = withDevice.has(candidate.userId) && preferences.settingsPushHabitReminders !== false;
            const canEmail = !!candidate.email && !candidate.isUnclaimed && candidate.settingsEmailReminders !== false;
            if (!canPush && !canEmail) {
                counters.noChannel += 1;
                // eslint-disable-next-line no-continue
                continue;
            }

            const messageKey = soloGraceReminderMessageKey(candidate.userHabitId);
            // eslint-disable-next-line no-await-in-loop
            if (!(await Store.onboardingMessages.claim(candidate.userId, messageKey, canPush ? 'push' : 'email'))) {
                counters.deduped += 1;
                // eslint-disable-next-line no-continue
                continue;
            }

            if (canPush) {
                const schedule = resolveReminderSchedule(preferences, now, { jitterSeed: candidate.userId });
                const endsAt = new Date(new Date(candidate.soloGraceStartedAt).getTime() + SOLO_GRACE_DAYS * MS_PER_DAY);
                // Never after the grace ends: a "ends tomorrow" push landing after the end is wrong.
                const scheduledFor = schedule.morningAt && schedule.morningAt.getTime() < endsAt.getTime()
                    ? schedule.morningAt
                    : undefined;
                // eslint-disable-next-line no-await-in-loop
                const outcome = await queuePush(
                    candidate.userId,
                    PushNotifications.Types.habitsSoloGraceEnding,
                    messageKey,
                    {
                        habitName: candidate.habitGoalName || '',
                        habitGoalId: candidate.habitGoalId,
                        userHabitId: candidate.userHabitId,
                    },
                    scheduledFor,
                );
                if (outcome === 'queued') {
                    counters.queued += 1;
                } else if (outcome === 'duplicate') {
                    counters.deduped += 1;
                } else {
                    counters.errors += 1;
                }
                // eslint-disable-next-line no-continue
                continue;
            }

            // A refused one keeps its claim (unlike sendClaimedEmail): the next run is on the day the grace ends,
            // when "ends tomorrow" is no longer true.
            const locale = candidate.settingsLocale || 'en-us';
            // eslint-disable-next-line no-await-in-loop
            await sendSoloGraceEndingEmail({
                subject: translate(locale, 'emails.soloGraceEnding.subject', { habitName: candidate.habitGoalName || '' }),
                locale,
                toAddresses: [candidate.email as string],
                agencyDomainName: context.whiteLabelOrigin,
                brandVariation: context.brandVariation,
            }, {
                toName: candidate.firstName || candidate.userName || '',
                habitName: candidate.habitGoalName || '',
            });
            counters.emailed += 1;
        } catch (err: any) {
            counters.errors += 1;
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: [err?.message, 'Habits digest: solo grace reminder failed'],
                traceArgs: { 'user.id': candidate.userId, 'userHabit.id': candidate.userHabitId },
            });
        }
    }

    return counters;
};
