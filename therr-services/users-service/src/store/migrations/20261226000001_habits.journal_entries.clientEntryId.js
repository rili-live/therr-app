// habits.journal_entries."clientEntryId" — an id the app gives a new entry (#3818).
//
// The app keeps the id when a save is tried again, so an entry that was stored but whose answer never
// arrived is not stored twice. UNIQUE ("userId", "clientEntryId") is what decides it; NULLs are
// distinct, so installed apps that send no id are unaffected.
//
// The index is built CONCURRENTLY because the table is live. That can't run inside a transaction, so
// this file opts out of knex's, and every statement below has to stay safe to run twice.
exports.config = {
    transaction: false,
};

const INDEX_NAME = 'journal_entries_userId_clientEntryId_unique';

/**
 * @param { import("knex").Knex } knex
 */
exports.up = async (knex) => {
    await knex.raw('ALTER TABLE habits.journal_entries ADD COLUMN IF NOT EXISTS "clientEntryId" uuid');

    // A failed concurrent build leaves an INVALID index, which IF NOT EXISTS would skip on the retry.
    const { rows } = await knex.raw(
        `SELECT 1
           FROM pg_class c
           JOIN pg_index i ON i.indexrelid = c.oid
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'habits'
            AND c.relname = ?
            AND NOT i.indisvalid`,
        [INDEX_NAME],
    );
    if (rows.length) {
        await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS habits."${INDEX_NAME}"`);
    }

    await knex.raw(
        `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "${INDEX_NAME}"
         ON habits.journal_entries ("userId", "clientEntryId")`,
    );
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = async (knex) => {
    await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS habits."${INDEX_NAME}"`);
    await knex.raw('ALTER TABLE habits.journal_entries DROP COLUMN IF EXISTS "clientEntryId"');
};
