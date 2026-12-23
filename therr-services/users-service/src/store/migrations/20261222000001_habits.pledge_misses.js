// Missed pledge weeks and whether the member gave (WORK_IN_PROGRESS § 2.8 Phase A, #2990).
//
// The weekly verdict used to leave nothing behind but a queued push, so there was no way to show
// the miss in the app, to record "Done, I gave", or to work out how often a miss ends in a gift.
// One row per member per missed week:
//
//   weekStart:  the missed week's Monday in the member's own zone (the verdict's `weekStart`)
//   amount, charityKey: the pledge as it stood when the week was judged. A snapshot, so editing or
//               clearing the pledge later does not rewrite what was promised
//   honouredAt: when the member said "Done, I gave", or NULL. Self-reported; no money moves here
//
// A table of its own rather than habits.pact_activities: UNIQUE (pactId, userId, weekStart) makes
// a second digest run or a repeated tap harmless, and pact_activities rows can be written by any
// pact member through the API, with any type and any data.
//
// Deleting the account or the pact deletes the rows. Nothing outside users-service reads this.
//
// Idempotent per therr/require-idempotent-migration: a hasTable probe guards createTable.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = async (knex) => {
    const exists = await knex.schema.withSchema('habits').hasTable('pledge_misses');
    if (!exists) {
        await knex.schema.withSchema('habits').createTable('pledge_misses', (table) => {
            table.uuid('id').primary().notNullable().defaultTo(knex.raw('uuid_generate_v4()'));

            table.uuid('pactId').notNullable()
                .references('id').inTable('habits.pacts')
                .onUpdate('CASCADE')
                .onDelete('CASCADE');
            table.uuid('userId').notNullable()
                .references('id').inTable('main.users')
                .onUpdate('CASCADE')
                .onDelete('CASCADE');
            table.date('weekStart').notNullable();
            table.integer('amount').notNullable();
            table.string('charityKey', 64).notNullable();
            table.timestamp('honouredAt', { useTz: true });
            table.timestamp('createdAt', { useTz: true }).notNullable().defaultTo(knex.fn.now());

            table.unique(['pactId', 'userId', 'weekStart']);
            // Account deletion cascades by user, which the unique index above does not lead on.
            table.index('userId');
        });
    }
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = async (knex) => {
    await knex.schema.withSchema('habits').dropTableIfExists('pledge_misses');
};
