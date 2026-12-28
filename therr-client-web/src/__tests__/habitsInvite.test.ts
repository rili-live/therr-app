/**
 * @jest-environment jsdom
 */

import fs from 'fs';
import path from 'path';
import hbs from 'hbs';
import { TextDecoder, TextEncoder } from 'util';
import { renderSvgToPng } from '../utilities/habitsChallenge';
import {
    buildHabitsChallengeNotFoundViewContext,
    buildHabitsInviteCardSvg,
    buildHabitsInviteViewContext,
    buildHabitsInviteWebCtaHref,
    getInviterNameFromLookupError,
    resolveHabitsInviteLocale,
    sanitizeInviteHabitName,
} from '../utilities/habitsInvite';
import {
    matchHabitsInviteCardPath,
    matchHabitsInviteRoute,
    splitHabitsInviteLocalePrefix,
} from '../utilities/habitsSubdomainRoutes';
import { HabitsLandingLocale } from '../utilities/habitsLanding';

const PARTIALS_DIR = path.join(__dirname, '../views/partials');
fs.readdirSync(PARTIALS_DIR)
    .filter((file) => file.endsWith('.hbs'))
    .forEach((file) => {
        hbs.handlebars.registerPartial(path.basename(file, '.hbs'), fs.readFileSync(path.join(PARTIALS_DIR, file), 'utf8'));
    });
const inviteTemplate = hbs.handlebars.compile(fs.readFileSync(path.join(__dirname, '../views/habits/invite.hbs'), 'utf8'));

const LOCALES: HabitsLandingLocale[] = ['en-us', 'es', 'fr-ca'];

describe('habits invite landings (#3268)', () => {
    describe('splitHabitsInviteLocalePrefix', () => {
        // A prefixed invite link ('/es/invite/<user>', '/fr-ca/invite/<user>', the shape shareUrls.ts
        // builds for non-habits brands) used to hit the habits allowlist 404.
        it.each([
            ['/es/invite/maya', 'es', '/invite/maya'],
            ['/fr-ca/invite/maya', 'fr', '/invite/maya'],
            ['/fr/invite/link/2a8f9c1e-7b3d-4a2e-9f11-6c5d4e3b2a10', 'fr', '/invite/link/2a8f9c1e-7b3d-4a2e-9f11-6c5d4e3b2a10'],
            ['/es/claim-pact/2a8f9c1e-7b3d-4a2e-9f11-6c5d4e3b2a10', 'es', '/claim-pact/2a8f9c1e-7b3d-4a2e-9f11-6c5d4e3b2a10'],
            ['/invite/maya', null, '/invite/maya'],
        ])('reads %s as %s + %s', (input, localeCode, rest) => {
            const split = splitHabitsInviteLocalePrefix(input);
            expect(split).toEqual({ localeCode, path: rest });
            expect(matchHabitsInviteRoute(split.path)).not.toBeNull();
        });

        it('leaves the landing and challenge-guide paths alone', () => {
            expect(splitHabitsInviteLocalePrefix('/es')).toEqual({ localeCode: null, path: '/es' });
            expect(matchHabitsInviteRoute(splitHabitsInviteLocalePrefix('/es/retos').path)).toBeNull();
        });

        it('maps a share-card path back to the invite it belongs to', () => {
            expect(matchHabitsInviteCardPath('/og/es/invite/maya')).toBe('/es/invite/maya');
            expect(matchHabitsInviteCardPath('/invite/maya')).toBeNull();
        });
    });

    describe('sanitizeInviteHabitName', () => {
        it('keeps an ordinary habit name, slashes and accents included', () => {
            expect(sanitizeInviteHabitName('Leer 20 min/día')).toBe('Leer 20 min/día');
        });

        it('drops anything that is not a string, or looks like a link or markup', () => {
            expect(sanitizeInviteHabitName(['Read'])).toBe('');
            expect(sanitizeInviteHabitName('free money at evil.com')).toBe('');
            expect(sanitizeInviteHabitName('https://evil.example')).toBe('');
            expect(sanitizeInviteHabitName('<script>alert(1)</script>')).toBe('');
        });

        it('collapses whitespace and cuts a long name to one line', () => {
            expect(sanitizeInviteHabitName('  Morning \n run  ')).toBe('Morning run');
            expect(Array.from(sanitizeInviteHabitName('a'.repeat(200)))).toHaveLength(60);
        });
    });

    describe('resolveHabitsInviteLocale', () => {
        it('prefers the path prefix, then ?lang, then the cookie, then Accept-Language', () => {
            expect(resolveHabitsInviteLocale({ localeCode: 'es', acceptLanguage: 'fr-CA' })).toBe('es');
            expect(resolveHabitsInviteLocale({ localeCode: null, langParam: 'fr', acceptLanguage: 'es-MX' })).toBe('fr-ca');
            expect(resolveHabitsInviteLocale({ localeCode: null, cookieHeader: 'habits-locale=es', acceptLanguage: 'fr' })).toBe('es');
            expect(resolveHabitsInviteLocale({ localeCode: null, acceptLanguage: 'es-MX,es;q=0.9' })).toBe('es');
            expect(resolveHabitsInviteLocale({ localeCode: null })).toBe('en-us');
        });
    });

    describe.each(LOCALES)('the invite page in %s', (locale) => {
        const base = {
            locale, inviterName: 'Maya', inviteValue: 'maya', requestPath: '/invite/maya',
        };

        it('names the habit in the headline when the link carries one', () => {
            const context = buildHabitsInviteViewContext({ ...base, kind: 'invite-username', habitName: 'Morning run' });
            expect(context.heading).toContain('Maya');
            expect(context.heading).toContain('Morning run');
        });

        it('falls back to a headline without a habit, and one without a name', () => {
            expect(buildHabitsInviteViewContext({ ...base, kind: 'invite-username', habitName: '' }).heading).toContain('Maya');
            const anonymous = buildHabitsInviteViewContext({
                ...base, kind: 'claim-pact', inviterName: '', habitName: '',
            });
            expect(anonymous.heading).not.toMatch(/\{\w+\}/);
            expect(anonymous.body).not.toMatch(/\{\w+\}/);
        });

        it('always has an og:image, in the page language', () => {
            const context = buildHabitsInviteViewContext({ ...base, kind: 'invite-username', habitName: 'Run' });
            expect(context.ogImageUrl).toMatch(/^https:\/\/habits\.therr\.com\/og\/invite\/maya\?lang=(en|es|fr)&habit=Run$/);
            expect(buildHabitsChallengeNotFoundViewContext(locale, '/c/abc').ogImageUrl).toMatch(/^https:\/\//);
        });

        it('renders with no leftover placeholder and the share card in the head', () => {
            const html = inviteTemplate({
                ...buildHabitsInviteViewContext({ ...base, kind: 'invite-username', habitName: 'Run' }),
                inviterName: 'Maya',
                firstInitial: 'M',
            });
            expect(html).toMatch(/<meta property="og:image" content="https:\/\/habits\.therr\.com\/og\/invite\/maya/);
            expect(html.replace(/<[^>]+>/g, '')).not.toMatch(/\{[a-zA-Z]+\}/);
        });
    });

    describe('the web sign-up link (#3013)', () => {
        const TOKEN = '2a8f9c1e-7b3d-4a2e-9f11-6c5d4e3b2a10';

        it.each([
            ['invite-username', 'maya.r', '/register?invite-code=maya.r'],
            ['invite-link', TOKEN, `/register?invite-token=${TOKEN}`],
            // Nobody to connect to, or a token the gateway would refuse the sign-up over.
            ['invite-username', '', '/register'],
            ['invite-link', '', '/register'],
            ['invite-link', 'not-a-uuid-token', '/register'],
            ['claim-pact', TOKEN, '/login?returnTo=%2Fapp'],
        ] as const)('sends %s "%s" to %s', (kind, value, href) => {
            expect(buildHabitsInviteWebCtaHref(kind, value)).toBe(href);
        });

        it('reaches the button on the rendered page', () => {
            document.body.innerHTML = inviteTemplate(buildHabitsInviteViewContext({
                kind: 'invite-username', locale: 'en-us', inviterName: 'Maya', habitName: '', inviteValue: 'maya', requestPath: '/invite/maya',
            }));
            expect(document.querySelector('.web-option__link')?.getAttribute('href')).toBe('/register?invite-code=maya');
        });
    });

    describe('accepting a pact link on the web (#3009)', () => {
        const TOKEN = '2a8f9c1e-7b3d-4a2e-9f11-6c5d4e3b2a10';
        const mount = (kind: 'claim-pact' | 'invite-username', inviteValue: string, locale: HabitsLandingLocale = 'en-us') => {
            window.localStorage.clear();
            const html = inviteTemplate(buildHabitsInviteViewContext({
                kind, locale, inviterName: 'Maya', habitName: '', inviteValue, requestPath: '/x',
            }));
            document.body.innerHTML = (html.match(/<body>([\s\S]*)<\/body>/) as RegExpMatchArray)[1];
            document.body.querySelectorAll('script').forEach((script) => {
                // eslint-disable-next-line no-new-func
                new Function(script.textContent || '')();
            });
            // jsdom cannot navigate, so keep the click from trying to.
            document.querySelectorAll('.web-option a').forEach((link) => link.addEventListener('click', (e) => e.preventDefault()));
        };
        const pending = () => window.localStorage.getItem('habitsPendingPact');

        it.each(['.web-option__link', '.web-option__signup a'])('remembers the pact when %s is tapped, and not before', (selector) => {
            mount('claim-pact', TOKEN);
            expect(pending()).toBeNull();

            (document.querySelector(selector) as HTMLAnchorElement).click();

            expect(JSON.parse(pending() as string)).toEqual({ token: TOKEN, at: expect.any(Number) });
        });

        it.each<[HabitsLandingLocale, string]>([
            ['en-us', '/register'],
            ['es', '/register?lang=es'],
            ['fr-ca', '/register?lang=fr'],
        ])('sends a friend with no account to sign up, in their language (%s)', (locale, href) => {
            mount('claim-pact', TOKEN, locale);
            expect(document.querySelector('.web-option__signup a')?.getAttribute('href')).toBe(href);
        });

        it('remembers nothing for a malformed token or an ordinary invite', () => {
            mount('claim-pact', 'not-a-uuid-token');
            (document.querySelector('.web-option__link') as HTMLAnchorElement).click();
            expect(pending()).toBeNull();

            mount('invite-username', 'maya');
            expect(document.querySelector('.web-option__signup')).toBeNull();
            (document.querySelector('.web-option__link') as HTMLAnchorElement).click();
            expect(pending()).toBeNull();
        });
    });

    it('leaves no hard-coded English on the Spanish page', () => {
        const html = inviteTemplate({
            ...buildHabitsInviteViewContext({
                kind: 'claim-pact', locale: 'es', inviterName: 'Maya', habitName: '', inviteValue: 'x', requestPath: '/es/claim-pact/x',
            }),
            firstInitial: 'M',
        });
        const main = (html.match(/<main>[\s\S]*<\/main>/) as RegExpMatchArray)[0];
        ['How it works', 'No Android phone', 'Get Friends with Habits', 'Free to install', 'Pick a daily habit', 'New here'].forEach((english) => {
            expect(main).not.toContain(english);
        });
        expect(html).toContain('<html lang="es">');
    });

    it('escapes the inviter and habit on the share card', () => {
        const svg = buildHabitsInviteCardSvg({ locale: 'en-us', inviterName: 'Jane & <John>', habitName: 'Read "daily"' });
        expect(svg).toContain('Jane &amp; &lt;John&gt;');
        expect(svg).not.toContain('<John>');
        expect(svg).toContain('&quot;daily&quot;');
    });

    it('rasterises the share card to a 1200x630 PNG', async () => {
        // jsdom hides Node's text codecs, which resvg needs; the server is plain Node.
        Object.assign(global, { TextEncoder, TextDecoder });
        const png = await renderSvgToPng(
            buildHabitsInviteCardSvg({ locale: 'es', inviterName: 'Maya', habitName: 'Correr' }),
            path.join(__dirname, '../assets/fonts'),
        );
        expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
        expect(png.readUInt32BE(16)).toBe(1200);
        expect(png.readUInt32BE(20)).toBe(630);
    }, 30000);
});

describe('an inviter whose profile is private', () => {
    const refused = { response: { status: 400 } };

    it('is named by the username in the link', () => {
        const match = matchHabitsInviteRoute('/invite/maya')!;
        const inviterName = getInviterNameFromLookupError(match, refused);
        expect(inviterName).toBe('maya');
        const context = buildHabitsInviteViewContext({
            kind: match.kind, locale: 'es', inviterName, habitName: '', inviteValue: match.value, requestPath: '/invite/maya',
        });
        expect(context.heading).toContain('maya');
    });

    it('stays unnamed when the account does not exist or the lookup itself failed', () => {
        const match = matchHabitsInviteRoute('/invite/maya')!;
        expect(getInviterNameFromLookupError(match, { response: { status: 404 } })).toBe('');
        expect(getInviterNameFromLookupError(match, { response: { status: 500 } })).toBe('');
        expect(getInviterNameFromLookupError(match, new Error('timeout'))).toBe('');
    });

    it('never shows the token of an invite link as a name', () => {
        const match = matchHabitsInviteRoute('/invite/link/7c190d44-a023-4131-9161-04971ac5b264')!;
        expect(getInviterNameFromLookupError(match, refused)).toBe('');
    });
});
