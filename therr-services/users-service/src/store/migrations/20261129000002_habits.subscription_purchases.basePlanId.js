// Add "basePlanId" and "offerId" to habits.subscription_purchases (#3277).
//
// Plus is one Play subscription product with several base plans (`monthly`,
// `annual`) and offers (the 7-day `trial`). The product id alone no longer tells
// a monthly subscriber from an annual one, or a trial start from a full-price one,
// so a price test cannot be read without these. Both come from the verified line
// item's `offerDetails`, never from the client.
//
// Expand-only: two nullable columns, no default, no backfill. Rows written before
// this are monthly subscriptions by construction (it was the only base plan), but
// that is left to queries to assume rather than written in — a guess stored as data
// is indistinguishable from a fact later.
//
// Neither automator reads habits.subscription_purchases (docs/CROSS_REPO_INTEGRATION.md
// lists their store reads), and adding nullable columns cannot break a reader anyway.
//
// Idempotent per therr/require-idempotent-migration: raw ADD/DROP COLUMN IF [NOT] EXISTS.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = (knex) => knex.raw(`
    ALTER TABLE habits.subscription_purchases
        ADD COLUMN IF NOT EXISTS "basePlanId" varchar(64),
        ADD COLUMN IF NOT EXISTS "offerId" varchar(64)
`);

/**
 * @param { import("knex").Knex } knex
 */
exports.down = (knex) => knex.raw(`
    ALTER TABLE habits.subscription_purchases
        DROP COLUMN IF EXISTS "offerId",
        DROP COLUMN IF EXISTS "basePlanId"
`);
