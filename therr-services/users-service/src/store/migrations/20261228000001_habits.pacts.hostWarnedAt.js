// The warning to a quiet host that their open pact may pass to someone else (#3872,
// handlers/helpers/joinRequestEmailDigest.ts).
//
//   - hostWarnedAt: timestamptz, nullable. When the pact's host was last emailed that warning. The
//     digest sets it with a conditional UPDATE before sending, so a re-run or an overlapping run
//     emails nobody twice. It counts only for the quiet spell it was sent in: a host who was active
//     since, or who took the pact over since, can be warned again.
//
// No index: the digest reaches pacts through their pending join requests, which are few.
//
// Additive only; neither automator reads this column. The pass is the only reader, and it sends no
// warnings until the column exists.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = async (knex) => {
    await knex.raw('ALTER TABLE habits."pacts" ADD COLUMN IF NOT EXISTS "hostWarnedAt" timestamptz');
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = async (knex) => {
    await knex.raw('ALTER TABLE habits."pacts" DROP COLUMN IF EXISTS "hostWarnedAt"');
};
