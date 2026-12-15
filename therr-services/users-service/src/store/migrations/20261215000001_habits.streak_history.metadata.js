// Add "metadata" to habits.streak_history: event detail that has no column of its own (#3491).
//
// The streak economy's first measurement step (IAP-01, tracking issue #3490) records streak
// breaks, freezes earned at milestones and where a repair came from. The new event types
// (`broken`, `freeze_earned`) fit the existing columns; `metadata` carries the rest, today a
// repair's `source` (`plus`; `earn-back` and `consumable` later) and a freeze grant's
// `freezesAfter`.
//
// Nullable, no default, no index: older rows read null, and the readers that care
// (the survival and readiness reports) scan by streak or date anyway.
//
// Migrations run after the rollout, so the code tolerates this column being absent:
// `StreaksStore.createHistoryEntry` writes a row again without metadata on pg 42703.
//
// Expand-only. Adding a nullable column is a catalog-only change (no rewrite, no long lock).
// habits.streak_history is not among the tables the two automators read
// (docs/CROSS_REPO_INTEGRATION.md), and a new column cannot break a reader that does not select it.
//
// Idempotent per therr/require-idempotent-migration: raw ADD/DROP COLUMN IF [NOT] EXISTS.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = (knex) => knex.raw(`
    ALTER TABLE habits.streak_history
        ADD COLUMN IF NOT EXISTS "metadata" jsonb
`);

/**
 * @param { import("knex").Knex } knex
 */
exports.down = (knex) => knex.raw(`
    ALTER TABLE habits.streak_history
        DROP COLUMN IF EXISTS "metadata"
`);
