/**
 * Comparison pages for Friends with Habits (#3529): habits.therr.com/vs/habitshare, /vs/habitica,
 * and their Spanish and French versions under /es/vs/ and /fr/vs/.
 *
 * Why separate pages rather than only the landing section: searches for "HabitShare alternative" or
 * "Friends with Habits vs Habitica" name one app, and the landing page's title, heading and
 * description are about the product, not that question. Search Console showed every HabitShare-type
 * query on page 3 or lower with zero clicks, while the standalone challenge guides rank around 7–8.
 *
 * The words live in src/habitsCompareLocales/<locale>/dictionary.json (key parity checked by
 * `npm run locales:check`). Rules for the copy, carried over from the landing table:
 *   - Every competitor cell must be something that app's own public listing supports. When you
 *     re-check them, update the date in `ui.footnote` and HABITS_COMPARE_PAGES_UPDATED together.
 *   - Names only, never their logos (nominative use), and keep the no-affiliation line.
 *   - Google Ads' "Unreliable claims" policy covers this host: no unsourced statistics.
 *
 * SLUGS ARE PERMANENT. `habitsComparePages.test.ts` pins every path. Add a competitor by adding a
 * slug; never rename one. The "vs" segment is kept in every language because that is how people
 * search for a comparison in Spanish and French too, and the slug is the other app's own name.
 *
 * Kept out of server-client.tsx so it is unit-testable: importing that file starts an Express listener.
 */
import serialize from 'serialize-javascript';
import { isFounderPassOnSale } from 'therr-js-utilities/constants';
import enUsDictionary from '../habitsCompareLocales/en-us/dictionary.json';
import esDictionary from '../habitsCompareLocales/es/dictionary.json';
import frCaDictionary from '../habitsCompareLocales/fr-ca/dictionary.json';
import {
    HABITS_LANDING_LOCALES, HABITS_ORIGIN, HabitsLandingLocale, withHabitsLang,
} from './habitsLanding';

type HabitsCompareCopy = typeof enUsDictionary;
export type HabitsCompetitor = keyof HabitsCompareCopy['competitors'];

/** The competitors that get a page, in the order they are linked. Each key is also its slug. */
export const HABITS_COMPARE_COMPETITORS: HabitsCompetitor[] = ['habitshare', 'habitica'];

/** Sitemap lastmod and the Article's dateModified. Bump with the footnote's date when cells are re-checked. */
export const HABITS_COMPARE_PAGES_PUBLISHED = '2026-12-17';
export const HABITS_COMPARE_PAGES_UPDATED = '2026-12-22';

const COPY: Record<HabitsLandingLocale, HabitsCompareCopy> = {
    'en-us': enUsDictionary,
    es: esDictionary,
    'fr-ca': frCaDictionary,
};

/** Path prefix per locale. Permanent, like the slugs. */
export const HABITS_COMPARE_BASE_PATHS: Record<HabitsLandingLocale, string> = {
    'en-us': '/vs',
    es: '/es/vs',
    'fr-ca': '/fr/vs',
};

/** The table rows, in render order. Each has a label in `ui.rows` and a cell per app. */
const ROW_KEYS = ['partner', 'proof', 'streak', 'price', 'platforms'] as const;

const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.therr.habits';
const OG_IMAGE_URL = `${HABITS_ORIGIN}/assets/images/habits-og-image.png`;
const ORGANIZATION_ID = 'https://www.therr.app/#organization';

const LOCALES = HABITS_LANDING_LOCALES.map((config) => config.locale);
const DEFAULT_LOCALE: HabitsLandingLocale = 'en-us';

const getLocaleConfig = (locale: HabitsLandingLocale) => HABITS_LANDING_LOCALES
    .find((config) => config.locale === locale) as typeof HABITS_LANDING_LOCALES[number];

const fill = (value: string, vars: Record<string, string | number>): string => value
    .replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole));

const toUrl = (path: string) => `${HABITS_ORIGIN}${path}`;

export const getHabitsComparePagePath = (locale: HabitsLandingLocale, competitor: HabitsCompetitor): string => (
    `${HABITS_COMPARE_BASE_PATHS[locale]}/${competitor}`
);

export interface IHabitsCompareRouteMatch { locale: HabitsLandingLocale; competitor: HabitsCompetitor }

// Built once: every servable path, so matching is a lookup and an unknown slug falls through to the 404.
const ROUTES = new Map<string, IHabitsCompareRouteMatch>();
LOCALES.forEach((locale) => {
    HABITS_COMPARE_COMPETITORS.forEach((competitor) => {
        ROUTES.set(getHabitsComparePagePath(locale, competitor), { locale, competitor });
    });
});

/** Every page path, for the sitemap and the tests. */
export const HABITS_COMPARE_PATHS = Array.from(ROUTES.keys());

/** The comparison a path serves, or null. A trailing slash is tolerated, and the slug is case-insensitive. */
export const matchHabitsComparePath = (pathname: string): IHabitsCompareRouteMatch | null => {
    const normalized = (pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname).toLowerCase();
    return ROUTES.get(normalized) || null;
};

const hreflangAlternates = (competitor: HabitsCompetitor) => [
    ...LOCALES.map((locale) => ({ hreflang: getLocaleConfig(locale).hreflang, href: toUrl(getHabitsComparePagePath(locale, competitor)) })),
    { hreflang: 'x-default', href: toUrl(getHabitsComparePagePath(DEFAULT_LOCALE, competitor)) },
];

/** Links from the landing page's comparison section to each full page, in that locale. */
export const getHabitsCompareLandingLinks = (locale: HabitsLandingLocale) => HABITS_COMPARE_COMPETITORS.map((competitor) => {
    const { name } = COPY[locale].competitors[competitor];
    return {
        href: getHabitsComparePagePath(locale, competitor),
        label: fill(COPY[locale].ui.landingLink, { competitor: name }),
    };
});

/**
 * Everything habits/compare.hbs needs for one competitor and locale.
 *
 * `freeHabitLimit` comes from the same constant the landing page and users-service use, so the
 * free tier is never misquoted. The Founder Pass is mentioned only while it is on sale: these pages
 * are permanent, and the pass stops being sold on a fixed date.
 */
export const buildHabitsComparePageViewContext = (
    locale: HabitsLandingLocale,
    competitor: HabitsCompetitor,
    { freeHabitLimit, now = new Date() }: { freeHabitLimit: number | string; now?: Date },
) => {
    const config = getLocaleConfig(locale);
    const { ui, competitors } = COPY[locale];
    const them = competitors[competitor];
    const vars = { competitor: them.name, freeHabitLimit };
    const founderOnSale = isFounderPassOnSale(now.getTime());

    const path = getHabitsComparePagePath(locale, competitor);
    const canonicalUrl = toUrl(path);
    const heading = them.title;
    const description = them.metaDescription;

    const fwhCell = (row: typeof ROW_KEYS[number]) => (row === 'price' && founderOnSale
        ? fill(ui.fwhCells.priceFounder, vars)
        : fill(ui.fwhCells[row], vars));

    const rows = ROW_KEYS.map((row) => ({
        label: ui.rows[row],
        fwh: fwhCell(row),
        them: them.cells[row],
    }));

    const isFreeAnswer = [fill(ui.faqShared.isFree.answer, vars), founderOnSale ? ui.faqShared.founderNote : '']
        .filter(Boolean).join(' ');

    // Render order, and the FAQPage JSON-LD is built from this same list: Google ignores (and can
    // penalise) FAQ markup whose answers are not visible on the page.
    const faq = [
        ...them.faq,
        { question: ui.faqShared.isFree.question, answer: isFreeAnswer },
        ui.faqShared.iphone,
    ];

    const breadcrumbs = [
        { name: ui.homeLabel, url: toUrl(config.path) },
        { name: heading, url: canonicalUrl },
    ];

    const jsonLd = {
        '@context': 'https://schema.org',
        '@graph': [
            {
                '@type': 'BreadcrumbList',
                itemListElement: breadcrumbs.map((crumb, index) => ({
                    '@type': 'ListItem', position: index + 1, name: crumb.name, item: crumb.url,
                })),
            },
            {
                '@type': 'Organization',
                '@id': ORGANIZATION_ID,
                name: 'Therr, Inc.',
                url: 'https://www.therr.app/',
            },
            {
                '@type': 'Article',
                '@id': `${canonicalUrl}#article`,
                headline: heading,
                description,
                inLanguage: config.htmlLang,
                datePublished: HABITS_COMPARE_PAGES_PUBLISHED,
                dateModified: HABITS_COMPARE_PAGES_UPDATED,
                author: { '@id': ORGANIZATION_ID },
                publisher: { '@id': ORGANIZATION_ID },
                mainEntityOfPage: canonicalUrl,
                url: canonicalUrl,
                image: OG_IMAGE_URL,
                about: {
                    '@type': 'MobileApplication',
                    '@id': `${HABITS_ORIGIN}/#app`,
                    name: 'Friends with Habits',
                    applicationCategory: 'LifestyleApplication',
                    operatingSystem: 'Android',
                    installUrl: PLAY_STORE_URL,
                },
                // The other app is named, not described as a product we offer: no Offer or rating.
                mentions: { '@type': 'SoftwareApplication', name: them.name },
            },
            {
                '@type': 'FAQPage',
                '@id': `${canonicalUrl}#faq`,
                inLanguage: config.htmlLang,
                isPartOf: { '@id': `${canonicalUrl}#article` },
                mainEntity: faq.map((entry) => ({
                    '@type': 'Question',
                    name: entry.question,
                    acceptedAnswer: { '@type': 'Answer', text: entry.answer },
                })),
            },
        ],
    };

    return {
        htmlLang: config.htmlLang,
        ogLocale: config.ogLocale,
        ogLocaleAlternates: HABITS_LANDING_LOCALES.filter((other) => other.locale !== locale).map((other) => other.ogLocale),
        homePath: config.path,
        // The shared footer partial reads this; it carries the localized challenges hub link.
        footerCopy: config.copy.footer,
        languageLinks: HABITS_LANDING_LOCALES.map((other) => ({
            href: getHabitsComparePagePath(other.locale, competitor),
            hreflang: other.hreflang,
            label: other.shortLabel,
            isCurrent: other.locale === locale,
        })),
        ui: {
            ...ui,
            chooseThem: fill(ui.chooseThem, vars),
            footnote: fill(ui.footnote, vars),
            tableCaption: fill(ui.table.caption, vars),
        },
        title: `${heading}${ui.brandSuffix}`,
        heading,
        description,
        summary: them.summary,
        competitorName: them.name,
        canonicalUrl,
        hreflangAlternates: hreflangAlternates(competitor),
        intro: them.intro,
        rows,
        chooseUs: them.chooseUs,
        chooseThemList: them.chooseThem,
        differences: them.differences,
        faq,
        others: HABITS_COMPARE_COMPETITORS.filter((other) => other !== competitor).map((other) => ({
            href: getHabitsComparePagePath(locale, other),
            label: fill(ui.otherLink, { competitor: competitors[other].name }),
        })),
        // No UTM tags: an internal link must not overwrite the visitor's real source.
        registerHref: withHabitsLang('/register', locale),
        storeUrl: PLAY_STORE_URL,
        pageDataJson: serialize({ pagePath: path, locale: config.code, competitor }, { isJSON: true }),
        jsonLd: serialize(jsonLd, { isJSON: true, space: 2 }),
    };
};

/** Sitemap entries for every comparison page, with its hreflang siblings and its real content date. */
export const getHabitsCompareSitemapEntries = () => Array.from(ROUTES.entries()).map(([path, match]) => ({
    loc: toUrl(path),
    lastmod: HABITS_COMPARE_PAGES_UPDATED,
    priority: '0.7',
    changefreq: 'monthly',
    alternates: hreflangAlternates(match.competitor),
}));
