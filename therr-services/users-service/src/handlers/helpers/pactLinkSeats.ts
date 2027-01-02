import { validate as isUuid } from 'uuid';
import Store from '../../store';
import { isPactRunning, MAX_OPEN_PACT_MEMBERS } from '../../utilities/openPacts';

/** As long as an emailed or texted pact invite lasts (utilities/dispatchPactInvitation.ts). */
export const LINK_SEAT_TTL_DAYS = 14;

export const getLinkSeatExpiry = (now: Date = new Date()): Date => new Date(now.getTime() + LINK_SEAT_TTL_DAYS * 24 * 60 * 60 * 1000);

export type LinkSeatOutcome =
    /** No seat has this token. */
    | 'not-found'
    /** The caller now has a pending invite on the pact; accept it to join. */
    | 'invited'
    /** The caller is the creator, or an active member. The seat is left for somebody else. */
    | 'already-in'
    | 'expired'
    /** Someone else took it, or the creator had removed the caller from this pact. */
    | 'not-redeemable'
    /** The pact ended or has no room left. */
    | 'not-accepting';

/**
 * Turns a share link's unclaimed seat into an ordinary pending invite for `userId`, who then joins
 * through the same accept path as any invitee (free-tier guest seat, activation, notification).
 *
 * The seat is claimed before the member row is written, so two people opening the link at once
 * cannot both get in. If the accept that follows is refused (a full free tier), the invite stays
 * pending for them, as a direct invite would.
 */
export const claimLinkSeat = async (token: string, userId: string): Promise<{ outcome: LinkSeatOutcome; pactId?: string }> => {
    // The column is a uuid, so any other token would be a cast error (a 500) rather than a miss.
    const seat = isUuid(token) ? await Store.pactLinkSeats.getByToken(token) : undefined;
    const pact = seat ? await Store.pacts.getById(seat.pactId) : undefined;
    if (!seat || !pact) {
        return { outcome: 'not-found' };
    }

    const { pactId } = seat;
    const member = await Store.pactMembers.getByPactAndUser(pactId, userId);

    if (pact.creatorUserId === userId || member?.status === 'active') {
        return { outcome: 'already-in', pactId };
    }
    // Invited some other way, or a retry after the accept was refused: no seat needed.
    if (member?.status === 'pending') {
        return { outcome: 'invited', pactId };
    }
    // A link is not the creator changing their mind about someone they removed; a direct invite is.
    if (seat.claimedAt || member?.status === 'removed') {
        return { outcome: 'not-redeemable', pactId };
    }
    if (new Date(seat.expiresAt).getTime() <= Date.now()) {
        return { outcome: 'expired', pactId };
    }
    if (!isPactRunning(pact) || await Store.pacts.countSeats(pactId) >= MAX_OPEN_PACT_MEMBERS) {
        return { outcome: 'not-accepting', pactId };
    }

    // As claimed, not as read above: the pact may have passed on in between, which notes who shared it.
    const claimedSeat = await Store.pactLinkSeats.claim(seat.id, userId);
    if (!claimedSeat) {
        return { outcome: 'not-redeemable', pactId };
    }

    try {
        const [invited] = await Store.pactMembers.invitePartnersBulk(pactId, [userId]);
        if (invited) {
            const hasOtherInviter = !!invited.invitedByUserId && invited.invitedByUserId !== userId;
            await Store.pactMembers.update(invited.id, {
                invitedVia: 'link',
                // Set when the pact has left the host who shared it: they invited this person, unless
                // somebody else had before. Their own id means that nobody had (`markUninvited`).
                ...(claimedSeat.invitedByUserId && !hasOtherInviter && { invitedByUserId: claimedSeat.invitedByUserId }),
            });
            if (claimedSeat.sentByUserId) {
                await Store.pactMembers.setInviteSentBy(pactId, [userId], claimedSeat.sentByUserId);
            }
        }
    } catch (err) {
        await Store.pactLinkSeats.release(seat.id, userId).catch(() => undefined);
        throw err;
    }

    return { outcome: 'invited', pactId };
};
