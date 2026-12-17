/**
 * Canonical URL for a space page's locale variants (#3531).
 *
 * Every space page is served at three URLs: `/spaces/...`, `/es/spaces/...` and
 * `/fr/spaces/...`. Only the page chrome is translated. The title ("<name> in <city>"),
 * the meta description, the FAQ JSON-LD and the place's own text are the same on all
 * three, so the `/es` and `/fr` URLs are duplicates of the English one. When each was
 * self-canonical, Google indexed and ranked them separately, splitting the signal of a
 * single place across three results.
 *
 * Until a space has text written for the URL's locale (#3530 proposes translating the
 * fixed words), its locale variants point canonical at the English URL, as the guides
 * already do (see `renderGuideView`). hreflang alternates are still emitted, so the
 * language cluster stays discoverable once that text exists.
 */

const DEFAULT_LOCALE = 'en-us';

/**
 * Whether a space page at `urlLocale` serves text written for that locale.
 *
 * No space does yet outside English: the generated title, description and FAQ are
 * English, and a space's `locale` column records the language its owner wrote in, not a
 * translation. This is the single place to change once localized space text exists.
 */
export const spaceHasLocalizedContent = (urlLocale?: string): boolean => !urlLocale || urlLocale === DEFAULT_LOCALE;

interface ISpaceCanonicalLocaleVars {
    canonicalPath: string;
    hreflangEn: string;
}

/**
 * The canonical path for a space page: its own URL in English, otherwise the English URL.
 */
export const resolveSpaceCanonicalPath = (urlLocale: string | undefined, localeVars: ISpaceCanonicalLocaleVars): string => (
    spaceHasLocalizedContent(urlLocale) ? localeVars.canonicalPath : localeVars.hreflangEn
);
