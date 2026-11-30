/**
 * Pact buddies — automatic 1:1 matching for someone with nobody to invite.
 *
 * Related to open pacts (utilities/openPacts.ts) but deliberately not the same thing:
 *
 *   - An open pact is a listing. Its creator answers each request, and it seats up to
 *     MAX_OPEN_PACT_MEMBERS people.
 *   - A buddy request is a queue slot. Both people asked to be paired, so nobody approves anyone,
 *     and the pact it produces is two people.
 *
 * The queue holds **one waiting slot per habit** (per match key), enforced by a partial unique
 * index on `habits.pact_buddy_requests."matchKey"` WHERE status = 'searching'. The first person on
 * a habit waits in it with their own pending pact; the next person on the same habit is seated in
 * that pact, and the slot frees up. One slot per habit is what makes the pairing race-free without a
 * transaction: two people arriving at once cannot both take it, and whoever loses the insert retries
 * and finds the winner to pair with. See migration 20261129000001_habits.pact_buddy_requests.js.
 *
 * Kept as pure functions so the handler and the store cannot disagree about what a usable slot is.
 */

import { getHabitMatchKey } from './openPacts';

/** How long a waiting slot is honoured. After this the waiter has moved on, and pairing someone into
 * their pact would hand the newcomer a partner who is not there. Expired lazily, by the next arrival. */
export const PACT_BUDDY_REQUEST_EXPIRY_DAYS = 30;

/** Habits one user may be waiting on at once. Enough for a couple of habits, not a lottery ticket on all of them. */
export const MAX_SEARCHING_BUDDY_REQUESTS_PER_USER = 3;

/**
 * A slot whose pact has not been attached yet is mid-creation (the insert happens before the pact,
 * so the unique index is what decides the race). Older than this, the creating request died between
 * the two writes, and the slot is dead.
 */
export const PACT_BUDDY_IN_FLIGHT_GRACE_MS = 60 * 1000;

/** How many times one request goes round claim-or-wait before giving up with a 409. Each pass either
 * pairs, takes the slot, or clears one dead slot — so two is the honest bound and three is slack. */
export const PACT_BUDDY_MATCH_ATTEMPTS = 3;

export type PactBuddyRequestStatus = 'searching' | 'matched' | 'cancelled' | 'expired';

/**
 * The single string two goals must share to be paired: their template key when they have one
 * (language-neutral, so a Spanish "Leer" pairs with an English "Read"), otherwise their normalized
 * name. Store-review / QA accounts get their own key space, so a reviewer is never paired with a
 * real person and a reviewer's slot never blocks a real person's.
 *
 * Stricter than the open-pact rule, which also matches a template clone to a custom goal of the same
 * name: a unique index needs one value per goal, not an OR of two.
 *
 * Null when the goal has neither, which pairs with nothing.
 */
export const getBuddyMatchKey = (goal: {
    name?: string | null;
    templateKey?: string | null;
    sourceTemplateKey?: string | null;
}, isTestAccount = false): string | null => {
    const { templateKey, normalizedName } = getHabitMatchKey(goal);
    let base: string;
    if (templateKey) {
        base = `t:${templateKey}`;
    } else if (normalizedName) {
        base = `n:${normalizedName}`;
    } else {
        return null;
    }
    return isTestAccount ? `test|${base}` : base;
};

export interface IBuddySlotCheck {
    request: { userId: string; pactId?: string | null; createdAt: Date | string };
    /** The waiter's pact, as it stands now. Undefined when it has been deleted. */
    pact?: { creatorUserId: string; status: string; endDate?: Date | string | null } | null;
    /** Occupied seats on that pact (pending + active members). */
    seats: number;
    waiterIsSoftDeleted: boolean;
}

/**
 * Why a waiting slot can no longer be paired into, or null when it can. Anything but null means
 * the slot should be expired so the next arrival can take it.
 *
 * A slot is only good while its pact is exactly what the waiter left: still pending (nobody has
 * joined it another way, e.g. a friend they invited after all), still theirs, still one seat.
 */
export const getDeadBuddySlotReason = (
    {
        request, pact, seats, waiterIsSoftDeleted,
    }: IBuddySlotCheck,
    now: Date = new Date(),
): string | null => {
    const ageMs = now.getTime() - new Date(request.createdAt).getTime();
    if (!request.pactId) {
        return ageMs > PACT_BUDDY_IN_FLIGHT_GRACE_MS ? 'no-pact' : null;
    }
    if (ageMs > PACT_BUDDY_REQUEST_EXPIRY_DAYS * 24 * 60 * 60 * 1000) {
        return 'too-old';
    }
    if (waiterIsSoftDeleted) {
        return 'waiter-deleted';
    }
    if (!pact) {
        return 'pact-gone';
    }
    if (pact.creatorUserId !== request.userId) {
        return 'pact-changed-hands';
    }
    if (pact.status !== 'pending') {
        return 'pact-not-pending';
    }
    if (pact.endDate && new Date(pact.endDate).getTime() <= now.getTime()) {
        return 'pact-ended';
    }
    if (seats !== 1) {
        return 'pact-has-others';
    }
    return null;
};

/** Whether either user has blocked the other. A block on either side means no pairing. */
export const isBlockedEitherWay = (
    a: { id: string; blockedUsers?: string[] | null },
    b: { id: string; blockedUsers?: string[] | null },
): boolean => (Array.isArray(a.blockedUsers) && a.blockedUsers.includes(b.id))
    || (Array.isArray(b.blockedUsers) && b.blockedUsers.includes(a.id));
