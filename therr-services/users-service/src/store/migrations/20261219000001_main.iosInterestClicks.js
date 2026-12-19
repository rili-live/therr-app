// One row per opening of an iOS waitlist dialog on habits.therr.com or www.therr.com (#3542).
//
// `ios_interest_click` in GA4 was meant to be the iOS demand number, but between 2026-09-14 and
// 2026-12-17 GA4 recorded a click for only one of the five people who went on to join the
// waitlist (the form only exists inside the dialog the click opens). The page now also posts the
// click here, so the count no longer depends on gtag loading. GA4 keeps its event: the two
// together measure the gap.
//
// No personal data: no email, no IP, no user id. Only which app's page, which CTA on it, and the
// session's first-touch attribution (the same sanitized shape main."emailMarketingSubscribers"
// stores for a waitlist signup).
//
//   brandVariation: which landing page the click came from ('habits' or 'therr'). Provenance for
//                   an ops query only; nothing in the app reads this table, so it is not brand-scoped.
//   location:       which CTA opened the dialog ('hero', 'closer', 'faq', 'home_hero').
//   acquisition:    utm*, referrer, landingPath, surface, or NULL when the session had none.
//
// Idempotent per therr/require-idempotent-migration: a hasTable probe guards createTable. The
// index is declared inside the new table's createTable, so it needs no CONCURRENTLY.

/**
 * @param { import("knex").Knex } knex
 */
exports.up = async (knex) => {
    const exists = await knex.schema.withSchema('main').hasTable('iosInterestClicks');
    if (!exists) {
        await knex.schema.withSchema('main').createTable('iosInterestClicks', (table) => {
            table.uuid('id').primary().notNullable().defaultTo(knex.raw('uuid_generate_v4()'));
            table.string('brandVariation', 32).notNullable().defaultTo('therr');
            table.string('location', 32).notNullable();
            table.jsonb('acquisition');
            table.timestamp('createdAt', { useTz: true }).notNullable().defaultTo(knex.fn.now());

            table.index(['brandVariation', 'createdAt']);
        });
    }
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = async (knex) => {
    await knex.schema.withSchema('main').dropTableIfExists('iosInterestClicks');
};
