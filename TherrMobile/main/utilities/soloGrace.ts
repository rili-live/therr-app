import { IUserHabitEligibility } from 'therr-react/types';
import { readApiError } from './apiErrorMessage';

/**
 * The first-habit solo grace (users-service `helpers/soloHabitAccess.ts`, #3010).
 *
 * A user's first solo habit needs no invite: it is free to track alone for `soloGraceDays`, and
 * after that a check-in on it needs `soloGraceKeepInviteCount` invites sent. The server enforces
 * it; this module only reads what the server said, so the overlay, the first check-in and the
 * refusal handling cannot disagree about it.
 *
 * Kept free of react-native imports so it stays unit-testable.
 */

/**
 * The eligibility the grace is read from. The grace fields are optional on `IUserHabitEligibility`:
 * a server predating the grace sends none of them, and every reader treats their absence as
 * "no grace".
 */
export type IEligibilityWithSoloGrace = IUserHabitEligibility;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Whether a brand-new user may start their first habit alone right now — the condition for
 * leading onboarding with "pick your first habit" instead of "invite a friend".
 */
export const isFirstHabitGraceAvailable = (
    eligibility: IEligibilityWithSoloGrace | null | undefined,
    isSoloEnabled: boolean,
): boolean => isSoloEnabled && eligibility?.isSoloGraceAvailable === true;

/** Free days the grace offers, from the server. Null when it did not say. */
export const getSoloGraceDays = (eligibility: IEligibilityWithSoloGrace | null | undefined): number | null => (
    typeof eligibility?.soloGraceDays === 'number' && eligibility.soloGraceDays > 0 ? eligibility.soloGraceDays : null
);

/**
 * Whole days left on a spent grace, floored at 0; null when there is no grace window to count.
 */
export const getSoloGraceDaysLeft = (
    eligibility: IEligibilityWithSoloGrace | null | undefined,
    now: Date = new Date(),
): number | null => {
    const endsAt = eligibility?.soloGrace?.endsAt ? new Date(eligibility.soloGrace.endsAt).getTime() : NaN;
    if (!Number.isFinite(endsAt)) {
        return null;
    }
    return Math.max(0, Math.ceil((endsAt - now.getTime()) / MS_PER_DAY));
};

export interface ISoloGraceEnded {
    habitGoalId: string;
    /** Invites needed to keep the habit going. */
    requiredCount: number;
}

/**
 * The server's refusal of a check-in on a grace habit whose window has passed with no invite sent
 * (403 `solo-grace-ended`), or null for any other error. The way forward is inviting someone to
 * that habit, so a screen that gets a value here should offer that rather than an error toast.
 */
export const readSoloGraceEnded = (err: any): ISoloGraceEnded | null => {
    const { status, body } = readApiError(err);

    if (status !== 403 || body?.error !== 'solo-grace-ended' || typeof body?.habitGoalId !== 'string') {
        return null;
    }

    return {
        habitGoalId: body.habitGoalId,
        requiredCount: typeof body.requiredCount === 'number' ? body.requiredCount : 1,
    };
};

/** Days before the grace ends that the countdown appears (#3267). */
export const SOLO_GRACE_COUNTDOWN_DAYS = 2;

/**
 * Whole days left to show on a countdown for this habit, or null when no countdown belongs here.
 *
 * Before #3267 nothing counted down to the end of the grace: the user learned about the rule from
 * an error on day 8. Shown from SOLO_GRACE_COUNTDOWN_DAYS out, and only while the grace can still
 * lock the habit, so it is absent for:
 *   - a paid account (the server sends no `soloGrace` for one);
 *   - a habit backed by a pact (the grace no longer applies to it);
 *   - any habit other than the one the grace was spent on;
 *   - a user who has already invited enough people, or shared their invite link.
 * Pass no `habitGoalId` for the dashboard banner, which is about the grace habit wherever it is.
 */
export const getSoloGraceCountdownDays = (
    eligibility: IEligibilityWithSoloGrace | null | undefined,
    options: { habitGoalId?: string; isPactBacked?: boolean; now?: Date } = {},
): number | null => {
    const grace = eligibility?.soloGrace;
    if (!grace || grace.hasEnded || grace.isLocked || grace.hasSharedInvite || options.isPactBacked) {
        return null;
    }
    if (options.habitGoalId && grace.habitGoalId !== options.habitGoalId) {
        return null;
    }
    const keepCount = typeof eligibility?.soloGraceKeepInviteCount === 'number' ? eligibility.soloGraceKeepInviteCount : 1;
    if (typeof eligibility?.invitedCount === 'number' && eligibility.invitedCount >= keepCount) {
        return null;
    }
    const daysLeft = getSoloGraceDaysLeft(eligibility, options.now);
    if (daysLeft === null || daysLeft > SOLO_GRACE_COUNTDOWN_DAYS) {
        return null;
    }
    return daysLeft;
};

/**
 * The soft lock on a successful check-in (#3267): the server accepted the check-in on a live streak
 * but the grace has ended with no invite, and said so on the 201. Null for every other response,
 * including a server predating the soft lock, which never sends `soloGrace` on a 201.
 */
export const readSoloGraceLockOnCheckin = (response: any): { habitGoalId: string; userHabitId: string } | null => {
    const grace = response?.soloGrace;
    if (!grace || grace.isLocked !== true || typeof grace.habitGoalId !== 'string') {
        return null;
    }
    return { habitGoalId: grace.habitGoalId, userHabitId: String(grace.userHabitId || '') };
};

/** The copy key for a countdown: no plural support in the app's translator, and it is only ever 0, 1 or 2. */
export const soloGraceCountdownKey = (base: string, daysLeft: number): string => {
    if (daysLeft <= 0) {
        return `${base}Today`;
    }
    return daysLeft === 1 ? `${base}Tomorrow` : base;
};

/**
 * The grace habit a completed share of the invite link should be credited to, or null when a share
 * changes nothing: no grace (or a paid account), already shared, or enough invites already sent.
 * See `POST /habits/user-habits/:id/invite-shared` (#3267).
 */
export const getSoloGraceShareCreditTarget = (eligibility: IEligibilityWithSoloGrace | null | undefined): string | null => {
    const grace = eligibility?.soloGrace;
    if (!grace?.userHabitId || grace.hasSharedInvite) {
        return null;
    }
    const keepCount = typeof eligibility?.soloGraceKeepInviteCount === 'number' ? eligibility.soloGraceKeepInviteCount : 1;
    if (typeof eligibility?.invitedCount === 'number' && eligibility.invitedCount >= keepCount) {
        return null;
    }
    return grace.userHabitId;
};

const invitePromptedKeys = new Set<string>();

/**
 * Whether to open the invite ask after this soft-locked check-in. At most once per habit per day:
 * the ask is a request, and repeating it on every check-in turns the win it follows into a nag.
 */
export const shouldPromptInviteAfterCheckin = (habitGoalId: string, dayKey: string): boolean => {
    const key = `${habitGoalId}:${dayKey}`;
    if (invitePromptedKeys.has(key)) {
        return false;
    }
    invitePromptedKeys.add(key);
    return true;
};

/** Test seam: forget which habits were prompted today. */
export const resetInvitePromptsForTests = () => invitePromptedKeys.clear();
