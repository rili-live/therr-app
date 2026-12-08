// Add "tokenVersion" to main.users — the per-user session generation that a password
// change bumps to sign the account out everywhere else.
//
// Every id and refresh token carries the version it was minted at (the `tv` claim).
// The refresh handler refuses a refresh token older than the row's version, and the
// gateway refuses an access token older than the version it was told about at the
// change. Tokens minted before this column existed carry no `tv` and count as 0, so
// they keep working until the user's first password change, and not after it.
//
// Expand-only: NOT NULL with a constant default is a catalog-only change on Postgres
// 11+ (no table rewrite, no long lock). therr-messaging-automator and therr-ai-automator
// read main.users directly (docs/CROSS_REPO_INTEGRATION.md); a new column cannot break a
// reader that does not select it.
//
// Idempotent per therr/require-idempotent-migration: raw ADD/DROP COLUMN IF [NOT] EXISTS.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = (knex) => knex.raw(`
    ALTER TABLE main.users
        ADD COLUMN IF NOT EXISTS "tokenVersion" integer NOT NULL DEFAULT 0
`);

/**
 * @param { import("knex").Knex } knex
 */
exports.down = (knex) => knex.raw(`
    ALTER TABLE main.users
        DROP COLUMN IF EXISTS "tokenVersion"
`);
