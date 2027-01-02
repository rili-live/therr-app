// Who sent the invite a pact member is waiting on, apart from who gets credit for it (#3928).
//
// `invitedByUserId` (20261228000002) says who invited somebody *first*, for the solo-habit unlock. The
// reminder about an unanswered invite needs who sent *this* one, and the two differ when a new host
// shares the former host's link again, or lets a past member back in.
//
//   - habits.pact_link_seats.sentByUserId: uuid, nullable. Whoever last shared the link.
//   - habits.pact_members.inviteSentByUserId: uuid, nullable. Copied from the seat when it is claimed, and
//     set when a host approves a past member who has to wait for a free slot. NULL means it is worked out
//     from the handover instead (INVITE_SENT_BY_SQL).
//
// No foreign key and no index, for the same reasons as `invitedByUserId`: the value is only joined to
// main.users, where a deleted account's id finds nobody.
//
// No backfill: nothing says which links were shared again. Those name the former host as before until
// they are shared once more or run out, 14 days at most.
//
// Additive only; neither automator reads these columns.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = async (knex) => {
    await knex.raw('ALTER TABLE habits."pact_members" ADD COLUMN IF NOT EXISTS "inviteSentByUserId" uuid');
    await knex.raw('ALTER TABLE habits."pact_link_seats" ADD COLUMN IF NOT EXISTS "sentByUserId" uuid');
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = async (knex) => {
    await knex.raw('ALTER TABLE habits."pact_link_seats" DROP COLUMN IF EXISTS "sentByUserId"');
    await knex.raw('ALTER TABLE habits."pact_members" DROP COLUMN IF EXISTS "inviteSentByUserId"');
};
