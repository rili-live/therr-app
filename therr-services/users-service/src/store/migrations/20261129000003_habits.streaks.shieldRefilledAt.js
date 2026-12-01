// Add "shieldRefilledAt" to habits.streaks — the Plus Streak Shield's weekly refill
// stamp (#3276, utilities/streakShield.ts).
//
// One freeze comes back to a Plus account's habit at most once every 7 days. The
// refill is applied lazily at the next check-in, so the only thing stopping a second
// refill inside the week is this timestamp. NULL means "never refilled", which is
// every existing row and every free account's row for good.
//
// Expand-only: one nullable column, no default, no backfill. therr-messaging-automator
// reads habits.* for its emails (docs/CROSS_REPO_INTEGRATION.md); a new nullable
// column cannot break a reader that does not select it.
//
// Idempotent per therr/require-idempotent-migration: raw ADD/DROP COLUMN IF [NOT] EXISTS.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = (knex) => knex.raw(`
    ALTER TABLE habits.streaks
        ADD COLUMN IF NOT EXISTS "shieldRefilledAt" timestamptz
`);

/**
 * @param { import("knex").Knex } knex
 */
exports.down = (knex) => knex.raw(`
    ALTER TABLE habits.streaks
        DROP COLUMN IF EXISTS "shieldRefilledAt"
`);
