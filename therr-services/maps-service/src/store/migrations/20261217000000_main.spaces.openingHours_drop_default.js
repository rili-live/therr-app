// Stop publishing placeholder opening hours for spaces nobody entered hours for (#3537).
//
// 20231003154643_main.spaces.js gave "openingHours" a default of
// { schema: ['Mo-Su 09:00-20:00'], timezone: 'CDT', isConfirmed: false }, so every insert
// that left the column out was published as open 9:00-20:00 every day — on the web page,
// in the JSON-LD and FAQ Google reads, and in the app. It also kept
// scripts/import-spaces/enrich-metadata.ts from filling real hours, because that only
// fills rows where "openingHours" IS NULL.
//
// This migration only drops the default. Rows that already hold the placeholder are cleared
// by a one-off ops step after a production count (docs/WORK_IN_PROGRESS.md → Manual
// Operational Follow-ups), so that UPDATE is reviewed before it runs and isn't replayed
// by every local or test database that runs migrations.
//
// Idempotent: DROP DEFAULT on a column with no default is a no-op.

exports.up = (knex) => knex.raw(`
    ALTER TABLE main.spaces ALTER COLUMN "openingHours" DROP DEFAULT
`);

exports.down = (knex) => knex.raw(`
    ALTER TABLE main.spaces ALTER COLUMN "openingHours"
    SET DEFAULT '{"schema":["Mo-Su 09:00-20:00"],"timezone":"CDT","isConfirmed":false}'::jsonb
`);
