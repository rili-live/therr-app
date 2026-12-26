// Add "previousStreak" to habits.pact_streak_days: the pact's shared streak as it stood before this
// day was credited (#3732).
//
// Undoing the check-in that gave a pact its majority takes the day back. The pact's streak can't be
// worked out again from the ledger (a reset leaves no trace of the count before it, nor of the
// longest streak), so it is kept here when the day is credited:
//
//   { "currentPactStreak": 4, "longestPactStreak": 9, "lastPactStreakDate": "2026-12-24" | null }
//
// NULL on days credited before this shipped, and on a day that never moved the streak (one credited
// after a later day). `HabitCheckinsStore.undo` is the only reader.
//
// Expand-only, and a nullable column without a default is a catalog-only change. Neither automator
// reads this table (docs/CROSS_REPO_INTEGRATION.md).
//
// Migrations run after the rollout, so `PactStreakDaysStore.create` writes the row again without the
// column on pg 42703, and the read goes through `to_jsonb(row)`, which works without it.
//
// Idempotent per therr/require-idempotent-migration: raw ADD/DROP COLUMN IF [NOT] EXISTS.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = (knex) => knex.raw(`
    ALTER TABLE habits.pact_streak_days
        ADD COLUMN IF NOT EXISTS "previousStreak" jsonb
`);

/**
 * @param { import("knex").Knex } knex
 */
exports.down = (knex) => knex.raw(`
    ALTER TABLE habits.pact_streak_days
        DROP COLUMN IF EXISTS "previousStreak"
`);
