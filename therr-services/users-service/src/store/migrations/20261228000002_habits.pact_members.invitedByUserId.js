// Who invited each member of a pact whose host handed it to somebody else (#3871).
//
// The solo-habit unlock counts the people a user has invited into the pacts they created
// (PactMembersStore.countDistinctInvitedByCreator), and used to read that off the pact's host. A host
// who hands a pact over and stays would lose everyone they invited, and the new host would gain them.
//
//   - habits.pact_members.invitedByUserId and habits.pact_link_seats.invitedByUserId: uuid, nullable.
//     Written when a pact passes to another host, chosen by the former one or not (see
//     handOverSharedHabitsSql.ts), and copied to the member row when such a seat is claimed. Someone the
//     digest let in without an invite holds their own id. NULL, the usual case, means the current host.
//
// No foreign key: the value is only ever compared with a signed-in user's id, so a deleted account's
// id counts for nobody. No index: the count reaches these rows through the user's own memberships,
// and unclaimed seats are few.
//
// Additive only; neither automator reads these columns.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = async (knex) => {
    await knex.raw('ALTER TABLE habits."pact_members" ADD COLUMN IF NOT EXISTS "invitedByUserId" uuid');
    await knex.raw('ALTER TABLE habits."pact_link_seats" ADD COLUMN IF NOT EXISTS "invitedByUserId" uuid');
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = async (knex) => {
    await knex.raw('ALTER TABLE habits."pact_link_seats" DROP COLUMN IF EXISTS "invitedByUserId"');
    await knex.raw('ALTER TABLE habits."pact_members" DROP COLUMN IF EXISTS "invitedByUserId"');
};
