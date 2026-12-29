import { IPact, IPactMember } from 'therr-react/types';

// How long an invite may sit unanswered after a nudge before the sender is
// offered a way out (invite someone else). Independent of the server-side
// nudge cooldown, which is 7 days — see users-service `handlers/pacts.ts`.
const NUDGE_RECOVERY_AFTER_MS = 24 * 60 * 60 * 1000;

export interface ISentInviteState {
    partnerMember?: IPactMember;
    invitedAt: Date;
    nudgedAt: Date | null;
    /** No nudge sent yet, and none came back undeliverable, so offer one. */
    canNudge: boolean;
    /** A nudge was sent recently — acknowledge it instead of repeating it. */
    nudgeSentRecently: boolean;
    /** Nudged and still no answer, or out of a nudge's reach: offer to invite someone else. */
    showRecoveryPath: boolean;
}

/**
 * Whether this user still has an outstanding invite on the given pact — i.e.
 * whether Accept/Decline should be offered.
 *
 * Mirrors the accept/decline authorization in the users-service
 * (`src/handlers/pacts.ts`): 1:1 invites are identified by
 * `pacts.partnerUserId` on a pact that is itself still `pending`, while group
 * invites leave that column null and track membership in `pact_members`. A
 * member row with `role=partner` and `status=pending` is therefore an open
 * invite even once the pact has been activated by another invitee accepting
 * first — the client must not gate on `pact.status === 'pending'` alone.
 *
 * Once the pact has ended nothing is open, whatever the member row says: a declined
 * 1:1 invite, or one its creator withdrew, ends the pact and can leave the row
 * `pending`. The server refuses to accept those.
 */
const isPactInviteAwaitingResponse = (pact?: IPact, currentUserId?: string): boolean => {
    if (!pact || !currentUserId || (pact.status !== 'pending' && pact.status !== 'active')) {
        return false;
    }

    const member = pact.members?.find((m) => m.userId === currentUserId);
    const hasPendingMemberInvite = member?.role === 'partner' && member?.status === 'pending';

    return hasPendingMemberInvite
        || (pact.partnerUserId === currentUserId && pact.status === 'pending');
};

/**
 * Derives what the sender should see for an invite they sent: nudge, an
 * acknowledgement of the nudge they already sent, or — once a nudge has gone
 * unanswered for a day, or can't be delivered — a way to invite someone else instead.
 *
 * `unreachableUserIds` are partners the server reported as `undeliverable`. The state follows an
 * invitee a nudge can still reach when there is one, so adding someone to the pact brings the nudge
 * back, and an unreachable first partner can't hold the card on a nudge that has already gone out.
 */
const getSentInviteState = (
    pact: IPact,
    currentUserId?: string,
    now: number = Date.now(),
    unreachableUserIds: string[] = [],
): ISentInviteState => {
    // Someone who declined or was removed stays on the pact as a closed row, while it waits for the others.
    const openMembers = pact.members?.filter((m) => m.status === 'pending' || m.status === 'active');
    const partnerMember = openMembers?.find((m) => m.role === 'partner' && m.status === 'pending' && !unreachableUserIds.includes(m.userId))
        || openMembers?.find((m) => m.role === 'partner')
        || openMembers?.find((m) => m.userId !== currentUserId);
    const invitedAt = partnerMember?.invitedAt
        ? new Date(partnerMember.invitedAt)
        : new Date(pact.createdAt);
    const nudgedAt = partnerMember?.nudgedAt ? new Date(partnerMember.nudgedAt) : null;
    const isUnreachable = !!partnerMember && unreachableUserIds.includes(partnerMember.userId);
    const nudgeAge = nudgedAt ? now - nudgedAt.getTime() : null;

    return {
        partnerMember,
        invitedAt,
        nudgedAt,
        canNudge: !nudgedAt && !isUnreachable,
        nudgeSentRecently: nudgeAge !== null && nudgeAge < NUDGE_RECOVERY_AFTER_MS,
        showRecoveryPath: isUnreachable || (nudgeAge !== null && nudgeAge >= NUDGE_RECOVERY_AFTER_MS),
    };
};

/**
 * A pending pact that was posted open with nobody invited: it waits for a stranger on the same
 * habit to ask to join, not for anyone to accept an invite.
 *
 * The pact screens otherwise assume a pending pact is a sent invite ("Awaiting acceptance",
 * "No answer yet?"), which reads as stuck to someone who invited no one. A 1:1 invite sets
 * `partnerUserId`; a group invite leaves a non-creator member row `pending` (or `active` once
 * someone accepted). Either means there is an invite to wait on.
 */
const isOpenPactAwaitingPartners = (pact?: IPact): boolean => {
    if (!pact || pact.status !== 'pending' || !pact.isOpen || pact.partnerUserId) {
        return false;
    }

    return !(pact.members || []).some((m) => m.userId !== pact.creatorUserId
        && (m.status === 'pending' || m.status === 'active'));
};

/**
 * A pending pact with no invitee on it, so there is nobody to nudge: it waits for whoever opens its
 * share link (#3009), or for a join request. False while the member rows have not loaded, because
 * then an invitee may exist that we cannot see.
 */
const isPactWithoutInvitee = (pact?: IPact): boolean => {
    if (!pact || pact.status !== 'pending' || pact.partnerUserId || !pact.members?.length) {
        return false;
    }

    return !pact.members.some((m) => m.userId !== pact.creatorUserId
        && (m.status === 'pending' || m.status === 'active'));
};

export default isPactInviteAwaitingResponse;

export {
    isOpenPactAwaitingPartners,
    isPactInviteAwaitingResponse,
    isPactWithoutInvitee,
    getSentInviteState,
    NUDGE_RECOVERY_AFTER_MS,
};
