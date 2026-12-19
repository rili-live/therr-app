/**
 * @jest-environment jsdom
 */

import fs from 'fs';
import path from 'path';
import hbs from 'hbs';
import {
    HABITS_COMPARE_COMPETITORS,
    HABITS_COMPARE_PAGES_UPDATED,
    HABITS_COMPARE_PATHS,
    HabitsCompetitor,
    buildHabitsComparePageViewContext,
    getHabitsCompareLandingLinks,
    getHabitsComparePagePath,
    getHabitsCompareSitemapEntries,
    matchHabitsComparePath,
} from '../utilities/habitsComparePages';
import { matchHabitsChallengePath } from '../utilities/habitsChallengePages';
import { HABITS_LANDING_LOCALES, HabitsLandingLocale, buildHabitsLandingViewContext } from '../utilities/habitsLanding';

/**
 * Guards for the comparison pages (habits.therr.com/vs/habitshare, /vs/habitica and their /es,
 * /fr siblings, #3529). A renamed slug throws away what Search Console learned about a URL, an
 * incomplete hreflang set is ignored outright, FAQ markup whose answers are not on the page is
 * discarded, and a page that repeats the landing table ranks as a duplicate.
 */
const VIEWS_DIR = path.join(__dirname, '../views/habits');
const PARTIALS_DIR = path.join(__dirname, '../views/partials');
const LLMS_TXT = fs.readFileSync(path.join(__dirname, '../_static/habits-llms.txt'), 'utf8');

fs.readdirSync(PARTIALS_DIR)
    .filter((file) => file.endsWith('.hbs'))
    .forEach((file) => {
        hbs.handlebars.registerPartial(path.basename(file, '.hbs'), fs.readFileSync(path.join(PARTIALS_DIR, file), 'utf8'));
    });
const compareTemplate = hbs.handlebars.compile(fs.readFileSync(path.join(VIEWS_DIR, 'compare.hbs'), 'utf8'));
const landingTemplate = hbs.handlebars.compile(fs.readFileSync(path.join(VIEWS_DIR, 'landing.hbs'), 'utf8'));

const LOCALES = HABITS_LANDING_LOCALES.map((config) => config.locale);
const BEFORE_FOUNDER_END = new Date('2026-12-17T12:00:00Z');
const AFTER_FOUNDER_END = new Date('2027-02-01T08:00:00Z');

const PAGES = LOCALES.flatMap((locale) => HABITS_COMPARE_COMPETITORS.map((competitor) => ({ locale, competitor })));

const render = (locale: HabitsLandingLocale, competitor: HabitsCompetitor, now = BEFORE_FOUNDER_END) => compareTemplate(
    buildHabitsComparePageViewContext(locale, competitor, { freeHabitLimit: 3, now }),
);

const getJsonLd = (html: string) => {
    const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    if (!match) {
        throw new Error('No JSON-LD block found');
    }
    return JSON.parse(match[1]);
};

const visibleText = (html: string) => html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, '\'')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

describe('habits comparison routes', () => {
    it('pins every path, because slugs are permanent', () => {
        expect(HABITS_COMPARE_PATHS.sort()).toEqual([
            '/es/vs/habitica',
            '/es/vs/habitshare',
            '/fr/vs/habitica',
            '/fr/vs/habitshare',
            '/vs/habitica',
            '/vs/habitshare',
        ]);
    });

    it('matches with a trailing slash or capitals, and nothing else', () => {
        expect(matchHabitsComparePath('/vs/habitshare/')).toEqual({ locale: 'en-us', competitor: 'habitshare' });
        expect(matchHabitsComparePath('/vs/HabitShare')).toEqual({ locale: 'en-us', competitor: 'habitshare' });
        expect(matchHabitsComparePath('/fr/vs/habitica')).toEqual({ locale: 'fr-ca', competitor: 'habitica' });
        // Unknown slugs and the bare prefix fall through to the host's 404.
        expect(matchHabitsComparePath('/vs/streaks')).toBeNull();
        expect(matchHabitsComparePath('/vs')).toBeNull();
        expect(matchHabitsComparePath('/fr-ca/vs/habitica')).toBeNull();
    });

    it('does not collide with the challenge guides', () => {
        HABITS_COMPARE_PATHS.forEach((pagePath) => expect(matchHabitsChallengePath(pagePath)).toBeNull());
    });

    it('lists every page in the sitemap with its real date and a full hreflang set', () => {
        const entries = getHabitsCompareSitemapEntries();
        expect(entries.map((entry) => entry.loc).sort())
            .toEqual(HABITS_COMPARE_PATHS.map((pagePath) => `https://habits.therr.com${pagePath}`).sort());
        entries.forEach((entry) => {
            expect(entry.lastmod).toBe(HABITS_COMPARE_PAGES_UPDATED);
            expect(entry.alternates.map((alt) => alt.hreflang)).toEqual(['en', 'es', 'fr', 'x-default']);
        });
    });
});

describe.each(PAGES)('comparison page $locale / $competitor', ({ locale, competitor }) => {
    const html = render(locale, competitor);
    const pagePath = getHabitsComparePagePath(locale, competitor);
    const canonical = `https://habits.therr.com${pagePath}`;

    it('has its own title, description, h1 and a self-referencing canonical', () => {
        expect(html).toContain(`<link rel="canonical" href="${canonical}">`);
        expect(html).toMatch(/<title>[^<]*(HabitShare|Habitica)[^<]*\| Friends with Habits<\/title>/);
        expect(html).toMatch(/<meta name="description" content="[^"]{80,}">/);
        expect((html.match(/<h1>/g) || []).length).toBe(1);
        expect(html).toMatch(new RegExp(`<h1>[^<]*${competitor === 'habitshare' ? 'HabitShare' : 'Habitica'}`));
    });

    it('carries the full hreflang set, x-default included, with absolute URLs', () => {
        const alternates = Array.from(html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g))
            .map((match) => [match[1], match[2]]);
        expect(alternates).toEqual([
            ['en', `https://habits.therr.com/vs/${competitor}`],
            ['es', `https://habits.therr.com/es/vs/${competitor}`],
            ['fr', `https://habits.therr.com/fr/vs/${competitor}`],
            ['x-default', `https://habits.therr.com/vs/${competitor}`],
        ]);
    });

    it('has valid JSON-LD whose FAQ answers are visible on the page', () => {
        const graph = getJsonLd(html)['@graph'];
        const faq = graph.find((node: any) => node['@type'] === 'FAQPage');
        const article = graph.find((node: any) => node['@type'] === 'Article');
        expect(article.url).toBe(canonical);
        expect(faq.mainEntity.length).toBeGreaterThanOrEqual(4);
        const text = visibleText(html);
        faq.mainEntity.forEach((question: any) => {
            expect(text).toContain(question.name);
            expect(text).toContain(question.acceptedAnswer.text);
        });
    });

    it('keeps the no-affiliation line, and names the app without its logo', () => {
        expect(visibleText(html)).toMatch(/not affiliated|no está afiliada|n'y est pas affiliée/);
        expect(html).not.toMatch(/<img[^>]+(habitshare|habitica)/i);
    });

    it('makes none of the retired claims', () => {
        expect(html).not.toMatch(/free[- ]for[- ]life|gratis de por vida|gratuit à vie/i);
        expect(html).not.toMatch(/no subscription|sin suscripci[oó]n|aucun abonnement|sans abonnement/i);
        expect(html).not.toMatch(/partner is required|5,000|\b95\s?%/i);
    });

    it('quotes the free tier from config, not typed in', () => {
        const page = compareTemplate(buildHabitsComparePageViewContext(locale, competitor, { freeHabitLimit: 7, now: BEFORE_FOUNDER_END }));
        expect(visibleText(page)).toMatch(/\b7\b/);
        expect(page).not.toContain('{freeHabitLimit}');
    });

    it('mentions the Founder Pass only while it is on sale', () => {
        expect(html).toMatch(/Founder|Fundador|Fondateur/);
        expect(render(locale, competitor, AFTER_FOUNDER_END)).not.toMatch(/Founder|Fundador|Fondateur/);
    });

    it('is written for its pairing, not the landing table repeated', () => {
        const text = visibleText(html);
        const otherName = competitor === 'habitshare' ? 'Habitica' : 'HabitShare';
        // The other app appears only in the "other comparisons" link, never in this page's body.
        expect(text.split(otherName).length - 1).toBe(1);
        expect(text.length).toBeGreaterThan(3000);
    });
});

describe('the landing page and llms.txt link to every comparison', () => {
    it.each(LOCALES)('landing (%s)', (locale) => {
        const html = landingTemplate({
            ...buildHabitsLandingViewContext(locale, { freeHabitLimit: 3, referralFriendCount: 3, referralActiveDays: 3 }),
            compareLinks: getHabitsCompareLandingLinks(locale),
            apiBaseJson: '"https://api.test.therr.com/v1"',
        });
        HABITS_COMPARE_COMPETITORS.forEach((competitor) => {
            expect(html).toContain(`href="${getHabitsComparePagePath(locale, competitor)}"`);
        });
    });

    it('llms.txt', () => {
        HABITS_COMPARE_COMPETITORS.forEach((competitor) => {
            expect(LLMS_TXT).toContain(`https://habits.therr.com/vs/${competitor}`);
        });
        expect(LLMS_TXT).not.toMatch(/5,000/);
    });
});
