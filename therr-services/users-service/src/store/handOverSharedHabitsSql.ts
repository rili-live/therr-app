/**
 * Run before a person's `main.users` row is deleted, in the same transaction and in this order
 * (UsersStore.deleteAccount). Every statement takes the user id as $1.
 *
 * `habit_goals.createdByUserId`, `pacts.creatorUserId` and `challenges.creatorUserId` are ON DELETE
 * CASCADE, and everything anyone does on a habit hangs off the goal row. Whoever started a shared
 * habit owns that row, so deleting their account used to delete their partners' check-ins, streaks,
 * proofs and pacts too. One person's deletion must not remove what others made (decided on #3603
 * and #3625), so whatever somebody else still takes part in goes to one of them first. What only
 * the deleted person used is left alone and goes with the account.
 */

/**
 * Locks the rows about to change hands, so nobody can start using a habit between the handover and
 * the delete: a check-in or a new member takes a key-share lock on the parent row, and accepting an
 * invite updates a member row. Pacts come before habits because a check-in locks them in that order,
 * and the opposite order here could deadlock with one. A first streak or proof locks them the other
 * way round, which is rarer: `deleteAccount` tries again after a deadlock.
 */
export const LOCK_OWNED_HABITS_SQL = [
    'SELECT id FROM main.users WHERE id = $1 FOR UPDATE',
    'SELECT id FROM habits.pacts WHERE "creatorUserId" = $1 ORDER BY id FOR UPDATE',
    'SELECT id FROM habits.pact_members WHERE "pactId" IN (SELECT id FROM habits.pacts WHERE "creatorUserId" = $1) ORDER BY id FOR UPDATE',
    'SELECT id FROM habits.challenges WHERE "creatorUserId" = $1 ORDER BY id FOR UPDATE',
    'SELECT id FROM habits.habit_goals WHERE "createdByUserId" = $1 ORDER BY id FOR UPDATE',
];

/**
 * Keeps a new host from being rewarded for people they did not bring in (ReferralRewardsStore).
 * Runs before the handover and marks everything the person started: what nobody takes over is
 * deleted moments later. Apart from the handover because new pods run before the migration that
 * adds the column, and deleting an account must work in between.
 */
export const MARK_HANDED_OVER_SQL = [
    'UPDATE habits.pacts SET "handedOverAt" = NOW() WHERE "creatorUserId" = $1',
    'UPDATE habits.challenges SET "handedOverAt" = NOW() WHERE "creatorUserId" = $1',
];

/**
 * Notes on everyone in the person's pacts that they invited them, or the new host would be counted
 * as having done so (PactMembersStore.countDistinctInvitedByCreator). Runs before the handover, and
 * apart from it for the same reason as MARK_HANDED_OVER_SQL, which must come after: this reads the
 * `handedOverAt` of the handover before.
 *
 * Somebody without a note who was there before that one was invited by a host nobody wrote down,
 * because the column did not exist yet. They count for no host from here on: their own id says so.
 */
export const CREDIT_INVITES_BEFORE_DELETE_SQL = [
    `UPDATE habits.pact_members AS pm
     SET "invitedByUserId" = CASE WHEN pm."createdAt" <= p."handedOverAt" THEN pm."userId" ELSE $1 END
     FROM habits.pacts AS p
     WHERE p.id = pm."pactId" AND p."creatorUserId" = $1 AND pm."invitedByUserId" IS NULL`,
    `UPDATE habits.pact_link_seats SET "invitedByUserId" = $1
     WHERE "invitedByUserId" IS NULL AND "claimedAt" IS NULL AND "pactId" IN (SELECT id FROM habits.pacts WHERE "creatorUserId" = $1)`,
];

/**
 * The same for one pact that is about to pass on without its host choosing who gets it. $1 is the
 * pact, $2 its host; does nothing when they no longer host it. If the pact then stays where it is,
 * nothing has changed: no note means the current host too. Locks the pact before its members, in the
 * order LOCK_OWNED_HABITS_SQL does.
 */
export const CREDIT_INVITES_TO_HOST_SQL = `
WITH pact AS (
    SELECT id, "handedOverAt" FROM habits.pacts WHERE id = $1 AND "creatorUserId" = $2 FOR UPDATE
),
seats AS (
    UPDATE habits.pact_link_seats AS seat
    SET "invitedByUserId" = $2
    FROM pact
    WHERE seat."pactId" = pact.id AND seat."claimedAt" IS NULL AND seat."invitedByUserId" IS NULL
)
UPDATE habits.pact_members AS pm
SET "invitedByUserId" = CASE WHEN pm."createdAt" <= pact."handedOverAt" THEN pm."userId" ELSE $2 END
FROM pact
WHERE pm."pactId" = pact.id AND pm."invitedByUserId" IS NULL
`;

/**
 * Who sent the invite a `pact_members` row (`pm`) is waiting on, given its pact (`p`): NULL when that is
 * not known. `inviteSentByUserId` says so for a link somebody shared and for a member the host let back in
 * (#3928); otherwise it is worked out. The notes above say who invited somebody first, and inviting them back leaves the note as it
 * was. So a note is believed only on a first invite, where both dates come from the same insert. An invite
 * newer than the last handover came from the host, unless it came through a link with a note: the former
 * host shared that one. The person's own id names nobody: a former host who left can open a link they shared.
 */
export const INVITE_SENT_BY_SQL = `COALESCE(NULLIF(pm."inviteSentByUserId", pm."userId"), CASE
    WHEN p."handedOverAt" IS NULL THEN p."creatorUserId"
    WHEN pm."invitedAt" > p."handedOverAt" AND (pm."invitedVia" IS DISTINCT FROM 'link' OR pm."invitedByUserId" IS NULL)
        THEN p."creatorUserId"
    WHEN pm."invitedAt" <= pm."createdAt" AND pm."invitedByUserId" <> pm."userId" THEN pm."invitedByUserId"
END)`;

/**
 * To the longest-standing other member who is still in it, a deactivated account last. An invite nobody accepted is not a
 * member, so a pact still waiting for its first partner is deleted. The columns that are written
 * from the creator's side follow the change: the host cannot also be the legacy 1:1 partner, and
 * "abandoned by the creator" becomes "abandoned by the partner".
 */
export const HAND_OVER_PACTS_SQL = `
WITH hosts AS (
    SELECT DISTINCT ON (pm."pactId") pm."pactId", pm."userId"
    FROM habits.pact_members AS pm
    INNER JOIN habits.pacts AS p ON p.id = pm."pactId"
    INNER JOIN main.users AS u ON u.id = pm."userId"
    WHERE p."creatorUserId" = $1
        AND pm."userId" <> $1
        AND pm.status IN ('active', 'completed')
    ORDER BY pm."pactId", COALESCE(u."settingsIsAccountSoftDeleted", false), pm."joinedAt" ASC NULLS LAST, pm."createdAt" ASC, pm.id
),
promoted AS (
    UPDATE habits.pact_members AS pm
    SET role = 'creator', "updatedAt" = NOW()
    FROM hosts
    WHERE pm."pactId" = hosts."pactId" AND pm."userId" = hosts."userId"
)
UPDATE habits.pacts AS p
SET "creatorUserId" = hosts."userId",
    "partnerUserId" = CASE WHEN p."partnerUserId" = hosts."userId" THEN NULL ELSE p."partnerUserId" END,
    "creatorCompletionRate" = CASE WHEN p."partnerUserId" = hosts."userId" THEN p."partnerCompletionRate" END,
    "partnerCompletionRate" = CASE WHEN p."partnerUserId" = hosts."userId" THEN NULL ELSE p."partnerCompletionRate" END,
    "endReason" = CASE WHEN p."endReason" = 'abandoned_creator' THEN 'abandoned_partner' ELSE p."endReason" END,
    "updatedAt" = NOW()
FROM hosts
WHERE p.id = hosts."pactId"
RETURNING p.id, p."habitGoalId", p."creatorUserId", p.status
`;

/**
 * To the longest-standing other member, a deactivated account last.
 */
export const HAND_OVER_CHALLENGES_SQL = `
WITH hosts AS (
    SELECT DISTINCT ON (cm."challengeId") cm."challengeId", cm."userId"
    FROM habits.challenge_members AS cm
    INNER JOIN habits.challenges AS c ON c.id = cm."challengeId"
    INNER JOIN main.users AS u ON u.id = cm."userId"
    WHERE c."creatorUserId" = $1
        AND cm."userId" <> $1
        AND cm.status = 'active'
    ORDER BY cm."challengeId", COALESCE(u."settingsIsAccountSoftDeleted", false), cm."joinedAt" ASC, cm.id
)
UPDATE habits.challenges AS c
SET "creatorUserId" = hosts."userId", "updatedAt" = NOW()
FROM hosts
WHERE c.id = hosts."challengeId"
RETURNING c.id, c."habitGoalId", c.title, c."joinToken", c."creatorUserId",
    (c.status = 'active' AND c."endDate" >= CURRENT_DATE) AS "isRunning"
`;

/**
 * To whoever has tracked the habit longest, people who still track it first. The two fallbacks
 * cover rows that would be lost with the goal although their owner has no tracking row. Runs after
 * the pacts, so a pact that was just handed over counts as somebody else's.
 */
export const HAND_OVER_GOALS_SQL = `
WITH owners AS (
    SELECT g.id, COALESCE(
        (
            SELECT uh."userId" FROM habits.user_habits AS uh
            INNER JOIN main.users AS u ON u.id = uh."userId"
            WHERE uh."habitGoalId" = g.id AND uh."userId" <> $1
            ORDER BY COALESCE(u."settingsIsAccountSoftDeleted", false), (uh.status = 'active') DESC, uh."startedAt" ASC, uh.id
            LIMIT 1
        ),
        (
            SELECT ch."userId" FROM habits.habit_checkins AS ch
            WHERE ch."habitGoalId" = g.id AND ch."userId" <> $1
            ORDER BY ch."createdAt" ASC, ch.id
            LIMIT 1
        ),
        (
            SELECT p."creatorUserId" FROM habits.pacts AS p
            WHERE p."habitGoalId" = g.id AND p."creatorUserId" <> $1
            ORDER BY p."createdAt" ASC, p.id
            LIMIT 1
        )
    ) AS "userId"
    FROM habits.habit_goals AS g
    WHERE g."createdByUserId" = $1
)
UPDATE habits.habit_goals AS g
SET "createdByUserId" = owners."userId", "updatedAt" = NOW()
FROM owners
WHERE g.id = owners.id AND owners."userId" IS NOT NULL
`;

/**
 * The same for a host who took a running pact over (`handedOverAt`) and now leaves it: the pact goes
 * to the longest-standing other active member, and the host's own row becomes a partner who left.
 * One statement, so the pact is never left without a host. $1 is the pact, $2 the leaving host. Writes
 * and returns nothing when they no longer host it or nobody else is in it.
 */
export const PASS_PACT_ON_SQL = `
WITH pact AS (
    SELECT id FROM habits.pacts
    WHERE id = $1 AND "creatorUserId" = $2 AND status = 'active' AND "handedOverAt" IS NOT NULL
    FOR UPDATE
),
host AS (
    SELECT pm.id, pm."userId"
    FROM habits.pact_members AS pm
    INNER JOIN pact ON pact.id = pm."pactId"
    INNER JOIN main.users AS u ON u.id = pm."userId"
    WHERE pm."userId" <> $2 AND pm.status = 'active'
    ORDER BY COALESCE(u."settingsIsAccountSoftDeleted", false), pm."joinedAt" ASC NULLS LAST, pm."createdAt" ASC, pm.id
    LIMIT 1
    FOR UPDATE OF pm
),
promoted AS (
    UPDATE habits.pact_members AS pm
    SET role = 'creator', "updatedAt" = NOW()
    FROM host
    WHERE pm.id = host.id
),
departed AS (
    UPDATE habits.pact_members AS pm
    SET role = 'partner', status = 'left', "leftAt" = NOW(), "updatedAt" = NOW()
    FROM host
    WHERE pm."pactId" = $1 AND pm."userId" = $2
)
UPDATE habits.pacts AS p
SET "creatorUserId" = host."userId",
    "partnerUserId" = CASE WHEN p."partnerUserId" = host."userId" THEN NULL ELSE p."partnerUserId" END,
    "handedOverAt" = NOW(),
    "updatedAt" = NOW()
FROM host
WHERE p.id = $1
RETURNING p.*
`;

/**
 * A host hands a running pact to a member they chose and stays in it as a partner (#3871). $1 is the
 * pact, $2 its host, $3 the member. One statement, so the pact always has exactly one host: of two at
 * the same moment, the second finds $2 no longer hosting. Writes and returns nothing then, or when the
 * member is no longer active or has deactivated their account.
 *
 * `partnerUserId` names the one partner of a pact between two people. If that was the new host, it is
 * the former one now: whoever is named there ends the pact by leaving when nobody else is in it.
 *
 * Everyone invited so far stays credited to whoever invited them (`invitedByUserId`, by the rule in
 * CREDIT_INVITES_BEFORE_DELETE_SQL), which the solo unlock counts. Requests still waiting may be emailed about once more, because the new host has not
 * heard of them.
 */
export const HAND_PACT_TO_MEMBER_SQL = `
WITH pact AS (
    SELECT id, "handedOverAt" FROM habits.pacts
    WHERE id = $1 AND "creatorUserId" = $2 AND status = 'active'
    FOR UPDATE
),
host AS (
    SELECT pm.id, pm."userId"
    FROM habits.pact_members AS pm
    INNER JOIN pact ON pact.id = pm."pactId"
    INNER JOIN main.users AS u ON u.id = pm."userId"
    WHERE pm."userId" = $3 AND pm."userId" <> $2 AND pm.status = 'active'
        AND NOT COALESCE(u."settingsIsAccountSoftDeleted", false)
    FOR UPDATE OF pm
),
members AS (
    UPDATE habits.pact_members AS pm
    SET role = CASE WHEN pm.id = host.id THEN 'creator' ELSE 'partner' END,
        "invitedByUserId" = COALESCE(pm."invitedByUserId", CASE WHEN pm."createdAt" <= pact."handedOverAt" THEN pm."userId" ELSE $2 END),
        "updatedAt" = NOW()
    FROM host, pact
    WHERE pm."pactId" = pact.id
),
seats AS (
    UPDATE habits.pact_link_seats AS seat
    SET "invitedByUserId" = $2
    FROM host
    WHERE seat."pactId" = $1 AND seat."claimedAt" IS NULL AND seat."invitedByUserId" IS NULL
),
requests AS (
    UPDATE habits.pact_join_requests AS request
    SET "emailReminderSentAt" = NULL
    FROM host
    WHERE request."pactId" = $1 AND request.status = 'pending'
)
UPDATE habits.pacts AS p
SET "creatorUserId" = host."userId",
    "partnerUserId" = CASE WHEN p."partnerUserId" = host."userId" THEN p."creatorUserId" ELSE p."partnerUserId" END,
    "handedOverAt" = NOW(),
    "updatedAt" = NOW()
FROM host
WHERE p.id = $1
RETURNING p.*
`;

/** `PASS_PACT_ON_SQL` for a challenge: $1 is the challenge, $2 the leaving host. */
export const PASS_CHALLENGE_ON_SQL = `
WITH challenge AS (
    SELECT id FROM habits.challenges
    WHERE id = $1 AND "creatorUserId" = $2 AND "handedOverAt" IS NOT NULL
    FOR UPDATE
),
host AS (
    SELECT cm.id, cm."userId"
    FROM habits.challenge_members AS cm
    INNER JOIN challenge ON challenge.id = cm."challengeId"
    INNER JOIN main.users AS u ON u.id = cm."userId"
    WHERE cm."userId" <> $2 AND cm.status = 'active'
    ORDER BY COALESCE(u."settingsIsAccountSoftDeleted", false), cm."joinedAt" ASC, cm.id
    LIMIT 1
    FOR UPDATE OF cm
),
departed AS (
    UPDATE habits.challenge_members AS cm
    SET status = 'left', "updatedAt" = NOW()
    FROM host
    WHERE cm."challengeId" = $1 AND cm."userId" = $2
)
UPDATE habits.challenges AS c
SET "creatorUserId" = host."userId", "handedOverAt" = NOW(), "updatedAt" = NOW()
FROM host
WHERE c.id = $1
RETURNING c.id, c."habitGoalId", c.title, c."joinToken", c."creatorUserId",
    (c.status = 'active' AND c."endDate" >= CURRENT_DATE) AS "isRunning"
`;

export interface IHandedOverPact {
    id: string;
    habitGoalId: string;
    /** The new host. */
    creatorUserId: string;
    status: string;
    /** Missing when the account was deleted: that is marked in a statement of its own (MARK_HANDED_OVER_SQL). */
    handedOverAt?: Date | string | null;
}

export interface IHandedOverChallenge {
    id: string;
    habitGoalId: string;
    title: string | null;
    joinToken: string;
    /** The new host. */
    creatorUserId: string;
    isRunning: boolean;
}
