/**
 * Open pacts — the rules for which pacts strangers may ask to join, and what "the same habit" is.
 *
 * Kept as pure functions so the handler, the store query and the digest's suggestion pass cannot
 * disagree about either question. See migrations 20261005000001-3 for the schema.
 */

/**
 * The most people an open pact can hold, counting the creator and every invite still pending. The
 * same ceiling the invite flow already implies (the creator plus MAX_BULK_INVITEES): a pact is an
 * accountability circle, and a stranger-filled pact of twenty is a group chat, not a pact.
 */
export const MAX_OPEN_PACT_MEMBERS = 6;

/** Unanswered requests one user may have outstanding at a time — enough to shop around, not to spam. */
export const MAX_PENDING_JOIN_REQUESTS_PER_USER = 3;

/** Pacts that can still take a new member. An ended cycle cannot, however its flag was left. */
export const JOINABLE_PACT_STATUSES = ['pending', 'active'];

/** Upper bound on one listing. The surface is a short list of suggestions, not a directory. */
export const OPEN_PACTS_LIST_LIMIT = 20;

export interface IHabitMatchKey {
    /** The template the habit is (or was cloned from). Language-neutral, so it matches across locales. */
    templateKey: string | null;
    /** Lower-cased, trimmed, whitespace-collapsed name. Matches custom habits, and clones made before
     * `sourceTemplateKey` existed. Empty when the goal has no name, which matches nothing. */
    normalizedName: string;
}

export const normalizeHabitName = (name?: string | null): string => (name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

/**
 * What "the same habit" means for a goal. A template row matches on its own key; a clone on the key
 * of the template it came from; anything else on its name. Two goals match when their template keys
 * are equal, or their normalized names are (see PactsStore.getOpenPacts).
 */
export const getHabitMatchKey = (goal: {
    name?: string | null;
    templateKey?: string | null;
    sourceTemplateKey?: string | null;
}): IHabitMatchKey => ({
    templateKey: goal.templateKey || goal.sourceTemplateKey || null,
    normalizedName: normalizeHabitName(goal.name),
});

/** Whether a pact can still take a new member at all, open to strangers or not. */
export const isPactRunning = (pact: {
    status?: string;
    endDate?: Date | string | null;
}, now: Date = new Date()): boolean => JOINABLE_PACT_STATUSES.includes(pact.status || '')
    && (!pact.endDate || new Date(pact.endDate).getTime() > now.getTime());

export const isPactJoinable = (pact: {
    isOpen?: boolean | null;
    status?: string;
    endDate?: Date | string | null;
}, now: Date = new Date()): boolean => !!pact.isOpen && isPactRunning(pact, now);

/**
 * The open-pact handoff (handlers/helpers/openPactHandoff.ts): when a request has waited this long
 * and the pact's creator has gone quiet, the pact is handed to the requester who has waited longest
 * and everyone waiting is let in. Two days is the push at the ask plus the creator's email at 24h
 * (helpers/joinRequestEmailDigest.ts), and a day after that to answer it.
 */
export const OPEN_PACT_HANDOFF_MIN_REQUEST_AGE_DAYS = 2;

/**
 * How long a creator must have shown no sign of life — no login, no check-in on any habit, no
 * message in the pact's chat — before their open pact can be handed off. A week, so a creator who
 * is merely busy for a few days keeps their pact; someone who has not checked in for a week on a
 * habits app has, for this pact's purposes, left it.
 */
export const OPEN_PACT_CREATOR_INACTIVE_DAYS = 7;

/**
 * How long a creator with somebody waiting must have been quiet before they are warned that the pact
 * may pass on (helpers/joinRequestEmailDigest.ts, #3872): two days before it can.
 */
export const OPEN_PACT_HOST_WARNING_QUIET_DAYS = OPEN_PACT_CREATOR_INACTIVE_DAYS - 2;

/**
 * The earliest the handoff can take a pact from its creator, if they stay quiet and leave the request
 * unanswered. Never before the next daily run, which matters for a pact that is already due and is
 * only waiting for somebody active to host it.
 */
export const getEarliestHandoffAt = (oldestRequestAt: Date | string, creatorLastActiveAt: Date | string, now: Date): Date => {
    const msPerDay = 24 * 60 * 60 * 1000;
    return new Date(Math.max(
        new Date(oldestRequestAt).getTime() + OPEN_PACT_HANDOFF_MIN_REQUEST_AGE_DAYS * msPerDay,
        new Date(creatorLastActiveAt).getTime() + OPEN_PACT_CREATOR_INACTIVE_DAYS * msPerDay,
        now.getTime() + msPerDay,
    ));
};

/**
 * A pending request older than this is expired, so it stops holding one of the requester's
 * MAX_PENDING_JOIN_REQUESTS_PER_USER slots. Reached only when the creator is active but never
 * answers, or closed the pact without answering — an inactive creator's pact is handed off first.
 */
export const JOIN_REQUEST_EXPIRY_DAYS = 14;

/**
 * Whether a quiet host's pact can still pass on by the earliest date they would be warned of. Not when
 * the pact ends first, or when everyone waiting will have expired.
 */
export const canStillPassOn = (
    pact: { oldestRequestAt: Date | string; newestRequestAt: Date | string; creatorLastActiveAt: Date | string; endDate?: Date | string | null },
    now: Date,
): boolean => {
    const handoffAt = getEarliestHandoffAt(pact.oldestRequestAt, pact.creatorLastActiveAt, now).getTime();
    return (!pact.endDate || handoffAt < new Date(pact.endDate).getTime())
        && handoffAt < new Date(pact.newestRequestAt).getTime() + JOIN_REQUEST_EXPIRY_DAYS * 24 * 60 * 60 * 1000;
};

/**
 * How long an approval given while the requester had no free habit slot (`awaiting_capacity`)
 * holds their seat before the digest withdraws it. Long enough to upgrade or archive a habit on
 * a weekend; short enough that a pact of MAX_OPEN_PACT_MEMBERS does not keep a seat for someone
 * who walked away.
 */
export const AWAITING_CAPACITY_HOLD_DAYS = 7;

/** Once per request: each requester is told once that they are in, or that they now host. */
export const openPactHandoffDedupeKey = (requestId: string): string => `open-pact-handoff:${requestId}`;

/**
 * Once per handoff for the people it happens to rather than the requesters it lets in: the former
 * creator, partners already in the pact, and a partner promoted to host.
 *
 * The pact and former creator alone do not name the event: a former creator can come back as a
 * partner, be promoted to host by a later handoff, and go quiet again — and the queue holds a sent
 * row's key until retention prunes it, so a second handoff inside that window would be dropped
 * silently. The UTC day of the handoff closes that gap. It cannot repeat within a day (the person
 * handed off from must then be host again *and* quiet for a week), and a retry of the same run keeps
 * the same day, so dedup still holds.
 */
export const openPactHandoffNoticeDedupeKey = (
    audience: 'host' | 'formerCreator' | 'partner',
    pactId: string,
    formerCreatorUserId: string,
    handedOffAt: Date,
): string => `open-pact-handoff-${audience}:${pactId}:${formerCreatorUserId}:${handedOffAt.toISOString().slice(0, 10)}`;

/** The same for a handover outside the digest, which can happen again within a day (handoverNotifications.ts). */
export const pactHandedOverDedupeKey = (audience: 'host' | 'partner', pactId: string, handedOverAt: Date | string): string => (
    `pact-handed-over-${audience}:${pactId}:${new Date(handedOverAt).toISOString()}`
);

/**
 * Which unanswered pacts the digest prompts about. A pact whose invites have sat unanswered for
 * three days is unlikely to be answered at all — most accepts land within a day — but three weeks on
 * the creator has moved on, and a prompt about it reads as spam rather than help.
 */
export const OPEN_SUGGESTION_MIN_AGE_DAYS = 3;
export const OPEN_SUGGESTION_MAX_AGE_DAYS = 21;

/** Once per pact, ever: the claim on `openSuggestionSentAt` enforces it, and the key mirrors it. */
export const openPactSuggestionDedupeKey = (pactId: string): string => `open-pact-suggestion:${pactId}`;

/**
 * The open-pact announcement (handlers/helpers/openPactAnnouncement.ts): when a pact is first
 * opened, people tracking the same habit with no pact on it are told it exists.
 *
 * Bounded at the source: once per pact (the `firstOpenedAt` claim), at most this many recipients
 * per pact, and at most one such push per recipient per UTC day however many pacts open — the
 * dedupe key carries the day and not the pact, so a busy habit cannot stack them.
 */
export const OPEN_PACT_ANNOUNCEMENT_MAX_RECIPIENTS = 20;

/** Read more candidates than are sent to, because some have no Habits device to push to. */
export const OPEN_PACT_ANNOUNCEMENT_CANDIDATE_POOL = 60;

export const openPactAnnouncementDedupeKey = (date: Date = new Date()): string => (
    `open-pact-available:${date.toISOString().split('T')[0]}`
);
