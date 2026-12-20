// Add "isVisibleToPact" to habits.proofs: may the check-in's pact partners see this proof? (#3160)
//
// Proofs were owner-only until now, and the photos already uploaded were taken under that
// promise, so every existing row reads false and stays owner-only. The check-in handler writes
// true only when an app build that tells the user "your pact can see this photo" sends
// `proofsVisibleToPact`. A partner then still sees it only once moderation marks it
// `auto_verified` (`utilities/checkinProofs.filterProofsForViewer`).
//
// Expand-only. A NOT NULL column with a constant default is a catalog-only change on
// Postgres 11+ (no rewrite, no long lock). No index: reads go by "checkinId" and filter in code.
// habits.proofs is not among the tables the two automators read (docs/CROSS_REPO_INTEGRATION.md).
//
// Migrations run after the rollout, so `ProofsStore.createMany` writes a row again without the
// column on pg 42703.
//
// Idempotent per therr/require-idempotent-migration: raw ADD/DROP COLUMN IF [NOT] EXISTS.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = (knex) => knex.raw(`
    ALTER TABLE habits.proofs
        ADD COLUMN IF NOT EXISTS "isVisibleToPact" boolean NOT NULL DEFAULT false
`);

/**
 * @param { import("knex").Knex } knex
 */
exports.down = (knex) => knex.raw(`
    ALTER TABLE habits.proofs
        DROP COLUMN IF EXISTS "isVisibleToPact"
`);
