// Let visitors report that a business has closed or that its listing is out of date.
//
// Reports go through the existing "suggest an edit" flow (main."spaceCorrections"), so they
// need the same agreement as a phone number or website before anything changes. The agreed
// value lands in main.spaces."businessStatus": 'open', 'closed' or 'outdated'
// (SpaceBusinessStatuses in therr-js-utilities). NULL means nobody has reported anything.
//
// It is separate from "isPublic", which scripts/import-spaces/close-spaces.ts clears for a
// closure someone checked by hand. A few visitors agreeing labels a space; it never hides it.
//
// Idempotent: ADD COLUMN IF NOT EXISTS, and DROP ... IF EXISTS before ADD CONSTRAINT. A
// nullable column with no default is a catalog-only change, so main.spaces isn't rewritten.

const CONSTRAINT_NAME = 'chk_space_corrections_field_name';

exports.up = async (knex) => {
    await knex.raw('ALTER TABLE main.spaces ADD COLUMN IF NOT EXISTS "businessStatus" TEXT');
    await knex.raw(`ALTER TABLE main."spaceCorrections" DROP CONSTRAINT IF EXISTS ${CONSTRAINT_NAME}`);
    await knex.raw(`
        ALTER TABLE main."spaceCorrections"
        ADD CONSTRAINT ${CONSTRAINT_NAME}
        CHECK ("fieldName" IN ('phoneNumber', 'websiteUrl', 'openingHours', 'businessStatus'))
    `);
};

// Re-narrowing the CHECK validates existing rows, so status reports have to go first.
exports.down = async (knex) => {
    await knex.raw('DELETE FROM main."spaceCorrections" WHERE "fieldName" = ?', ['businessStatus']);
    await knex.raw(`ALTER TABLE main."spaceCorrections" DROP CONSTRAINT IF EXISTS ${CONSTRAINT_NAME}`);
    await knex.raw(`
        ALTER TABLE main."spaceCorrections"
        ADD CONSTRAINT ${CONSTRAINT_NAME}
        CHECK ("fieldName" IN ('phoneNumber', 'websiteUrl', 'openingHours'))
    `);
    await knex.raw('ALTER TABLE main.spaces DROP COLUMN IF EXISTS "businessStatus"');
};
