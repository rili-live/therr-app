/**
 * @jest-environment jsdom
 */

/**
 * habits.therr.com/c/:token — the challenge page (views/habits/challenge.hbs) and the pure
 * helpers behind it and its share card (utilities/habitsChallenge.ts).
 *
 * What must not regress, because nothing else would notice:
 *   1. A signed-out visitor is sent to register *with the challenge remembered*, or the join
 *      is lost somewhere between the verification email and signing in.
 *   2. A signed-in member's "Check in today" posts the challenge's habit goal with the habits
 *      brand header — without it the check-in lands on the wrong brand.
 *   3. The card escapes user-supplied names. A `<` in a display name must not break the SVG.
 */

import * as fs from 'fs';
import * as path from 'path';
import hbs from 'hbs';
import {
    CHALLENGE_CARD_PATH_RE,
    CHALLENGE_PATH_RE,
    IPublicChallenge,
    buildChallengeCardSvg,
    buildChallengeViewContext,
    formatScore,
    formatTimeLeft,
    truncate,
} from '../utilities/habitsChallenge';
import { HABITS_LANDING_LOCALES, HabitsLandingLocale } from '../utilities/habitsLanding';

const VIEW_PATH = path.join(__dirname, '../views/habits/challenge.hbs');
const SERVER_CLIENT_PATH = path.join(__dirname, '../server-client.tsx');
const PARTIALS_DIR = path.join(__dirname, '../views/partials');
const API_BASE = 'https://api.test.therr.com/v1';
const TOKEN = 'AbCdEf123456';
const GOAL_ID = 'aaaaaaaa-0000-4000-8000-0000000000a1';

const challenge = (overrides: Partial<IPublicChallenge> = {}): IPublicChallenge => ({
    joinToken: TOKEN,
    title: 'October miles',
    habitGoalId: GOAL_ID,
    goal: { name: 'Run', emoji: '🏃', amountUnit: null },
    creator: { userName: 'casey', displayName: 'Casey' },
    startDate: '2026-10-01',
    endDate: '2026-10-30',
    status: 'active',
    hasStarted: true,
    hasEnded: false,
    daysLeft: 8,
    durationDays: 30,
    memberCount: 3,
    isFull: false,
    rankedBy: 'checkinDays',
    standings: [
        {
            rank: 1, userName: 'casey', displayName: 'Casey', checkinDays: 12, totalAmount: 0,
        },
        {
            rank: 2, userName: 'sam', displayName: 'Sam', checkinDays: 1, totalAmount: 0,
        },
    ],
    ...overrides,
});

describe('habitsChallenge helpers', () => {
    it('matches the page and card paths, and nothing looser', () => {
        expect(`/c/${TOKEN}`.match(CHALLENGE_PATH_RE)?.[1]).toBe(TOKEN);
        expect(`/c/${TOKEN}/`.match(CHALLENGE_PATH_RE)?.[1]).toBe(TOKEN);
        expect(`/c/${TOKEN}/card.png`.match(CHALLENGE_CARD_PATH_RE)?.[1]).toBe(TOKEN);
        expect('/c/short'.match(CHALLENGE_PATH_RE)).toBeNull();
        expect('/c/../../etc/passwd'.match(CHALLENGE_PATH_RE)).toBeNull();
        expect(`/c/${TOKEN}/card.png`.match(CHALLENGE_PATH_RE)).toBeNull();
    });

    it('formats scores by days, or by amount on a measured goal', () => {
        expect(formatScore({ checkinDays: 1, totalAmount: 0 }, 'checkinDays')).toBe('1 day');
        expect(formatScore({ checkinDays: 12, totalAmount: 0 }, 'checkinDays')).toBe('12 days');
        expect(formatScore({ checkinDays: 3, totalAmount: 42.46 }, 'amount', 'km')).toBe('42.5 km');
        expect(formatScore({ checkinDays: 3, totalAmount: 40 }, 'amount', 'pages')).toBe('40 pages');
    });

    it('says how long is left', () => {
        expect(formatTimeLeft({ hasEnded: false, daysLeft: 8 })).toBe('8 days left');
        expect(formatTimeLeft({ hasEnded: false, daysLeft: 1 })).toBe('Last day');
        expect(formatTimeLeft({ hasEnded: true, daysLeft: 0 })).toBe('Final results');
    });

    it('truncates on code points, never mid-character', () => {
        expect(truncate('Zoë', 10)).toBe('Zoë');
        expect(truncate('abcdefghij', 5)).toBe('abcd…');
        expect(Array.from(truncate('😀😀😀😀😀😀', 4))).toHaveLength(4);
    });

    it('builds unfurl text that names the leader once someone has checked in', () => {
        const context = buildChallengeViewContext(challenge());
        expect(context.description).toContain('Casey leads with 12 days');
        expect(context.cardUrl).toBe(`https://habits.therr.com/c/${TOKEN}/card.png`);
        expect(context.isJoinable).toBe(true);

        const fresh = buildChallengeViewContext(challenge({ standings: [] }));
        expect(fresh.description).toContain('Casey started a 30-day Run challenge');
        expect(buildChallengeViewContext(challenge({ hasEnded: true })).isJoinable).toBe(false);
        expect(buildChallengeViewContext(challenge({ isFull: true })).isJoinable).toBe(false);
    });

    it('escapes user text in the card and drops emoji the font cannot draw', () => {
        const svg = buildChallengeCardSvg(challenge({
            title: 'Run 🏃 & <script>',
            standings: [{
                rank: 1, userName: 'x', displayName: 'Sam & <Jo>', checkinDays: 2, totalAmount: 0,
            }],
        }));
        expect(svg).toContain('Run &amp; &lt;script&gt;');
        expect(svg).toContain('Sam &amp; &lt;Jo&gt;');
        expect(svg).not.toContain('<script>');
        expect(svg).not.toContain('🏃');
    });

    it('shows an invitation rather than a board of zeroes before anyone checks in', () => {
        const svg = buildChallengeCardSvg(challenge({
            standings: [{
                rank: 1, userName: 'casey', displayName: 'Casey', checkinDays: 0, totalAmount: 0,
            }],
        }));
        expect(svg).toContain('Nobody has checked in yet.');
    });

    it('is wired into the habits host before the profile route', () => {
        const source = fs.readFileSync(SERVER_CLIENT_PATH, 'utf8');
        const cardIndex = source.indexOf('req.path.match(CHALLENGE_CARD_PATH_RE)');
        const profileIndex = source.indexOf('req.path.match(HABITS_PROFILE_PATH_RE)');
        expect(cardIndex).toBeGreaterThan(-1);
        expect(cardIndex).toBeLessThan(profileIndex);
    });
});

describe('challenge page and card in Spanish and French', () => {
    it('writes the unfurl text, score and time left in the page language', () => {
        const es = buildChallengeViewContext(challenge(), 'es');
        expect(es.title).toBe('October miles: reto de 30 días de Casey | Friends with Habits');
        expect(es.description).toContain('Casey va primero con 12 días. Quedan 8 días.');
        expect(es.members).toBe('3 participantes');
        expect(buildChallengeViewContext(challenge({ memberCount: 1 }), 'es').members).toBe('1 participante');
        expect(es.standings.map((row) => row.score)).toEqual(['12 días', '1 día']);

        const fr = buildChallengeViewContext(challenge({ standings: [] }), 'fr-ca');
        expect(fr.description).toContain('Casey a lancé un défi de 30 jours : Run.');
        expect(formatTimeLeft({ hasEnded: false, daysLeft: 1 }, 'fr-ca')).toBe('Dernier jour');
    });

    it('translates the unit of a measured goal', () => {
        const measured = challenge({ rankedBy: 'amount', goal: { name: 'Leer', emoji: null, amountUnit: 'pages' } });
        expect(buildChallengeViewContext(measured, 'es').rankedByLabel).toBe('Ordenado por total de páginas');
        expect(formatScore({ checkinDays: 3, totalAmount: 40 }, 'amount', 'pages', 'es')).toBe('40 páginas');
        // A unit added to the API before this page knows its name.
        expect(formatScore({ checkinDays: 3, totalAmount: 40 }, 'amount', 'laps', 'es')).toBe('40 laps');
    });

    it('puts the language on the links an unfurler or a friend will open, and leaves English links alone', () => {
        const es = buildChallengeViewContext(challenge(), 'es');
        expect(es.shareUrl).toBe(`https://habits.therr.com/c/${TOKEN}?lang=es`);
        expect(es.cardUrl).toBe(`https://habits.therr.com/c/${TOKEN}/card.png?lang=es`);
        // Sign-up and sign-in keep the language too (#3622).
        expect(es.registerHref).toBe(`/register?challenge=${TOKEN}&lang=es`);
        expect(es.signInHref).toBe(`/login?returnTo=${encodeURIComponent(`/c/${TOKEN}?lang=es`)}&lang=es`);
        expect(es.canonicalUrl).toBe(`https://habits.therr.com/c/${TOKEN}`);
        expect(buildChallengeViewContext(challenge(), 'fr-ca').shareUrl).toContain('?lang=fr');
        expect(buildChallengeViewContext(challenge()).shareUrl).toBe(`https://habits.therr.com/c/${TOKEN}`);
    });

    it('never substitutes into a name that looks like a placeholder', () => {
        const context = buildChallengeViewContext(challenge({ title: '{creator} {days}', standings: [] }), 'es');
        expect(context.title).toContain('{creator} {days}: reto de 30 días de Casey');
    });

    it.each(HABITS_LANDING_LOCALES.map((config) => config.locale))('fills every placeholder on the page and card (%s)', (locale) => {
        [challenge(), challenge({ standings: [] }), challenge({ hasEnded: true }), challenge({ isFull: true })].forEach((data) => {
            const { t, footerCopy, ...values } = buildChallengeViewContext(data, locale);
            expect(JSON.stringify(values)).not.toMatch(/\{\w+\}/);
            expect(buildChallengeCardSvg(data, locale).replace(/<style>.*<\/style>/, '')).not.toMatch(/\{\w+\}/);
        });
    });

    it('draws the card in the language it is asked for', () => {
        const svg = buildChallengeCardSvg(challenge({ standings: [] }), 'es');
        expect(svg).toContain('FRIENDS WITH HABITS · RETO');
        expect(svg).toContain('Nadie ha hecho su registro todavía.');
        expect(svg).toContain('Quedan 8 días');
    });

    it('shares a cached copy only when the URL names the language', () => {
        // Cloudflare ignores Vary on HTML, so a shared copy of a page whose language came from the
        // visitor's headers would be served to everyone.
        const source = fs.readFileSync(SERVER_CLIENT_PATH, 'utf8');
        const view = source.slice(source.indexOf('const renderHabitsChallengeView'), source.indexOf('const renderHabitsChallengeCard'));
        expect(view).toMatch(/if \(getRequestedHabitsLocale\(req\)\) \{\s*res\.setHeader\('Cache-Control', HABITS_CHALLENGE_PAGE_CACHE\)/);
        expect(source).toMatch(/HABITS_CHALLENGE_PAGE_PRIVATE_CACHE = 'private/);
        const card = source.slice(source.indexOf('const renderHabitsChallengeCard'), source.indexOf('const renderHabitsLandingView'));
        expect(card).toContain("getRequestedHabitsLocale(req) || 'en-us'");
        expect(card).not.toContain('resolveInviteRequestLocale');
    });
});

describe('challenge page', () => {
    let fetchMock: jest.Mock;

    beforeAll((done) => {
        hbs.registerPartials(PARTIALS_DIR, () => done());
    });

    const flushPromises = () => new Promise((resolve) => { setTimeout(resolve, 0); });

    const renderPage = (data: IPublicChallenge, locale: HabitsLandingLocale = 'en-us') => {
        const context = buildChallengeViewContext(data, locale);
        return hbs.handlebars.compile(fs.readFileSync(VIEW_PATH, 'utf8'))({
            ...context,
            apiBaseJson: JSON.stringify(API_BASE),
            joinTokenJson: JSON.stringify(data.joinToken),
            habitGoalIdJson: JSON.stringify(data.habitGoalId),
            isJoinableJson: JSON.stringify(!data.hasEnded && !data.isFull),
            shareUrlJson: JSON.stringify(context.shareUrl),
            localeJson: JSON.stringify(context.locale),
            scriptCopyJson: JSON.stringify(context.scriptCopy),
        });
    };

    const mountAndRun = (overrides: Partial<IPublicChallenge> = {}, locale: HabitsLandingLocale = 'en-us') => {
        const rendered = renderPage(challenge(overrides), locale);
        const body = rendered.match(/<body>([\s\S]*)<\/body>/) as string[];
        const scripts = body[1].match(/<script>([\s\S]*?)<\/script>/g) as string[];
        const pageScript = scripts.find((s) => s.includes('habitsPendingChallenge')) as string;
        document.body.innerHTML = body[1];
        // eslint-disable-next-line no-new-func
        new Function((pageScript.match(/<script>([\s\S]*?)<\/script>/) as string[])[1])();
    };

    const signIn = () => localStorage.setItem('therrUser', JSON.stringify({ id: 'user-1', idToken: 'jwt', userName: 'sam' }));

    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        fetchMock = jest.fn();
        (window as any).fetch = fetchMock;
    });

    it('sends a signed-out visitor to register with the challenge remembered', () => {
        mountAndRun();
        const joinLink = document.getElementById('join-link') as HTMLAnchorElement;
        expect(joinLink.getAttribute('href')).toBe(`/register?challenge=${TOKEN}`);
        expect((document.getElementById('signin-link') as HTMLAnchorElement).getAttribute('href'))
            .toBe(`/login?returnTo=/c/${TOKEN}`);

        // jsdom cannot navigate; stop the link after the page's own handler has run.
        joinLink.addEventListener('click', (event) => event.preventDefault());
        joinLink.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        const pending = JSON.parse(localStorage.getItem('habitsPendingChallenge') as string);
        expect(pending.token).toBe(TOKEN);
        expect(typeof pending.at).toBe('number');
        expect(fetchMock).not.toHaveBeenCalled();
        expect((document.getElementById('my-habits-link') as HTMLAnchorElement).hidden).toBe(true);
    });

    it('keeps the hidden attribute stronger than the action rows\' display:flex', () => {
        // Without this rule every action row (join, check in, join again) shows at once.
        expect(fs.readFileSync(VIEW_PATH, 'utf8')).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/);
    });

    it('leaves no English on the Spanish page', () => {
        const html = renderPage(challenge(), 'es');
        expect(html).toContain('<html lang="es">');
        const visible = html.replace(/<(style|script)[\s\S]*?<\/\1>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ');
        expect(visible).toContain('Unirme al reto');
        expect(visible).toContain('Tabla de posiciones');
        expect(visible).not.toMatch(/\b(challenge|join|check in|leaderboard|share|started by|people|days?|how it works|account|my habits)\b/i);
    });

    it('confirms a Spanish check-in in Spanish and asks the API for Spanish errors', async () => {
        signIn();
        fetchMock
            .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ hasEnded: false, viewer: { isMember: true } }) })
            .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ id: 'checkin-1' }) });

        mountAndRun({}, 'es');
        await flushPromises();
        expect((document.getElementById('join-note') as HTMLElement).textContent).toContain('Ya estás dentro.');
        (document.getElementById('checkin-btn') as HTMLButtonElement).click();
        await flushPromises();

        expect(fetchMock.mock.calls[1][1].headers['x-localecode']).toBe('es');
        expect((document.getElementById('checkin-btn') as HTMLButtonElement).textContent).toBe('Registro de hoy hecho');
    });

    it('shows no empty handle for a member without a username, and highlights nobody for one', async () => {
        const standings = [
            {
                rank: 1, userName: '', displayName: 'Someone', checkinDays: 2, totalAmount: 0,
            },
            {
                rank: 2, userName: 'sam', displayName: 'Sam', checkinDays: 1, totalAmount: 0,
            },
        ];
        localStorage.setItem('therrUser', JSON.stringify({ id: 'user-2', idToken: 'jwt' }));
        fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve({ hasEnded: false, viewer: { isMember: true } }) });

        mountAndRun({ standings });
        await flushPromises();

        const names = Array.from(document.querySelectorAll('.board .who')).map((el) => (el.textContent as string).trim());
        expect(names).toEqual(['Someone', 'Sam @sam']);
        expect(document.querySelectorAll('.board li.me')).toHaveLength(0);
        expect((document.getElementById('member-actions') as HTMLElement).hidden).toBe(false);
    });

    it('offers no join on an ended challenge', () => {
        mountAndRun({ hasEnded: true });
        expect(document.getElementById('join-link')).toBeNull();
    });

    it('lets a signed-in member check in on the challenge habit', async () => {
        signIn();
        fetchMock
            .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ hasEnded: false, viewer: { isMember: true } }) })
            .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ id: 'checkin-1' }) });

        mountAndRun();
        await flushPromises();

        expect((document.getElementById('member-actions') as HTMLElement).hidden).toBe(false);
        expect((document.getElementById('signed-out-actions') as HTMLElement).hidden).toBe(true);
        expect(document.querySelector('[data-username="sam"]')?.className).toBe('me');
        // A signed-in visitor can always get from here to the rest of their habits.
        expect((document.getElementById('my-habits-link') as HTMLAnchorElement).hidden).toBe(false);
        expect((document.getElementById('my-habits-link') as HTMLAnchorElement).getAttribute('href')).toBe('/app');

        (document.getElementById('checkin-btn') as HTMLButtonElement).click();
        await flushPromises();

        const [url, options] = fetchMock.mock.calls[1];
        expect(url).toBe(`${API_BASE}/users-service/habits/checkins`);
        expect(options.headers['x-brand-variation']).toBe('habits');
        expect(options.headers.authorization).toBe('Bearer jwt');
        expect(JSON.parse(options.body)).toEqual(expect.objectContaining({ habitGoalId: GOAL_ID, status: 'completed' }));
    });

    it('lets a signed-in visitor join in place, and shows the free-tier refusal if it comes', async () => {
        signIn();
        fetchMock
            .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ hasEnded: false, viewer: { isMember: false } }) })
            .mockResolvedValueOnce({ ok: false, status: 402, json: () => Promise.resolve({ message: 'Free accounts can track 3 habits at a time.' }) });

        mountAndRun();
        await flushPromises();
        expect((document.getElementById('join-actions') as HTMLElement).hidden).toBe(false);

        (document.getElementById('join-btn') as HTMLButtonElement).click();
        await flushPromises();

        const [url, options] = fetchMock.mock.calls[1];
        expect(url).toBe(`${API_BASE}/users-service/habits/challenges/by-token/${TOKEN}/join`);
        expect(options.method).toBe('POST');
        expect((document.getElementById('action-status') as HTMLElement).textContent).toBe('Free accounts can track 3 habits at a time.');
    });

    it('treats a stale session as signed out', async () => {
        signIn();
        fetchMock.mockResolvedValueOnce({ ok: false, status: 401, json: () => Promise.resolve({}) });

        mountAndRun();
        await flushPromises();

        expect((document.getElementById('signed-out-actions') as HTMLElement).hidden).toBe(false);
        expect((document.getElementById('member-actions') as HTMLElement).hidden).toBe(true);
    });
});
