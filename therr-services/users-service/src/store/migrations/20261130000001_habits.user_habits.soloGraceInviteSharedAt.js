// The first-habit solo grace counts a shared invite link (#3267).
//
//   - soloGraceInviteSharedAt: timestamptz, nullable. Set when the user finishes the share-sheet
//     action for their `/invite/<username>` link (POST /habits/user-habits/:id/invite-shared).
//     Sharing the link creates no pact_members row, so before this column it never counted
//     toward keeping the grace habit (handlers/helpers/soloHabitAccess.ts). A stopgap until a
//     link seat (#3009) gives the share a real invite row.
//
// The day-6 reminder that counts down to the end of the grace is claimed in
// habits.onboarding_messages like the rest of the nurture sequence, so it needs no column here.
//
// No index: written by primary key only. Additive only; neither automator reads
// habits.user_habits. Idempotent per therr/require-idempotent-migration.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = async (knex) => {
    await knex.raw('ALTER TABLE habits."user_habits" ADD COLUMN IF NOT EXISTS "soloGraceInviteSharedAt" timestamptz');
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = async (knex) => {
    await knex.raw('ALTER TABLE habits."user_habits" DROP COLUMN IF EXISTS "soloGraceInviteSharedAt"');
};
