// The ledger behind the leaderboard XP a completed check-in pays (#3482).
//
// A completed check-in pays base XP, plus an open-pact bonus and, on the check-in that meets a
// weekly quota, a cadence bonus. Those used to be paid straight onto the leaderboard with
// nothing recording that they had been paid, and deleting the check-in (Undo,
// DELETE /habits/checkins/:id) does not take them back. For today's check-in the per-habit
// streak's `lastCompletedDate` already stops a redo from paying again, but a check-in backdated
// to a day before it does not move the streak, so check-in → undo → check-in on that day paid
// the XP every time.
//
// Each award is claimed here *before* it is paid. The UNIQUE
// (userId, habitGoalId, kind, periodKey) constraint makes a redo, a retry or a second device
// harmless: the second insert conflicts, returns nothing, and pays nothing. Same pattern as
// habits.daily_bonuses.
//
//   kind:      'checkin'      — base XP for the habit's first completion on a day
//              'open-pact'    — the open-pact bonus on that same completion
//              'weekly-quota' — the cadence bonus for meeting a weekly quota
//   periodKey: the habit day (YYYY-MM-DD) for 'checkin' and 'open-pact', the week's Monday for
//              'weekly-quota'. Never a clock value (CLAUDE.md § Sibling Repos, rule 4).
//   checkinId: the check-in that earned it, for tracing only. No foreign key on purpose: the
//              row has to outlive the check-in, or deleting the check-in deletes the record.
//   xp:        the leaderboard XP paid.
//
// habits schema: the leaderboard XP for check-ins only exists for the HABITS app. Nothing
// outside users-service reads it.
//
// Idempotent per therr/require-idempotent-migration: a hasTable probe guards createTable.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = async (knex) => {
    const exists = await knex.schema.withSchema('habits').hasTable('checkin_xp_awards');
    if (!exists) {
        await knex.schema.withSchema('habits').createTable('checkin_xp_awards', (table) => {
            table.uuid('id').primary().notNullable().defaultTo(knex.raw('uuid_generate_v4()'));

            table.uuid('userId').notNullable()
                .references('id').inTable('main.users')
                .onUpdate('CASCADE')
                .onDelete('CASCADE');
            table.uuid('habitGoalId').notNullable()
                .references('id').inTable('habits.habit_goals')
                .onUpdate('CASCADE')
                .onDelete('CASCADE');
            table.string('brandVariation', 32).notNullable().defaultTo('habits');
            table.string('kind', 32).notNullable();
            table.string('periodKey', 16).notNullable();
            table.uuid('checkinId');
            table.integer('xp').notNullable();
            table.timestamp('awardedAt', { useTz: true }).notNullable().defaultTo(knex.fn.now());

            table.unique(['userId', 'habitGoalId', 'kind', 'periodKey']);
        });
    }
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = async (knex) => {
    await knex.schema.withSchema('habits').dropTableIfExists('checkin_xp_awards');
};
