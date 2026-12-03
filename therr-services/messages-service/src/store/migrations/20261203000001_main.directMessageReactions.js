// Direct message reactions: the long-press emoji reactions Friends with Habits' pact chat has,
// brought to every 1:1 DM thread.
//
// main.directMessageReactions — at most one reaction per person per message. UNIQUE
// (directMessageId, userId) is what makes "tap a different emoji" a replace rather than a second
// row, and the upsert's ON CONFLICT target. The emoji is one of a closed set
// (DIRECT_MESSAGE_REACTIONS in therr-js-utilities/constants), checked by the handler.
//
// Not a brand-scoped table (not in eslint-config/brand-scoped-tables.js): every row is reached
// through a directMessageId, and main.directMessages already carries the brand — the handler
// only writes a reaction after reading the message back under the caller's brand. Same reasoning
// as main.forumReadStates. Keeping it off that list also keeps it out of
// therr-messaging-automator's mirrored list, which no sibling repo needs: neither automator
// reads DM reactions.
//
// The FK cascades: a DM deleted by account deletion or test-account cleanup takes its reactions
// with it. There is no FK to main.users — users live in users-service's database, not this one —
// so account deletion also clears the user's own reactions explicitly (handlers/deleteUserData.ts).
//
// Idempotent per therr/require-idempotent-migration: a hasTable probe guards createTable, and the
// table is dropped IF EXISTS on the way down. Both indexes are declared inside the new table's
// createTable callback, so neither is built against a live table.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = async (knex) => {
    const hasReactions = await knex.schema.withSchema('main').hasTable('directMessageReactions');
    if (!hasReactions) {
        await knex.schema.withSchema('main').createTable('directMessageReactions', (table) => {
            table.uuid('id').primary().notNullable().defaultTo(knex.raw('uuid_generate_v4()'));
            table.uuid('directMessageId').notNullable()
                .references('id').inTable('main.directMessages')
                .onUpdate('CASCADE')
                .onDelete('CASCADE');
            table.uuid('userId').notNullable();
            table.string('emoji', 16).notNullable();

            table.timestamp('createdAt', { useTz: true }).notNullable().defaultTo(knex.fn.now());
            table.timestamp('updatedAt', { useTz: true }).notNullable().defaultTo(knex.fn.now());

            // Leads on directMessageId: the thread read fetches reactions for a page of messages.
            table.unique(['directMessageId', 'userId']);
            // Account deletion clears one user's reactions.
            table.index(['userId']);
        });
    }
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = async (knex) => {
    await knex.schema.withSchema('main').dropTableIfExists('directMessageReactions');
};
