// Pact buddy requests: "pair me with someone on this habit" (utilities/pactBuddies.ts).
//
// One row per ask. While nobody has been paired with it, a row is `searching` and holds the habit's
// single waiting slot; the asker waits in their own pending pact (`pactId`). The next person on the
// same habit is seated in that pact: the slot's row becomes `matched`, and the newcomer gets a row of
// their own, also `matched`, pointing at the same pact — kept for history and analytics, never read
// to make a decision.
//
//   status: searching | matched | cancelled | expired
//
// `matchKey` is utilities/pactBuddies.ts → getBuddyMatchKey: "t:<templateKey>" or "n:<normalized
// name>", prefixed "test|" for store-review accounts. The partial unique index on it is the whole
// concurrency story: at most one searching row per habit, so two arrivals cannot both take the slot,
// and the loser of the insert retries and pairs with the winner.
//
// `pactId` is nullable because the row is inserted *before* the pact is created — the insert is the
// claim on the slot, and a pact made first would be orphaned whenever the insert lost. A searching
// row with no pact for more than a minute is a dead claim and is expired by the next arrival.
//
// habits schema (not a main.* brand-scoped table): reached only through habits routes, like
// pact_join_requests. Neither automator reads it.
//
// Idempotent per therr/require-idempotent-migration: a hasTable probe guards createTable, and the
// partial index is created IF NOT EXISTS on the table this function creates (exempt from
// therr/require-concurrent-index — it is empty until the migration finishes).

/**
 * @param { import("knex").Knex } knex
 */
exports.up = async (knex) => {
    const exists = await knex.schema.withSchema('habits').hasTable('pact_buddy_requests');
    if (!exists) {
        await knex.schema.withSchema('habits').createTable('pact_buddy_requests', (table) => {
            table.uuid('id').primary().notNullable().defaultTo(knex.raw('uuid_generate_v4()'));

            table.uuid('userId').notNullable()
                .references('id').inTable('main.users')
                .onUpdate('CASCADE')
                .onDelete('CASCADE');
            table.uuid('habitGoalId').notNullable()
                .references('id').inTable('habits.habit_goals')
                .onUpdate('CASCADE')
                .onDelete('CASCADE');
            table.uuid('pactId')
                .references('id').inTable('habits.pacts')
                .onUpdate('CASCADE')
                .onDelete('CASCADE');

            table.string('matchKey', 300).notNullable();
            table.string('status', 20).notNullable().defaultTo('searching');

            table.uuid('matchedUserId')
                .references('id').inTable('main.users')
                .onUpdate('CASCADE')
                .onDelete('SET NULL');
            table.timestamp('matchedAt', { useTz: true });

            table.timestamp('createdAt', { useTz: true }).notNullable().defaultTo(knex.fn.now());
            table.timestamp('updatedAt', { useTz: true }).notNullable().defaultTo(knex.fn.now());

            // The asker's read: "what am I waiting on".
            table.index(['userId', 'status']);
        });
    }

    await knex.raw(`
        CREATE UNIQUE INDEX IF NOT EXISTS pact_buddy_requests_one_searching_per_habit
        ON habits."pact_buddy_requests" ("matchKey")
        WHERE "status" = 'searching'
    `);
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = (knex) => knex.schema.withSchema('habits').dropTableIfExists('pact_buddy_requests');
