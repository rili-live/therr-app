// A pact seat reserved by a share link, for a friend who has no account yet (#3009).
//
// A pact's creator shares habits.therr.com/claim-pact/<token>; whoever opens it first and signs in
// takes the seat and becomes an ordinary habits.pact_members row. Until then nobody is named.
//
// Why a table of its own rather than a nullable habits.pact_members.userId: membership is read in
// a dozen places (the pact list, check-in crediting, the digest, the free-tier cap, the messaging
// automator), all of which assume a member is a person. Keeping an unclaimed seat out of
// pact_members makes that stay true by construction, as with habits.pact_join_requests.
//
//   token:     the link's secret (uuid v4, the shape /claim-pact/:token and the app already match)
//   expiresAt: after this the link answers 410; sharing it again extends it
//   claimedAt / claimedByUserId: who took the seat. The user goes NULL if they delete their account,
//              so claimedAt alone says whether the link is spent
//
// The partial unique index allows one unclaimed seat per pact: a retried or repeated share returns
// the same link, and a creator cannot mint seats in bulk toward the solo unlock.
//
// Deleting the pact deletes its seats. Nothing outside users-service reads this.
//
// Idempotent per therr/require-idempotent-migration: a hasTable probe guards createTable.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = async (knex) => {
    const exists = await knex.schema.withSchema('habits').hasTable('pact_link_seats');
    if (!exists) {
        await knex.schema.withSchema('habits').createTable('pact_link_seats', (table) => {
            table.uuid('id').primary().notNullable().defaultTo(knex.raw('uuid_generate_v4()'));

            table.uuid('pactId').notNullable()
                .references('id').inTable('habits.pacts')
                .onUpdate('CASCADE')
                .onDelete('CASCADE');
            table.uuid('token').notNullable().unique();
            table.timestamp('expiresAt', { useTz: true }).notNullable();
            table.timestamp('claimedAt', { useTz: true });
            table.uuid('claimedByUserId')
                .references('id').inTable('main.users')
                .onUpdate('CASCADE')
                .onDelete('SET NULL');
            table.timestamp('createdAt', { useTz: true }).notNullable().defaultTo(knex.fn.now());
            table.timestamp('updatedAt', { useTz: true }).notNullable().defaultTo(knex.fn.now());

            table.unique(['pactId'], {
                indexName: 'pact_link_seats_one_unclaimed',
                predicate: knex.whereNull('claimedAt'),
            });
            // Account deletion sets claimedByUserId to NULL by user.
            table.index('claimedByUserId');
        });
    }
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = async (knex) => {
    await knex.schema.withSchema('habits').dropTableIfExists('pact_link_seats');
};
