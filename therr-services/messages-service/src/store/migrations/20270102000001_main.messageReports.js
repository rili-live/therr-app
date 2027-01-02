// Reports against a single direct message or group message (App Store guideline 1.2, #3228).
//
// main.messageReports — one row per (message, reporter), so a second tap is a no-op. "kind" says
// which table "messageId" points at: 'direct' (main.directMessages) or 'forum' (main.forumMessages).
// "messageText" is a copy taken when the report was filed, so a reviewer sees what was reported.
//
// No foreign key: one column refers to two tables. Account deletion clears rows explicitly, both the
// reports a person filed and the copies of what they wrote (handlers/deleteUserData.ts).
//
// Not a brand-scoped table (not in eslint-config/brand-scoped-tables.js): the handler reads the
// message back under the caller's brand before it writes a row. Same reasoning as
// main.directMessageReactions.
//
// Idempotent per therr/require-idempotent-migration. The indexes are declared inside the new
// table's createTable callback, so none is built against a live table.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = async (knex) => {
    const hasReports = await knex.schema.withSchema('main').hasTable('messageReports');
    if (!hasReports) {
        await knex.schema.withSchema('main').createTable('messageReports', (table) => {
            table.uuid('id').primary().notNullable().defaultTo(knex.raw('uuid_generate_v4()'));
            table.string('kind', 16).notNullable();
            table.uuid('messageId').notNullable();
            table.uuid('reportedUserId').notNullable();
            table.uuid('reportedByUserId').notNullable();
            table.string('reason', 32);
            table.text('messageText').notNullable();

            table.timestamp('createdAt', { useTz: true }).notNullable().defaultTo(knex.fn.now());

            table.unique(['messageId', 'reportedByUserId']);
            // Account deletion, and a reviewer asking what else this person was reported for.
            table.index(['reportedUserId']);
            table.index(['reportedByUserId']);
        });
    }
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = async (knex) => {
    await knex.schema.withSchema('main').dropTableIfExists('messageReports');
};
