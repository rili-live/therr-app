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
import { HABITS_COMPARE_COMPETITORS, buildHabitsComparePageViewContext } from '../utilities/habitsComparePages';
import { renderHabitsLlmsTxt } from '../utilities/habitsLlmsTxt';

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
const compiledCompare = hbs.handlebars.compile(fs.readFileSync(path.join(__dirname, '../views/habits/compare.hbs'), 'utf8'));
const COACHES_HBS = fs.readFileSync(path.join(__dirname, '../views/habits/coaches.hbs'), 'utf8');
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

    it('stops saying "from January 1" once January 1 is here', () => {
        const fromJan1 = /from January 1|desde el 1 de enero|dès le 1er janvier/;
        expect(render(locale, new Date('2026-12-31T23:59:59Z'))).toMatch(fromJan1);
        expect(render(locale, new Date('2027-01-01T00:00:00Z'))).not.toMatch(fromJan1);
        expect(render(locale, new Date('2027-01-10T12:00:00Z'))).toMatch(/starting today|desde hoy|dès aujourd'hui/);
    });
});

// A check-in is saved on the first tap; a photo or note is something you can add (#3587).
const PROOF_ON_EVERY_CHECKIN = new RegExp([
    // English
    'on every check-in', 'every (daily )?check-in (takes|carries|has)', 'each check-in (carries|takes|has)', 'check-ins carry proof',
    'check[- ]?in (today |daily |each day |on each habit )?with (a )?photo', 'a tap plus a photo', 'check-in carries a photo', 'and attach a photo',
    // Spanish
    'en cada registro', '(cada|todos los) registros?( diarios?)? llevan?', 'registro( diario| hoy| cada día)? con una foto',
    'un toque más una foto', 'lleva una foto', 'y agregas una foto',
    // French
    'à chaque suivi', 'chaque suivi( quotidien)? (comporte|inclut|porte)', "suivi( aujourd'hui| chaque jour)? avec une photo",
    'un toucher plus une photo', 'porte une photo', 'et tu joins une photo',
].join('|'), 'i');

describe('proof is optional', () => {
    const oneLine = (html: string) => html.replace(/\s+/g, ' ');

    it.each([
        'Every daily check-in takes a photo or a note',
        'A photo or note on every check-in',
        'Todos los registros diarios llevan una foto o una nota',
        'Chaque suivi quotidien inclut une photo ou une note',
    ])('the pattern catches the retired wording: %s', (sample) => {
        expect(sample).toMatch(PROOF_ON_EVERY_CHECKIN);
    });

    it.each(HABITS_LANDING_LOCALES.map((config) => config.locale))('on the landing page (%s)', (locale) => {
        expect(oneLine(render(locale))).not.toMatch(PROOF_ON_EVERY_CHECKIN);
    });

    it.each(HABITS_LANDING_LOCALES.flatMap((config) => HABITS_COMPARE_COMPETITORS.map((app) => [config.locale, app] as const)))(
        'on the comparison page (%s, %s)',
        (locale, app) => {
            const html = compiledCompare(buildHabitsComparePageViewContext(locale, app, { freeHabitLimit: 3, now: OUTSIDE_SEASON }));
            expect(oneLine(html)).not.toMatch(PROOF_ON_EVERY_CHECKIN);
        },
    );

    // The blog is left out: its copy is generated from therr-landing and is fixed there.
    it('on the coaches page and in llms.txt', () => {
        expect(oneLine(COACHES_HBS)).not.toMatch(PROOF_ON_EVERY_CHECKIN);
        expect(oneLine(LLMS_TXT)).not.toMatch(PROOF_ON_EVERY_CHECKIN);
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

// The Founder Pass is sold until the end of 2027-01-31, US Pacific (HABITS_FOUNDER_PASS_ENDS_AT).
const LAST_MINUTE_OF_SALE = new Date('2027-02-01T07:59:00Z');
const AFTER_SALE = new Date('2027-02-01T08:00:00Z');
const FOUNDER_MENTION = /Founder|Fundador|Fondateur|\$20|20 \$|31 (de )?(enero|janvier)|January 31/i;

describe.each(HABITS_LANDING_LOCALES.map((config) => config.locale))('habits landing after the Founder Pass sale (%s)', (locale) => {
    const html = render(locale, AFTER_SALE);
    const jsonLd = JSON.parse((html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) as RegExpMatchArray)[1]);
    const graph: any[] = jsonLd['@graph'];

    // What a visitor reads: markup comments, styles and scripts mention `.founder-card` by name.
    const visible = text(html.replace(/<!--[\s\S]*?-->/g, '').replace(/<style[\s\S]*?<\/style>/g, ''));

    it('stops offering the pass anywhere on the page or in its structured data', () => {
        expect(visible).not.toMatch(FOUNDER_MENTION);
        expect(JSON.stringify(jsonLd)).not.toMatch(FOUNDER_MENTION);
        expect(html).not.toContain('id="founder-offer"');
        expect(html).not.toContain('href="#founder-offer"');
    });

    it('lists only the free offer, and FAQ markup only for questions still on the page', () => {
        const app = graph.find((node) => node['@type'] === 'MobileApplication');
        expect(app.offers).toHaveLength(1);
        expect(app.offers[0].price).toBe('0');
        const faq = graph.find((node) => node['@type'] === 'FAQPage');
        faq.mainEntity.forEach((question: any) => {
            expect(text(html)).toContain(question.name.replace(/<[^>]+>/g, '').slice(0, 20));
        });
    });

    it('still states the free tier from config', () => {
        expect(text(html)).toMatch(/\b3\b/);
    });

    it('keeps the pass up to the last minute of the sale', () => {
        const during = render(locale, LAST_MINUTE_OF_SALE);
        expect(during).toContain('id="founder-offer"');
        expect(text(during)).toMatch(FOUNDER_MENTION);
    });
});

describe('habits-llms.txt', () => {
    const vars = { freeHabitLimit: 7, referralFriendCount: 4, referralActiveDays: 5 };
    const during = renderHabitsLlmsTxt(LLMS_TXT, { ...vars, now: LAST_MINUTE_OF_SALE });
    const after = renderHabitsLlmsTxt(LLMS_TXT, { ...vars, now: AFTER_SALE });

    it('makes the same claims as the page', () => {
        [during, after].forEach((rendered) => {
            expect(rendered).not.toMatch(/partner is required|requires an accountability partner|free for life|no subscription/i);
            expect(rendered).toMatch(/Referral reward/);
        });
        expect(during).toMatch(/Founder Pass/);
    });

    it('fills every placeholder, and takes the limits from config rather than the text', () => {
        [during, after].forEach((rendered) => {
            expect(rendered).not.toMatch(/\{\{|\}\}/);
            expect(rendered).toContain('up to 7 active habits');
            expect(rendered).toContain('4 new friends');
            expect(rendered).toMatch(/on 5\s+different days/);
            expect(rendered).not.toMatch(/\n\n\n/);
        });
    });

    it('drops the Founder Pass once it is no longer sold', () => {
        expect(after).not.toMatch(FOUNDER_MENTION);
    });

    // The prose facts, against docs/FEATURES.md (#3290). Assistants quote this file as-is.
    it.each([['during the sale', during], ['after the sale', after]])('states the facts in FEATURES.md (%s)', (_, rendered) => {
        const flat = rendered.replace(/\s+/g, ' ');

        // Plus is on sale, so the file names it with both prices, whether or not the pass is sold.
        expect(flat).toContain('Optional Plus subscription: $24.99 a year');
        expect(flat).toContain('$3.99 a month');
        // The web app is a platform; there is still no iOS app.
        expect(flat).toContain('Platforms: Android');
        expect(flat).toContain('and the web, in any browser, iPhone included');
        expect(flat).toContain('An iOS app is planned');
        // Proof is optional, a pact seats up to six, and a habit need not be daily.
        expect(flat).toContain('Checking in takes one tap');
        expect(flat).not.toMatch(/each (daily )?check-in (attaches|carries)/i);
        expect(flat).toContain('a pact can hold up to six');
        expect(flat).toContain('a number of times a week');
        expect(flat).not.toMatch(/consecutive days/i);
    });
});
