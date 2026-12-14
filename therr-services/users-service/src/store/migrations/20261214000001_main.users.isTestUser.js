// Add "isTestUser" to main.users: a label that lets reports tell test accounts from real users.
//
// Set once, at signup, by `createUserHelper` (utilities/testUserDetection.ts) when the app
// reported a Firebase Test Lab device (Google Play's pre-launch report), the email is on
// @cloudtestlabaccounts.com, or the email is on PLAY_CLOSED_TESTER_EMAILS. Reports filter on
// `NOT "isTestUser"`.
//
// A label only. It changes no behaviour, and it is not AccessLevels.TEST_ACCOUNT, which
// sandboxes an account (docs/TEST_ACCOUNTS.md). Accounts created before this column existed
// read false; nothing backfills them.
//
// No index: reports scan main.users anyway, and a boolean that is almost always false is
// not a useful leading edge.
//
// Expand-only: NOT NULL with a constant default is a catalog-only change on Postgres 11+ (no
// table rewrite, no long lock). therr-messaging-automator and therr-ai-automator read
// main.users directly (docs/CROSS_REPO_INTEGRATION.md); a new column cannot break a reader
// that does not select it.
//
// Idempotent per therr/require-idempotent-migration: raw ADD/DROP COLUMN IF [NOT] EXISTS.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = (knex) => knex.raw(`
    ALTER TABLE main.users
        ADD COLUMN IF NOT EXISTS "isTestUser" boolean NOT NULL DEFAULT false
`);

/**
 * @param { import("knex").Knex } knex
 */
exports.down = (knex) => knex.raw(`
    ALTER TABLE main.users
        DROP COLUMN IF EXISTS "isTestUser"
`);
