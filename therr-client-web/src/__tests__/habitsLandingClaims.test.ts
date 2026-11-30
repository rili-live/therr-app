/**
 * @jest-environment jsdom
 */

import fs from 'fs';
import path from 'path';
import hbs from 'hbs';
import {
    HABITS_LANDING_LOCALES,
    HabitsLandingLocale,
    buildHabitsLandingViewContext,
    isHabitsNewYearSeason,
} from '../utilities/habitsLanding';

/**
 * Every claim on habits.therr.com has to be true of the product today (2026-11 audit: #3270, #3278,
 * #3281, #3279). These pin the ones that drifted: a partner described as required after solo habits
 * shipped, a paid unlock called "free", "No subscription" beside a subscription, untraced 95% / 10%
 * statistics, and a referral reward nobody could see before installing.
 */
const PARTIALS_DIR = path.join(__dirname, '../views/partials');
fs.readdirSync(PARTIALS_DIR)
    .filter((file) => file.endsWith('.hbs'))
    .forEach((file) => {
        hbs.handlebars.registerPartial(path.basename(file, '.hbs'), fs.readFileSync(path.join(PARTIALS_DIR, file), 'utf8'));
    });
const compiled = hbs.handlebars.compile(fs.readFileSync(path.join(__dirname, '../views/habits/landing.hbs'), 'utf8'));
const LLMS_TXT = fs.readFileSync(path.join(__dirname, '../_static/habits-llms.txt'), 'utf8');

const OUTSIDE_SEASON = new Date('2026-11-29T12:00:00Z');
const render = (locale: HabitsLandingLocale, now = OUTSIDE_SEASON) => compiled({
    ...buildHabitsLandingViewContext(locale, {
        freeHabitLimit: 3, referralFriendCount: 4, referralActiveDays: 5, now,
    }),
    apiBaseJson: '"https://api.test.therr.com/v1"',
});
const text = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ');

describe.each(HABITS_LANDING_LOCALES.map((config) => config.locale))('habits landing claims (%s)', (locale) => {
    const html = render(locale);
    const body = text((html.match(/<main>[\s\S]*<\/main>/) as RegExpMatchArray)[0]);
    const hero = text((html.match(/<section class="hero">[\s\S]*?<\/section>/) as RegExpMatchArray)[0]);

    it('never says a partner is required', () => {
        expect(html).not.toMatch(/partner is required|requires an accountability partner|obligatorio|obligatoire|requiere un compañero|exige un partenaire/i);
    });

    it('attaches "free" to nothing that costs money', () => {
        expect(html).not.toMatch(/free[- ]for[- ]life|gratis de por vida|gratuit à vie/i);
    });

    it('makes no "no subscription" promise', () => {
        expect(html).not.toMatch(/no subscription|sin suscripci|aucun abonnement|sans abonnement/i);
    });

    it('shows no 95% / 10% statistic', () => {
        expect(body).not.toMatch(/\b95\s?%|\b10\s?%/);
    });

    it('keeps the price out of the hero', () => {
        expect(hero).not.toMatch(/\$\s?20|20\s?\$/);
    });

    it('shows the referral reward with the numbers from config, not typed in', () => {
        const referral = text((html.match(/<section class="referral"[\s\S]*?<\/section>/) as RegExpMatchArray)[0]);
        expect(referral).toMatch(/\b4\b/);
        expect(referral).toMatch(/\b5\b/);
    });

    it('carries the New Year line only inside its window', () => {
        expect(html).not.toContain('id="hero-season"');
        expect(render(locale, new Date('2026-12-26T00:00:00Z'))).toContain('id="hero-season"');
    });
});

describe('isHabitsNewYearSeason', () => {
    it.each([
        ['2026-12-25T23:59:59Z', false],
        ['2026-12-26T00:00:00Z', true],
        ['2027-01-01T08:00:00Z', true],
        ['2027-01-15T23:59:59Z', true],
        ['2027-01-16T00:00:00Z', false],
    ])('%s → %s', (iso, expected) => {
        expect(isHabitsNewYearSeason(new Date(iso))).toBe(expected);
    });
});

describe('habits-llms.txt', () => {
    it('makes the same claims as the page', () => {
        expect(LLMS_TXT).not.toMatch(/partner is required|requires an accountability partner|free for life|no subscription/i);
        expect(LLMS_TXT).toMatch(/Founder Pass/);
        expect(LLMS_TXT).toMatch(/Referral reward/);
    });
});
