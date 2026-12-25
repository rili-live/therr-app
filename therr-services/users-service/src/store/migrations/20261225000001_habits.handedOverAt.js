// When a pact or challenge changed hands (#3728).
//
// Its host changes when the creator deletes their account (handOverSharedHabitsSql) or goes quiet
// (openPactHandoff, pacts only). The referral reward pays a creator for the new people in what they
// created, so without this mark the new host is credited with everyone the previous one brought in.
// ReferralRewardsStore counts only members who joined after it.
//
// Nullable with no default, so existing rows are not rewritten. No index: both tables are reached
// through their id or creator, and this only filters the few rows found.

const TABLES = ['pacts', 'challenges'];

/**
 * @param { import("knex").Knex } knex
 */
exports.up = async (knex) => {
    // eslint-disable-next-line no-restricted-syntax
    for (const table of TABLES) {
        // eslint-disable-next-line no-await-in-loop
        await knex.raw(`ALTER TABLE habits."${table}" ADD COLUMN IF NOT EXISTS "handedOverAt" timestamptz`);
    }
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = async (knex) => {
    // eslint-disable-next-line no-restricted-syntax
    for (const table of TABLES) {
        // eslint-disable-next-line no-await-in-loop
        await knex.raw(`ALTER TABLE habits."${table}" DROP COLUMN IF EXISTS "handedOverAt"`);
    }
};
