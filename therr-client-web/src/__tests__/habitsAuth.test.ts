/**
 * @jest-environment jsdom
 */

import * as fs from 'fs';
import * as path from 'path';
import hbs from 'hbs';
import { HabitsAuthPage, buildHabitsAuthViewContext, resolveHabitsAuthLocale } from '../utilities/habitsAuth';
import { buildHabitsChallengeHubViewContext } from '../utilities/habitsChallengePages';
import { buildHabitsComparePageViewContext } from '../utilities/habitsComparePages';
import { HabitsLandingLocale, buildHabitsLandingViewContext, withHabitsLang } from '../utilities/habitsLanding';

/** The habits.therr.com account pages in English, Spanish and French (#3622, #3623). */
const VIEW_NAMES: Record<HabitsAuthPage, string> = {
    register: 'register',
    login: 'login',
    verifyAccount: 'verify-account',
    verifyPhone: 'verify-phone',
    logout: 'logout',
};
const PAGES = Object.keys(VIEW_NAMES) as HabitsAuthPage[];
const VIEWS_DIR = path.join(__dirname, '../views');

beforeAll((done) => {
    hbs.registerPartials(path.join(VIEWS_DIR, 'partials'), () => done());
});

const render = (page: HabitsAuthPage, locale: HabitsLandingLocale) => hbs.handlebars
    .compile(fs.readFileSync(path.join(VIEWS_DIR, `habits/${VIEW_NAMES[page]}.hbs`), 'utf8'))({
        ...buildHabitsAuthViewContext(page, locale),
        apiBaseJson: '"https://api.test"',
    });

describe('resolveHabitsAuthLocale', () => {
    it('takes the language of the page that linked here, and remembers it for the steps after sign-up', () => {
        const { locale, setCookie } = resolveHabitsAuthLocale({ langParam: 'es', acceptLanguage: 'en-US' });
        expect(locale).toBe('es');
        expect(setCookie).toContain('habits-locale=es; Path=/');
    });

    it('never replaces a language the visitor already chose', () => {
        expect(resolveHabitsAuthLocale({ langParam: 'es', cookieHeader: 'habits-locale=en' }))
            .toEqual({ locale: 'es', setCookie: undefined });
    });

    it('falls back to the cookie, then the browser, then English, and ignores a bad ?lang=', () => {
        expect(resolveHabitsAuthLocale({ cookieHeader: 'habits-locale=fr', acceptLanguage: 'es' })).toEqual({ locale: 'fr-ca' });
        expect(resolveHabitsAuthLocale({ langParam: 'xx', acceptLanguage: 'es-MX,es;q=0.9' })).toEqual({ locale: 'es' });
        expect(resolveHabitsAuthLocale({ langParam: ['es', 'fr'] })).toEqual({ locale: 'en-us' });
    });
});

describe('withHabitsLang', () => {
    it('adds the language to a link, and leaves English links alone', () => {
        expect(withHabitsLang('/register', 'es')).toBe('/register?lang=es');
        expect(withHabitsLang('/register?template=meditate', 'fr-ca')).toBe('/register?template=meditate&lang=fr');
        expect(withHabitsLang('/register', 'en-us')).toBe('/register');
    });

    it('is on the sign-up links of the landing, guide hub and comparison pages', () => {
        const landing = buildHabitsLandingViewContext('es', { freeHabitLimit: 3, referralFriendCount: 3, referralActiveDays: 7 });
        expect(landing.registerHref).toBe('/register?lang=es');
        expect(landing.loginHref).toBe('/login?lang=es');
        expect(buildHabitsChallengeHubViewContext('fr-ca').registerHref).toBe('/register?lang=fr');
        expect(buildHabitsComparePageViewContext('es', 'habitshare', { freeHabitLimit: 3 }).registerHref).toBe('/register?lang=es');
    });
});

describe.each(PAGES)('the %s page', (page) => {
    it.each([['es', 'es'], ['fr-ca', 'fr-CA']] as [HabitsLandingLocale, string][])('has no English left in %s', (locale, htmlLang) => {
        const html = render(page, locale);
        const english = buildHabitsAuthViewContext(page, 'en-us').t as Record<string, string>;
        const translated = buildHabitsAuthViewContext(page, locale).t as Record<string, string>;

        expect(html).toContain(`<html lang="${htmlLang}">`);
        Object.keys(english).forEach((key) => {
            expect(translated[key]).not.toBe(english[key]);
        });
        // Comments, styles and the shared analytics script aside, nothing hard-coded is left behind.
        const visible = html
            .replace(/<(style|script)[\s\S]*?<\/\1>/g, '')
            .replace(/<!--[\s\S]*?-->/g, '')
            .replace(/<[^>]+>/g, ' ');
        expect(visible).not.toMatch(/\b(the|your|you|account|password|sign|already|with a)\b/i);
    });

    it('uses every string it has, and has every string it uses', () => {
        const source = fs.readFileSync(path.join(VIEWS_DIR, `habits/${VIEW_NAMES[page]}.hbs`), 'utf8');
        const used = new Set(Array.from(source.matchAll(/(?:\{\{\{?t|COPY)\.(\w+)/g)).map((match) => match[1]));
        const keys = Object.keys(buildHabitsAuthViewContext(page, 'en-us').t);
        // The route renders these two through the shared {{title}} and {{description}}.
        expect([...used, 'title', 'description'].sort()).toEqual(keys.sort());
    });

    it('keeps the language on its link to sign in, or to sign up from the sign-in page', () => {
        expect(render(page, 'es')).toContain(`href="/${page === 'login' ? 'register' : 'login'}?lang&#x3D;es"`);
    });
});
