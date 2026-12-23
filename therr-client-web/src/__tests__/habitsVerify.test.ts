/**
 * @jest-environment jsdom
 */

/**
 * Behavioral tests for the inline scripts in views/habits/verify-account.hbs and verify-phone.hbs:
 * which state each API answer leads to, and that the visitor reads it in their own language (#3623).
 */
import * as fs from 'fs';
import * as path from 'path';
import hbs from 'hbs';
import { HabitsAuthPage, buildHabitsAuthViewContext } from '../utilities/habitsAuth';
import { HabitsLandingLocale } from '../utilities/habitsLanding';

const VIEWS_DIR = path.join(__dirname, '../views');

beforeAll((done) => {
    hbs.registerPartials(path.join(VIEWS_DIR, 'partials'), () => done());
});

const fetchMock = jest.fn();
const answer = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: () => Promise.resolve(body) });
const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const byId = (id: string) => document.getElementById(id) as HTMLElement;

const mount = async (page: HabitsAuthPage, view: string, url: string, locale: HabitsLandingLocale) => {
    window.history.replaceState({}, '', url);
    const html = hbs.handlebars.compile(fs.readFileSync(path.join(VIEWS_DIR, `habits/${view}.hbs`), 'utf8'))({
        ...buildHabitsAuthViewContext(page, locale),
        apiBaseJson: '"https://api.test"',
    });
    const body = (html.match(/<body>([\s\S]*)<\/body>/) as RegExpMatchArray)[1];
    const [, script] = body.match(/<script>([\s\S]*?)<\/script>/) as RegExpMatchArray;
    document.body.innerHTML = body;
    // Runs the page's own DOMContentLoaded handler once, without leaving it on the shared document.
    const onReady: (() => void)[] = [];
    const listen = jest.spyOn(document, 'addEventListener').mockImplementation((type: string, handler: any) => {
        if (type === 'DOMContentLoaded') { onReady.push(handler); }
    });
    // eslint-disable-next-line no-new-func
    new Function(script)();
    listen.mockRestore();
    onReady.forEach((handler) => handler());
    await flush();
};

const submit = async (formId: string) => {
    byId(formId).dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
};

const copyFor = (page: HabitsAuthPage, locale: HabitsLandingLocale) => buildHabitsAuthViewContext(page, locale).t as Record<string, string>;

beforeEach(() => {
    fetchMock.mockReset();
    (global as any).fetch = fetchMock;
    window.localStorage.clear();
    window.sessionStorage.clear();
});

describe('/verify-account', () => {
    const copy = copyFor('verifyAccount', 'es');
    const open = (url = '/verify-account?token=abc') => mount('verifyAccount', 'verify-account', url, 'es');
    const visibleState = () => ['state-pending', 'state-success', 'state-already-verified', 'state-failed']
        .filter((id) => !byId(id).hidden);

    it('verifies the token in the visitor\'s language and offers web sign-in', async () => {
        fetchMock.mockResolvedValue(answer(200));
        await open();

        const [url, options] = fetchMock.mock.calls[0];
        expect(url).toBe('https://api.test/users-service/users/verify/abc');
        expect(options.headers['x-localecode']).toBe('es');
        expect(visibleState()).toEqual(['state-success']);
        expect(byId('state-success').querySelector('a[href="/login?lang=es"]')?.textContent).toBe(copy.signIn);
    });

    it('still recognizes an address that is already verified', async () => {
        fetchMock.mockResolvedValue(answer(400, { message: 'Email already verified' }));
        await open();

        expect(visibleState()).toEqual(['state-already-verified']);
        expect(byId('state-already-verified').querySelector('a[href="/login?lang=es"]')).not.toBeNull();
    });

    it.each([
        [400, 'Token has expired', 'errorLink'],
        [404, 'No verification code found', 'errorLink'],
        [500, 'SQL:USER_ROUTES:ERROR', 'errorVerify'],
    ])('answers a %i in the visitor\'s language, not the API\'s', async (status, message, key) => {
        fetchMock.mockResolvedValue(answer(status, { message }));
        await open();

        expect(visibleState()).toEqual(['state-failed']);
        expect(byId('error-message').textContent).toBe(copy[key]);
    });

    it('explains a link with no token, and a lost connection', async () => {
        await open('/verify-account');
        expect(fetchMock).not.toHaveBeenCalled();
        expect(byId('error-message').textContent).toBe(copy.errorNoToken);

        fetchMock.mockRejectedValue(new Error('offline'));
        await open();
        expect(byId('error-message').textContent).toBe(copy.errorNetwork);
    });

    it.each([
        [404, 'errorNoAccount'],
        [429, 'errorTooMany'],
        [500, 'errorResend'],
    ])('explains a resend refused with %i, and lets the visitor try again', async (status, key) => {
        await open('/verify-account');
        fetchMock.mockResolvedValue(answer(status, { message: 'English text' }));
        (byId('resend-email') as HTMLInputElement).value = 'ana@example.com';
        await submit('resend-form');

        expect(byId('error-message').textContent).toBe(copy[key]);
        expect((byId('resend-submit') as HTMLButtonElement).disabled).toBe(false);
        expect(byId('resend-submit').textContent).toBe(copy.resend);
    });

    it('asks for the new email in the visitor\'s language', async () => {
        await open('/verify-account');
        fetchMock.mockResolvedValue(answer(200));
        (byId('resend-email') as HTMLInputElement).value = 'ana@example.com';
        await submit('resend-form');

        expect(fetchMock.mock.calls[0][1].headers['x-localecode']).toBe('es');
        expect(byId('resend-success').hidden).toBe(false);
    });
});

describe('/verify-phone', () => {
    const copy = copyFor('verifyPhone', 'fr-ca');
    const open = (locale: HabitsLandingLocale = 'fr-ca') => mount('verifyPhone', 'verify-phone', '/verify-phone', locale);
    const signIn = () => window.localStorage.setItem('therrUser', JSON.stringify({ id: 'user-1', idToken: 'test' }));
    const sendCode = async () => {
        (byId('phone') as HTMLInputElement).value = '+1 514 555 0100';
        await submit('phone-form');
    };

    it('keeps the language through sign-in and back', async () => {
        await open();
        expect(byId('signin-link').getAttribute('href')).toBe('/login?returnTo=%2Fverify-phone%3Flang%3Dfr&lang=fr');

        await open('en-us');
        expect(byId('signin-link').getAttribute('href')).toBe('/login?returnTo=%2Fverify-phone');
    });

    it('asks for the text in the visitor\'s language, and names the number it went to', async () => {
        signIn();
        await open();
        fetchMock.mockResolvedValue(answer(200));
        await sendCode();

        expect(fetchMock.mock.calls[0][1].headers['x-localecode']).toBe('fr-ca');
        expect(byId('page-lede').textContent).toBe('Entre le code envoyé au +1 514 555 0100.');
        expect(byId('code-form').hidden).toBe(false);
    });

    it.each([
        [400, { errorCode: 'UserAlreadyExists' }, 'errorInUse'],
        [405, { errorCode: 'InvalidRegion' }, 'errorRegion'],
        [429, { message: 'Too many verification codes requested. Please try again later.' }, 'errorTooMany'],
        [500, { message: 'SQL:PHONE_ROUTES:ERROR' }, 'errorSend'],
        [401, {}, 'errorSession'],
    ])('answers a %i in the visitor\'s language, not the API\'s', async (status, body, key) => {
        signIn();
        await open();
        fetchMock.mockResolvedValue(answer(status, body));
        await sendCode();

        expect(byId('phone-error').textContent).toBe(copy[key]);
        expect(byId('phone-submit').textContent).toBe(copy.send);
    });
});
