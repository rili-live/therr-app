// Add "adoptedAt" to habits.subscription_purchases.
//
// A Play notification for a token this service has never verified is "adopted" for
// the account that owns the token it links to (`adoptLinkedSubscription`), so a
// resubscribe or plan change made outside the app keeps its premium. That guess is
// wrong when the person who just bought it is signed in to a DIFFERENT account here:
// one Play account resubscribing from a second app account gets a new token linked
// to the first account's, the notification lands seconds before the app's verify
// call, and the buyer was refused with `subscription-already-claimed` for a
// subscription they had just paid for (2026-12-09).
//
// The column records that a row's owner was inferred, not proven by a client. The
// verify handler lets the account that presents the token from the device claim an
// adopted row, and clears the marker, after which the row is as strict as any other.
//
// Expand-only: one nullable column, no default, no backfill. Every existing row is
// treated as client-verified, which keeps today's strict behaviour for all of them.
// Neither automator reads habits.subscription_purchases (docs/CROSS_REPO_INTEGRATION.md).
//
// Idempotent per therr/require-idempotent-migration: raw ADD/DROP COLUMN IF [NOT] EXISTS.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = (knex) => knex.raw(`
    ALTER TABLE habits.subscription_purchases
        ADD COLUMN IF NOT EXISTS "adoptedAt" timestamptz
`);

/**
 * @param { import("knex").Knex } knex
 */
exports.down = (knex) => knex.raw(`
    ALTER TABLE habits.subscription_purchases
        DROP COLUMN IF EXISTS "adoptedAt"
`);
