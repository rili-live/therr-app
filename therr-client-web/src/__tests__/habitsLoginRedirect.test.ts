/**
 * @jest-environment jsdom
 */

import * as fs from 'fs';
import * as path from 'path';
import hbs from 'hbs';
import { buildHabitsAuthViewContext } from '../utilities/habitsAuth';
import { HabitsLandingLocale } from '../utilities/habitsLanding';

const VIEWS_DIR = path.join(__dirname, '../views');

const renderLogin = (locale: HabitsLandingLocale = 'en-us') => hbs.handlebars
    .compile(fs.readFileSync(path.join(VIEWS_DIR, 'habits/login.hbs'), 'utf8'))({
        ...buildHabitsAuthViewContext('login', locale),
        apiBaseJson: '"https://api.test"',
        gaMeasurementIdsJson: '[]',
    });

/**
 * Runs habits/login.hbs's inline script against a fake location. jsdom cannot navigate,
 * so `location` is swapped for an object that records `replace` and `assign`.
 */
const runLogin = (search: string) => {
    const rendered = renderLogin();
    const body = rendered.match(/<body>([\s\S]*)<\/body>/) as RegExpMatchArray;
    const script = body[1].match(/<script>([\s\S]*?)<\/script>/) as RegExpMatchArray;
    document.body.innerHTML = body[1];

    const replace = jest.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
        configurable: true,
        value: {
            origin: 'https://habits.therr.com', search, pathname: '/login', replace, assign: jest.fn(),
        },
    });
    try {
        // eslint-disable-next-line no-new-func
        new Function(script[1])();
    } finally {
        Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
    return replace;
};

describe('habits login: signed-in skip and returnTo', () => {
    beforeAll((done) => {
        hbs.registerPartials(path.join(VIEWS_DIR, 'partials'), () => done());
    });

    beforeEach(() => {
        window.localStorage.clear();
        window.sessionStorage.clear();
        window.localStorage.setItem('therrUser', JSON.stringify({ id: 'u1', idToken: 'token', userName: 'maya' }));
    });

    it('skips the form for a signed-in visitor heading into the web app', () => {
        expect(runLogin('')).toHaveBeenCalledWith('/app');
        expect(runLogin('?returnTo=%2Fapp%2Fdiscover')).toHaveBeenCalledWith('/app/discover');
    });

    // Regression: a challenge page sends a visitor whose token has expired here to sign in
    // again. Skipping the form bounced them straight back, still signed out, forever.
    it('shows the form when another page sent the visitor here to sign in again', () => {
        expect(runLogin('?returnTo=%2Fc%2FAbCdEf123456')).not.toHaveBeenCalled();
        expect(runLogin('?returnTo=%2Fverify-phone')).not.toHaveBeenCalled();
    });

    // Regression: browsers strip tab/CR/LF from URLs, so '/\t/evil.com' passed a pattern
    // check and was then followed as '//evil.com' — an open redirect with no click needed.
    it.each([
        '%2F%09%2Fevil.example',
        '%2F%0A%2Fevil.example',
        '%2F%2Fevil.example',
        '%2F%5Cevil.example',
        'https%3A%2F%2Fevil.example',
    ])('never redirects off-site for returnTo=%s', (returnTo) => {
        const replace = runLogin(`?returnTo=${returnTo}`);

        // An unsafe returnTo is ignored, so the default '/app' is the only possible target.
        replace.mock.calls.forEach(([target]) => expect(target).toBe('/app'));
    });
});

describe('habits login: where a password sign-in lands', () => {
    beforeAll((done) => {
        hbs.registerPartials(path.join(VIEWS_DIR, 'partials'), () => done());
    });

    const CHALLENGE = 'tS3AV7jozrl3';

    /** Signs in through the form and returns where the page sends the browser. */
    const signInWith = async (pending: string | null, search = '', locale: HabitsLandingLocale = 'en-us'): Promise<string | undefined> => {
        window.localStorage.clear();
        window.sessionStorage.clear();
        if (pending !== null) {
            window.localStorage.setItem('habitsPendingChallenge', pending);
        }
        (window as any).fetch = jest.fn(() => Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ id: 'u1', idToken: 'token', userName: 'maya' }),
        }));

        const rendered = renderLogin(locale);
        const body = rendered.match(/<body>([\s\S]*)<\/body>/) as RegExpMatchArray;
        const script = body[1].match(/<script>([\s\S]*?)<\/script>/) as RegExpMatchArray;
        document.body.innerHTML = body[1];

        const assign = jest.fn();
        const original = window.location;
        Object.defineProperty(window, 'location', {
            configurable: true,
            value: {
                origin: 'https://habits.therr.com', search, pathname: '/login', replace: jest.fn(), assign,
            },
        });
        try {
            // eslint-disable-next-line no-new-func
            new Function(script[1])();
            (document.getElementById('email') as HTMLInputElement).value = 'maya@example.com';
            (document.getElementById('password') as HTMLInputElement).value = 'secret-password';
            (document.getElementById('login-form') as HTMLFormElement)
                .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
            for (let i = 0; i < 6; i += 1) {
                // eslint-disable-next-line no-await-in-loop
                await new Promise((resolve) => { setTimeout(resolve, 0); });
            }
        } finally {
            Object.defineProperty(window, 'location', { configurable: true, value: original });
        }
        return assign.mock.calls[0] && assign.mock.calls[0][0];
    };

    it('returns to the challenge in the page language, and asks the API for it (#3622)', async () => {
        const fresh = JSON.stringify({ token: CHALLENGE, at: Date.now() });

        expect(await signInWith(fresh, '?lang=es', 'es')).toBe(`/c/${CHALLENGE}?lang=es`);
        expect((window as any).fetch.mock.calls[0][1].headers['x-localecode']).toBe('es');
    });

    // Regression (#3204): a returnTo sign-in left the pending challenge in place, so the next
    // plain sign-in detoured to it instead of the habit list.
    it('consumes a pending challenge when returnTo wins', async () => {
        const fresh = JSON.stringify({ token: CHALLENGE, at: Date.now() - 60 * 60 * 1000 });

        expect(await signInWith(fresh, '?returnTo=%2Fverify-phone')).toBe('/verify-phone');
        expect(window.localStorage.getItem('habitsPendingChallenge')).toBeNull();
    });

    it('lands on the habit list', async () => {
        expect(await signInWith(null)).toBe('/app');
    });

    it('finishes a challenge join started in the last few days, once', async () => {
        const fresh = JSON.stringify({ token: CHALLENGE, at: Date.now() - 60 * 60 * 1000 });

        expect(await signInWith(fresh)).toBe(`/c/${CHALLENGE}`);
        expect(window.localStorage.getItem('habitsPendingChallenge')).toBeNull();
    });

    // Regression: a pending challenge never expired and was never consumed, so a Join tapped
    // weeks earlier sent every later sign-in to that one challenge instead of the habit list.
    it.each([
        ['an unstamped value from before the expiry existed', CHALLENGE],
        ['a stamped value older than a week', JSON.stringify({ token: CHALLENGE, at: Date.now() - 8 * 24 * 60 * 60 * 1000 })],
        ['a malformed value', '{not json'],
    ])('ignores and clears %s', async (label, pending) => {
        expect(await signInWith(pending)).toBe('/app');
        expect(window.localStorage.getItem('habitsPendingChallenge')).toBeNull();
    });
});

describe('habits login: what a failed sign-in says (#3629)', () => {
    beforeAll((done) => {
        hbs.registerPartials(path.join(VIEWS_DIR, 'partials'), () => done());
    });

    const failWith = async (locale: HabitsLandingLocale, status: number, responseBody: any) => {
        window.localStorage.clear();
        window.sessionStorage.clear();
        (window as any).fetch = jest.fn(() => Promise.resolve({
            ok: false, status, json: () => Promise.resolve(responseBody),
        }));
        const body = renderLogin(locale).match(/<body>([\s\S]*)<\/body>/) as RegExpMatchArray;
        const script = body[1].match(/<script>([\s\S]*?)<\/script>/) as RegExpMatchArray;
        document.body.innerHTML = body[1];
        // eslint-disable-next-line no-new-func
        new Function(script[1])();
        (document.getElementById('email') as HTMLInputElement).value = 'maya@example.com';
        (document.getElementById('password') as HTMLInputElement).value = 'secret-password';
        (document.getElementById('login-form') as HTMLFormElement)
            .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        for (let i = 0; i < 6; i += 1) {
            // eslint-disable-next-line no-await-in-loop
            await new Promise((resolve) => { setTimeout(resolve, 0); });
        }
        return (document.getElementById('login-error') as HTMLElement).textContent;
    };

    it.each(['en-us', 'es', 'fr-ca'] as HabitsLandingLocale[])('says the one-time password expired and how to get another (%s)', async (locale) => {
        const { t } = buildHabitsAuthViewContext('login', locale) as any;

        expect(await failWith(locale, 403, { errorCode: 'OneTimePasswordExpired', message: 'from the API' })).toBe(t.errorOneTimeExpired);
    });

    it('never shows the internal label of a server error', async () => {
        const { t } = buildHabitsAuthViewContext('login', 'es') as any;

        expect(await failWith('es', 500, { message: 'SQL:AUTH_ROUTES:ERROR' })).toBe(t.errorServer);
    });

    it('still shows the API message for wrong credentials', async () => {
        expect(await failWith('en-us', 401, { message: 'Incorrect user/password combination' })).toBe('Incorrect user/password combination');
    });
});
