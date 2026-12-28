/**
 * @jest-environment jsdom
 */

/**
 * Behavioral tests for views/habits/register.hbs.
 *
 * This page is the entire reason the paid web arm costs more per signup than the
 * app arm: it is the only place a Google Ads click becomes a row in
 * main."userAcquisition" that a campaign can later be judged by. Before it
 * existed, habits.therr.com had a landing page whose only CTA went to the Play
 * Store, so the "measured arm" measured nothing.
 *
 * The script is executed rather than string-matched because the invariants worth
 * protecting — the honeypot field name, the brand header, and whether the
 * attribution record actually reaches the request body — are all invisible to a
 * substring assertion.
 */

import * as fs from 'fs';
import * as path from 'path';
import hbs from 'hbs';
import { ErrorCodes } from 'therr-js-utilities/constants';
import isValidPassword from 'therr-js-utilities/is-valid-password';
import { buildHabitsAuthViewContext } from '../utilities/habitsAuth';
import { HabitsLandingLocale } from '../utilities/habitsLanding';

const VIEW_PATH = path.join(__dirname, '../views/habits/register.hbs');
const LANDING_PATH = path.join(__dirname, '../views/habits/landing.hbs');
const SERVER_CLIENT_PATH = path.join(__dirname, '../server-client.tsx');
const PARTIALS_DIR = path.join(__dirname, '../views/partials');

const API_BASE = 'https://api.test.therr.com/v1';
const STORAGE_KEY = 'therrUserAcquisition';

beforeAll((done) => {
    hbs.registerPartials(PARTIALS_DIR, () => done());
});

const mountAndRun = (locale: HabitsLandingLocale = 'en-us'): void => {
    const rendered = hbs.handlebars.compile(fs.readFileSync(VIEW_PATH, 'utf8'))({
        ...buildHabitsAuthViewContext('register', locale),
        canonicalUrl: 'https://habits.therr.com/register',
        apiBaseJson: JSON.stringify(API_BASE),
    });
    const body = rendered.match(/<body>([\s\S]*)<\/body>/);
    // The page's own script is the LAST one in the body — matched from the end so
    // an inline partial script added later cannot shadow it.
    const scripts = body && body[1].match(/<script>([\s\S]*?)<\/script>/g);

    if (!body || !scripts || !scripts.length) {
        throw new Error('register.hbs no longer has the expected <body>/<script> structure');
    }

    document.body.innerHTML = body[1];
    const source = (scripts[scripts.length - 1].match(/<script>([\s\S]*?)<\/script>/) as string[])[1];
    // eslint-disable-next-line no-new-func
    new Function(source)();
};

const fillForm = (overrides: Record<string, string | boolean> = {}) => {
    const set = (id: string, value: string) => {
        (document.getElementById(id) as HTMLInputElement).value = value;
    };
    set('email', (overrides.email as string) ?? 'streakqueen@example.com');
    set('password', (overrides.password as string) ?? 'Correct-horse-battery1!');
    set('repeat_password', (overrides.repeatPassword as string) ?? (overrides.password as string) ?? 'Correct-horse-battery1!');
    set('birthdate', (overrides.birthdate as string) ?? '1990-04-01');
    set('sweety_pie', (overrides.website as string) ?? '');
    (document.getElementById('agree') as HTMLInputElement).checked = overrides.agree !== false;
};

const submit = () => {
    document.getElementById('signup-form')?.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
    );
};

const flushPromises = () => new Promise((resolve) => { setTimeout(resolve, 0); });

const lastRequestBody = (fetchMock: jest.Mock) => JSON.parse(fetchMock.mock.calls[0][1].body);

describe('habits register page', () => {
    let fetchMock: jest.Mock;

    beforeEach(() => {
        sessionStorage.clear();
        fetchMock = jest.fn(() => Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ id: 'a-user-id', userName: 'streakqueen' }),
        }));
        (window as any).fetch = fetchMock;
        (window as any).gtag = jest.fn();
    });

    describe('attribution — the reason this page exists', () => {
        it('sends the stored acquisition record with the registration', async () => {
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
                utmSource: 'google',
                utmMedium: 'cpc',
                utmCampaign: 'fwh-web-us-search-2026q3',
                surface: 'habits',
                landingPath: '/',
            }));
            mountAndRun();
            fillForm();
            submit();
            await flushPromises();

            expect(lastRequestBody(fetchMock).userAcquisition).toMatchObject({
                utmCampaign: 'fwh-web-us-search-2026q3',
                surface: 'habits',
            });
        });

        it('registers fine when nothing was captured', async () => {
            // Attribution is advisory. A visitor with storage disabled must still
            // be able to create an account.
            mountAndRun();
            fillForm();
            submit();
            await flushPromises();

            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(lastRequestBody(fetchMock).userAcquisition).toBeUndefined();
        });

        it('survives a corrupted storage value rather than failing the signup', async () => {
            sessionStorage.setItem(STORAGE_KEY, '{not json');
            mountAndRun();
            fillForm();
            submit();
            await flushPromises();

            expect(fetchMock).toHaveBeenCalledTimes(1);
        });
    });

    describe('request shape', () => {
        it('posts to the users endpoint with the habits brand header', async () => {
            mountAndRun();
            fillForm();
            submit();
            await flushPromises();

            const [url, options] = fetchMock.mock.calls[0];

            expect(url).toBe(`${API_BASE}/users-service/users`);
            expect(options.method).toBe('POST');
            // Without this the account is created against the Therr brand and the
            // user cannot sign in to Friends with Habits.
            expect(options.headers['x-brand-variation']).toBe('habits');
        });

        it('sends the honeypot under the exact name the server rejects on', async () => {
            // handlers/users.ts -> createUser 400s any registration carrying a
            // non-empty `website`. A renamed field silently disables spam
            // protection with nothing failing anywhere.
            mountAndRun();
            fillForm();
            submit();
            await flushPromises();

            expect(lastRequestBody(fetchMock)).toHaveProperty('website', '');
        });

        it('sends terms agreement and the marketing preference', async () => {
            mountAndRun();
            fillForm();
            (document.getElementById('marketing') as HTMLInputElement).checked = false;
            submit();
            await flushPromises();

            expect(lastRequestBody(fetchMock)).toMatchObject({
                hasAgreedToTerms: true,
                settingsEmailMarketing: false,
                settingsBirthdate: '1990-04-01',
            });
        });

        it('never sends the repeated password', async () => {
            mountAndRun();
            fillForm();
            submit();
            await flushPromises();

            expect(lastRequestBody(fetchMock)).not.toHaveProperty('repeatPassword');
        });
    });

    describe('invites (#3013)', () => {
        const TOKEN = '2a8f9c1e-7b3d-4a2e-9f11-6c5d4e3b2a10';

        afterEach(() => window.history.replaceState({}, '', '/'));

        const registerFrom = async (search: string) => {
            window.history.replaceState({}, '', `/register${search}`);
            mountAndRun();
            fillForm();
            submit();
            await flushPromises();
            return lastRequestBody(fetchMock);
        };

        it('sends the inviter so the new account is connected to them', async () => {
            expect((await registerFrom('?invite-code=Maya.R')).inviteCode).toBe('maya.r');
        });

        it('sends the token of an emailed or texted invite', async () => {
            expect((await registerFrom(`?invite-token=${TOKEN}`)).inviteToken).toBe(TOKEN);
        });

        it('drops a malformed invite instead of failing the sign-up', async () => {
            const body = await registerFrom('?invite-code=%3Cb%3E&invite-token=nope');
            expect(body).not.toHaveProperty('inviteCode');
            expect(body).not.toHaveProperty('inviteToken');
            expect(body.email).toBe('streakqueen@example.com');
        });
    });

    describe('in Spanish and French (#3622)', () => {
        afterEach(() => window.history.replaceState({}, '', '/'));

        const text = (id: string) => document.getElementById(id)?.textContent;

        it('registers in the page language, so the emails and pushes that follow use it too', async () => {
            mountAndRun('es');
            fillForm();
            submit();
            await flushPromises();

            expect(fetchMock.mock.calls[0][1].headers['x-localecode']).toBe('es');
            expect(lastRequestBody(fetchMock).settingsLocale).toBe('es');
            expect(text('signup-done-text')).toContain('Cuenta creada.');
            expect(document.getElementById('challenge-signin-link')?.getAttribute('href'))
                .toBe('/login?email=streakqueen%40example.com&returnTo=%2Fapp&lang=es');
        });

        it('keeps the language through a challenge sign-up', async () => {
            window.history.replaceState({}, '', '/register?challenge=AbCdEf123456&lang=fr');
            mountAndRun('fr-ca');
            fillForm();
            submit();
            await flushPromises();

            expect(text('signup-done-text')).toContain('rejoindre le défi');
            const link = new URL(
                document.getElementById('challenge-signin-link')?.getAttribute('href') as string,
                'https://habits.therr.com',
            );
            expect(link.searchParams.get('returnTo')).toBe('/c/AbCdEf123456?lang=fr');
            expect(link.searchParams.get('lang')).toBe('fr');
        });

        it('names the guide template as the app does in that language', async () => {
            window.history.replaceState({}, '', '/register?template=meditate&days=30&lang=es');
            mountAndRun('es');
            expect(text('signup-lede')).toContain('toca Nuevo pacto, elige “Meditación”');
        });

        it('translates the duplicate-account error, which the API only sends in English', async () => {
            fetchMock.mockResolvedValueOnce({
                ok: false,
                json: () => Promise.resolve({
                    errorCode: ErrorCodes.USER_EXISTS,
                    message: 'Username and e-mail must be unique. A user already exists.',
                }),
            });
            mountAndRun('es');
            fillForm();
            submit();
            await flushPromises();

            expect(text('signup-error')).toBe('Ese correo ya tiene una cuenta. Inicia sesión.');
            expect(text('signup-submit')).toBe('Crear cuenta');
        });
    });

    describe('client-side gates', () => {
        it.each([
            ['mismatched passwords', { repeatPassword: 'something-else' }],
            ['a password under 8 characters', { password: 'short' }],
            ['unaccepted terms', { agree: false }],
        ])('does not submit on %s', async (_label, overrides) => {
            mountAndRun();
            fillForm(overrides);
            submit();
            await flushPromises();

            expect(fetchMock).not.toHaveBeenCalled();
            expect(document.getElementById('signup-error')?.hasAttribute('hidden')).toBe(false);
        });

        // The page once asked only for 8 characters, so people were refused by the server with
        // "Password is Invalid" and no way to tell why.
        it.each([
            'Abcdef1!',
            'abcdefg1!',
            'ABCDEFG1!',
            'Abcdefgh!',
            'Abcdefg12',
            'Abcde1!',
            'Abcdefg1?',
            'Abcdefg1 ',
            // The shape Safari suggests.
            'tyqmax-3sepXe-nobxyw',
        ])('accepts %s exactly when the server does', async (password) => {
            mountAndRun();
            fillForm({ password });
            submit();
            await flushPromises();

            expect(fetchMock.mock.calls.length === 1).toBe(isValidPassword(password));
        });

        it.each<[HabitsLandingLocale, string]>([
            ['en-us', 'an uppercase letter, a number'],
            ['es', 'una letra mayúscula, un número'],
            ['fr-ca', 'une lettre majuscule, un chiffre'],
        ])('states the whole password rule before and after a refusal (%s)', async (locale, rule) => {
            mountAndRun(locale);
            expect(document.getElementById('password-hint')?.textContent).toContain(rule);
            expect(document.getElementById('password-hint')?.textContent).toMatch(/! (or|o|ou) -/);

            fillForm({ password: 'longenoughbutplain' });
            submit();
            await flushPromises();

            expect(document.getElementById('signup-error')?.textContent).toContain(rule);
        });

        it('brings the error into view, because it sits above a form taller than a phone', async () => {
            mountAndRun();
            const scrollIntoView = jest.fn();
            (document.getElementById('signup-error') as HTMLElement).scrollIntoView = scrollIntoView;
            fillForm({ password: 'short' });
            submit();

            expect(scrollIntoView).toHaveBeenCalledTimes(1);
        });

        it('refuses an under-13 birthdate', async () => {
            const tooYoung = new Date();
            tooYoung.setFullYear(tooYoung.getFullYear() - 8);
            mountAndRun();
            fillForm({ birthdate: tooYoung.toISOString().split('T')[0] });
            submit();
            await flushPromises();

            expect(fetchMock).not.toHaveBeenCalled();
        });

        it('re-enables the button after a server rejection so the user can retry', async () => {
            fetchMock.mockResolvedValueOnce({
                ok: false,
                json: () => Promise.resolve({ message: 'That email is already registered.' }),
            });
            mountAndRun();
            fillForm();
            submit();
            await flushPromises();

            const button = document.getElementById('signup-submit') as HTMLButtonElement;

            expect(button.disabled).toBe(false);
            expect(document.getElementById('signup-error')?.textContent)
                .toBe('That email is already registered.');
        });
    });

    describe('conversion tracking', () => {
        it('fires sign_up only on success — this is what Ads imports', async () => {
            mountAndRun();
            fillForm();
            submit();
            await flushPromises();

            expect((window as any).gtag).toHaveBeenCalledWith('event', 'sign_up', { method: 'habits_web' });
        });

        it('does not fire sign_up when the server rejects the registration', async () => {
            fetchMock.mockResolvedValueOnce({ ok: false, json: () => Promise.resolve({}) });
            mountAndRun();
            fillForm();
            submit();
            await flushPromises();

            const events = (window as any).gtag.mock.calls.map((call: unknown[]) => call[1]);

            expect(events).not.toContain('sign_up');
        });

        it('registers without gtag defined at all', async () => {
            delete (window as any).gtag;
            mountAndRun();
            fillForm();
            submit();
            await flushPromises();

            expect(fetchMock).toHaveBeenCalledTimes(1);
        });
    });
});

describe('signing up from a pact link (#3009)', () => {
    afterEach(() => localStorage.clear());

    it.each([
        ['says signing in joins the pact', true],
        ['says nothing about a pact otherwise', false],
    ])('%s', async (label, hasPact) => {
        (window as any).fetch = jest.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'u1' }) }));
        if (hasPact) {
            localStorage.setItem('habitsPendingPact', JSON.stringify({ token: 't', at: Date.now() }));
        }
        mountAndRun();
        fillForm();
        submit();
        await flushPromises();

        expect(document.getElementById('signup-done-text')?.textContent?.includes('join the pact')).toBe(hasPact);
        // The web app is what redeems it, so sign-in has to end there.
        expect(document.getElementById('challenge-signin-link')?.getAttribute('href')).toContain('returnTo=%2Fapp');
    });

    it('says it in the page language, and keeps that language through sign-in', async () => {
        (window as any).fetch = jest.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'u1' }) }));
        localStorage.setItem('habitsPendingPact', JSON.stringify({ token: 't', at: Date.now() }));
        mountAndRun('es');
        fillForm();
        submit();
        await flushPromises();

        expect(document.getElementById('signup-done-text')?.textContent).toContain('unirte al pacto');
        expect(document.getElementById('challenge-signin-link')?.getAttribute('href')).toContain('returnTo=%2Fapp&lang=es');
    });
});

describe('the route and the path to it', () => {
    const serverClient = fs.readFileSync(SERVER_CLIENT_PATH, 'utf8');
    const landing = fs.readFileSync(LANDING_PATH, 'utf8');

    it('is on the habits allowlist, which hard-404s anything absent from it', () => {
        expect(serverClient).toContain("'/register': {");
        expect(serverClient).toContain("view: 'habits/register'");
    });

    it('is served no-store and with the API base the form posts to', () => {
        const entry = serverClient.slice(
            serverClient.indexOf("'/register': {"),
            serverClient.indexOf("'/login': {"),
        );

        expect(entry).toContain('cacheControl: HABITS_NO_STORE');
        expect(entry).toContain('needsApiBase: true');
    });

    it('is reachable from the landing page, or no ad click can ever reach it', () => {
        expect(landing).toContain('id="hero-register-cta" href="{{registerHref}}"');
    });

    it('stays out of the sitemap, being noindex', () => {
        const sitemap = serverClient.slice(
            serverClient.indexOf("if (req.path === '/sitemap.xml')"),
            serverClient.indexOf("if (req.path === '/llms.txt')"),
        );

        expect(sitemap).not.toContain('/register');
    });

    it('stays crawlable — Ads disapproves landing paths its crawler cannot fetch', () => {
        const robots = serverClient.slice(
            serverClient.indexOf("if (req.path === '/robots.txt')"),
            serverClient.indexOf("if (req.path === '/sitemap.xml')"),
        );

        expect(robots).not.toContain("'Disallow: /register'");
    });
});
