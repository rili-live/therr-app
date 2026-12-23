/**
 * Localization for the Friends with Habits account pages (habits.therr.com/register, /login,
 * /verify-account, /verify-phone and /logout).
 *
 * Every page that leads here is in English, Spanish and French, so these are too (#3622, #3623). Copy
 * lives in the landing dictionaries (src/habitsLocales/<locale>/dictionary.json → `auth`), kept in
 * parity by `npm run locales:check`. The language is `?lang=` (the pages that link here add it, see
 * withHabitsLang), then the remembered cookie, then Accept-Language, then English.
 *
 * Kept out of server-client.tsx so it is unit-testable: importing that file starts an Express listener.
 */
import serialize from 'serialize-javascript';
import {
    HabitsLandingLocale,
    buildHabitsLocaleCookie,
    getHabitsLandingLocaleByCode,
    getHabitsLandingLocaleConfig,
    parseHabitsAcceptLanguage,
    readHabitsLocaleCookie,
    withHabitsLang,
} from './habitsLanding';
import { getHabitsChallengeTemplateNames } from './habitsChallengePages';

export type HabitsAuthPage = 'register' | 'login' | 'verifyAccount' | 'verifyPhone' | 'logout';

/**
 * The page's language, and the cookie that remembers it when there is one to set.
 *
 * A `?lang=` that brought the visitor here is remembered, because the steps after sign-up (the
 * verification link, the web app) carry no language in their URLs. It never replaces an earlier
 * choice: that one was made on purpose, with the landing page's switcher.
 */
export const resolveHabitsAuthLocale = ({ langParam, cookieHeader, acceptLanguage }: {
    langParam?: unknown;
    cookieHeader?: string | null;
    acceptLanguage?: string | null;
}): { locale: HabitsLandingLocale; setCookie?: string } => {
    const requested = getHabitsLandingLocaleByCode(typeof langParam === 'string' ? langParam : null);
    const remembered = readHabitsLocaleCookie(cookieHeader);
    if (requested) {
        return { locale: requested, setCookie: remembered ? undefined : buildHabitsLocaleCookie(requested) };
    }
    return { locale: remembered || parseHabitsAcceptLanguage(acceptLanguage) || 'en-us' };
};

/** Everything an account page's view (views/habits/) needs besides the API base and canonical URL. */
export const buildHabitsAuthViewContext = (page: HabitsAuthPage, locale: HabitsLandingLocale) => {
    const config = getHabitsLandingLocaleConfig(locale);
    const copy = config.copy.auth[page];

    return {
        t: copy,
        htmlLang: config.htmlLang,
        title: copy.title,
        description: copy.description,
        footerCopy: config.copy.footer,
        loginHref: withHabitsLang('/login', locale),
        registerHref: withHabitsLang('/register', locale),
        // serialize-javascript escapes <, > and /, so these are safe inside <script>.
        localeJson: serialize(locale, { isJSON: true }),
        scriptCopyJson: serialize(copy, { isJSON: true }),
        // 'lang=es', or '' in English: for the links the page's script builds.
        langQueryJson: serialize(withHabitsLang('', locale).slice(1), { isJSON: true }),
        // A challenge guide's CTA links to /register with `?template=<templateKey>`; the page names
        // that template so the visitor knows what to pick once they are in the app.
        ...(page === 'register' ? {
            challengeTemplateNamesJson: serialize(getHabitsChallengeTemplateNames(locale), { isJSON: true }),
        } : {}),
    };
};
