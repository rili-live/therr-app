import { HABITS_SOLO_UNLOCK_INVITE_COUNT, hasHabitsPremiumEntitlement } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../../store';
import { IUserHabitRow } from '../../store/UserHabitsStore';

/**
 * How long a user's first solo habit may be tracked before an invite is needed to keep it.
 *
 * Friends with Habits used to refuse any solo habit until the user had invited
 * HABITS_SOLO_UNLOCK_INVITE_COUNT people, which put the invite in front of the first check-in.
 * In production (2026-10-08) 69% of new users left without creating a habit or a pact, and of
 * those who checked in at all, 19 of 26 did it on their first day. So the first habit is free to
 * track alone for a week; the ask comes once there is a streak worth protecting. See #3010.
 */
export const SOLO_GRACE_DAYS = 7;

/** Sent invites that keep the grace habit going past SOLO_GRACE_DAYS. */
export const SOLO_GRACE_KEEP_INVITE_COUNT = 1;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface ISoloGrace {
    userHabitId: string;
    habitGoalId: string;
    startedAt: string;
    endsAt: string;
    hasEnded: boolean;
    /**
     * Ended, and the user is short of SOLO_GRACE_KEEP_INVITE_COUNT (a shared invite link counts as
     * one). A soft lock since #3267: a check-in that keeps a live streak going is still accepted
     * and the 201 carries this object so the client asks for an invite *after* the win. Only a
     * check-in with no streak left to keep is refused (403 `solo-grace-ended`).
     */
    isLocked: boolean;
    /** The user has shared their invite link from the share sheet. Counts as one invite. */
    hasSharedInvite: boolean;
}

export interface ISoloInviteProgress {
    /** Distinct people this user has invited to a pact they created. */
    invitedCount: number;
    /** How many are needed to unlock solo habits. */
    requiredCount: number;
    /** At or past `requiredCount`: any number of solo habits, subject only to the free-tier cap. */
    isUnlockedByInvites: boolean;
    /**
     * A paid account (founder lifetime, premium subscription, or super admin — see
     * `hasHabitsPremiumEntitlement`). The invite requirement is a free-tier mechanic like the habit
     * cap, so paying lifts it the same way: any number of solo habits, no grace spent, never locked.
     */
    isUnlockedByEntitlement: boolean;
    /** Not unlocked by invites, and the first-habit grace is still unused. */
    isGraceAvailable: boolean;
    /** May start a solo habit now: unlocked by invites, or by spending the grace. */
    canCreateSolo: boolean;
    /** The habit tracked under the grace, once it has been used. */
    soloGrace: ISoloGrace | null;
}

/**
 * The grace window of one tracking row, and whether it now blocks check-ins.
 *
 * Exported for the check-in path, which already holds the row and the invite count and must not
 * read either twice.
 */
export const describeSoloGrace = (
    row: Pick<IUserHabitRow, 'id' | 'habitGoalId' | 'soloGraceStartedAt' | 'soloGraceInviteSharedAt'>,
    invitedCount: number,
    now: Date = new Date(),
): ISoloGrace | null => {
    if (!row.soloGraceStartedAt) {
        return null;
    }

    const startedAt = new Date(row.soloGraceStartedAt);
    const endsAt = new Date(startedAt.getTime() + SOLO_GRACE_DAYS * MS_PER_DAY);
    const hasEnded = now.getTime() >= endsAt.getTime();
    // A completed share of the invite link counts as one sent invite (#3267). Interim until a link
    // seat (#3009) creates a real invite row for it.
    const hasSharedInvite = !!row.soloGraceInviteSharedAt;
    const effectiveInvitedCount = invitedCount + (hasSharedInvite ? 1 : 0);

    return {
        userHabitId: row.id,
        habitGoalId: row.habitGoalId,
        startedAt: startedAt.toISOString(),
        endsAt: endsAt.toISOString(),
        hasEnded,
        isLocked: hasEnded && effectiveInvitedCount < SOLO_GRACE_KEEP_INVITE_COUNT,
        hasSharedInvite,
    };
};

/**
 * Whether a check-in on this habit today would be refused with `solo-grace-ended` — the same rule
 * `createCheckin` applies, for callers that must not promise a check-in the server will refuse
 * (the digest's daily reminder pass, #3070).
 *
 * Refused only when all of these hold: the grace was spent on the habit and has ended, no active
 * pact backs it, the user is short of the keeping invite, the streak has nothing left to keep
 * (#3267's soft lock), and no paid entitlement lifts it. The reads are taken last and only for a
 * row that got that far, so the common case costs nothing.
 */
export const isSoloGraceCheckinRefused = async ({
    userId,
    row,
    currentStreak,
    hasActivePact,
    now = new Date(),
}: {
    userId: string;
    row: Pick<IUserHabitRow, 'id' | 'habitGoalId' | 'soloGraceStartedAt' | 'soloGraceInviteSharedAt'>;
    currentStreak: number;
    hasActivePact: boolean;
    now?: Date;
}): Promise<boolean> => {
    if (hasActivePact || currentStreak > 0) {
        return false;
    }
    // Judged with the keeping count first, so the invite count is only read once the window has passed.
    if (!describeSoloGrace(row, SOLO_GRACE_KEEP_INVITE_COUNT, now)?.hasEnded) {
        return false;
    }

    const invitedCount = await Store.pactMembers.countDistinctInvitedByCreator(userId);
    if (!describeSoloGrace(row, invitedCount, now)?.isLocked) {
        return false;
    }

    const [user] = await Store.users.findUser({ id: userId }, ['accessLevels']);
    return !hasHabitsPremiumEntitlement(user?.accessLevels as string[] | undefined);
};

const DENIED = (requiredCount: number): ISoloInviteProgress => ({
    // Zero rather than the real count: on the deny path the client renders this as progress,
    // and inventing a number we could not read would show the user a bar that jumps backwards
    // on the next successful call.
    invitedCount: 0,
    requiredCount,
    isUnlockedByInvites: false,
    isUnlockedByEntitlement: false,
    isGraceAvailable: false,
    canCreateSolo: false,
    soloGrace: null,
});

/**
 * Progress toward tracking habits alone.
 *
 * Three ways in:
 *
 *   - By paying: an account with the Friends with Habits premium entitlement (the founder lifetime
 *     unlock or the subscription) is exempt, exactly as it is from the habit cap. Both are free-tier
 *     limits, and a paying customer told to "invite 3 more to unlock solo habits" is being asked to
 *     pay twice.

 *   - By invites: HABITS_SOLO_UNLOCK_INVITE_COUNT distinct people invited, in any state. The
 *     inviting is the growth loop. Sent rather than accepted, because gating on acceptance
 *     measures the friend's action, not the user's, and would park someone whose friends install
 *     a week later; declined and abandoned pacts still count. Distinct people, so inviting one
 *     friend to three pacts does not clear a bar meant to put the app in front of three people.
 *   - By the first-habit grace: once per user, one habit tracked alone for SOLO_GRACE_DAYS, kept
 *     beyond that by SOLO_GRACE_KEEP_INVITE_COUNT invites.
 *
 * Returns the whole picture rather than a boolean because the requirement only works as a growth
 * lever if the user can *see* it coming: "2 of 3 friends invited" reads as something to finish, a
 * bare "no" reads as a wall.
 *
 * Fails CLOSED, unlike the habit cap. Wrongly allowing solo habits skips the onboarding the growth
 * loop depends on and cannot be undone once the user has habits; wrongly denying is a retryable
 * error on a screen they are already on.
 */
export const getSoloInviteProgress = async (userId: string, now: Date = new Date()): Promise<ISoloInviteProgress> => {
    const requiredCount = HABITS_SOLO_UNLOCK_INVITE_COUNT;

    try {
        // `accessLevels` is selected explicitly: it is JSONB and arrives undefined when not asked
        // for, which reads as "not entitled" and puts the invite wall back in front of a paying
        // customer.
        const [invitedCount, graceRow, [requester]] = await Promise.all([
            Store.pactMembers.countDistinctInvitedByCreator(userId),
            Store.userHabits.getSoloGraceRow(userId),
            Store.users.findUser({ id: userId }, ['accessLevels']),
        ]);
        const isUnlockedByEntitlement = hasHabitsPremiumEntitlement(requester?.accessLevels as string[] | undefined);
        const isUnlockedByInvites = invitedCount >= requiredCount;
        const isUnlocked = isUnlockedByInvites || isUnlockedByEntitlement;
        const isGraceAvailable = !isUnlocked && !graceRow;

        return {
            invitedCount,
            requiredCount,
            isUnlockedByInvites,
            isUnlockedByEntitlement,
            isGraceAvailable,
            canCreateSolo: isUnlocked || isGraceAvailable,
            // No grace window applies to a paid account, even one spent before the purchase, so
            // none is reported: a client must never count one down or lock on it.
            soloGrace: graceRow && !isUnlockedByEntitlement ? describeSoloGrace(graceRow, invitedCount, now) : null,
        };
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Failed to evaluate solo habit eligibility; denying'],
            traceArgs: {
                'error.message': err?.message,
                'user.id': userId,
            },
        });

        return DENIED(requiredCount);
    }
};

/**
 * Spend the grace on the row the caller just started tracking, when the grace is what allowed it.
 * A user unlocked by invites or by a paid entitlement spends nothing.
 *
 * Returns false when the grace was used in between the caller's read and this write (a
 * concurrent start); the caller must then treat the start as refused.
 */
export const spendSoloGraceIfNeeded = async (
    progress: ISoloInviteProgress,
    userHabit: Pick<IUserHabitRow, 'id' | 'userId'>,
): Promise<boolean> => {
    if (progress.isUnlockedByInvites || progress.isUnlockedByEntitlement) {
        return true;
    }

    return Store.userHabits.claimSoloGrace(userHabit.id, userHabit.userId);
};

export default { getSoloInviteProgress };
