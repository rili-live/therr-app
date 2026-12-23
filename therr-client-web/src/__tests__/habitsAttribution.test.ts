/**
 * @jest-environment jsdom
 */

import * as fs from 'fs';
import * as path from 'path';
import hbs from 'hbs';

const VIEWS_DIR = path.join(__dirname, '../views/habits');
const PARTIALS_DIR = path.join(__dirname, '../views/partials');
const ATTRIBUTION_PARTIAL = path.join(PARTIALS_DIR, 'habitsAttribution.hbs');
const ATTRIBUTION_UTIL = path.join(
    __dirname,
    '../../../therr-public-library/therr-react/src/utilities/attribution.ts',
);

const STORAGE_KEY = 'therrUserAcquisition';

/** The IIFE out of the partial, ready to run against jsdom's globals. */
const captureScript = (): string => {
    const source = fs.readFileSync(ATTRIBUTION_PARTIAL, 'utf8');
    const match = source.match(/<script>([\s\S]*?)<\/script>/);

    if (!match) throw new Error('habitsAttribution.hbs no longer contains a <script> block');

    return match[1];
};

/**
 * Run the capture against the real jsdom window with `document` shadowed.
 *
 * jsdom's document.referrer is non-configurable, so it is injected as a
 * parameter instead. That is only honest as long as `document.referrer` is the
 * script's sole use of `document` — asserted below so the shim cannot quietly
 * start hiding real DOM access.
 */
const runCapture = (script: string, referrer: string): void => {
    // eslint-disable-next-line no-new-func
    new Function('document', script)({ referrer });
};

const runCaptureOn = (url: string, referrer = ''): Record<string, string> | null => {
    window.sessionStorage.clear();
    window.history.replaceState({}, '', url);
    runCapture(captureScript(), referrer);

    const stored = window.sessionStorage.getItem(STORAGE_KEY);

    return stored ? JSON.parse(stored) : null;
};

describe('habits attribution capture', () => {
    // Regression: habits.therr.com is Handlebars SSR and ships no React bundle, so
    // therr-react's captureAttribution() never ran here. A fully tagged ad click
    // landed, converted, and wrote nothing to main."userAcquisition" — the paid
    // "measured arm" measured nothing, and every habits signup looked organic.
    beforeAll((done) => {
        hbs.registerPartials(PARTIALS_DIR, () => done());
    });

    it('touches document only for the referrer, which is what makes the test shim valid', () => {
        const uses = captureScript().match(/\bdocument\.\w+/g) || [];

        expect([...new Set(uses)]).toEqual(['document.referrer']);
    });

    describe('every habits page captures, not just the form', () => {
        const viewFiles = fs.readdirSync(VIEWS_DIR).filter((file) => file.endsWith('.hbs'));

        it('finds the habits views to check', () => {
            expect(viewFiles.length).toBeGreaterThan(0);
        });

        // Capture must happen on the FIRST page of the session, whatever that is —
        // the landing page, a blog post, an /invite/:userName link. Capturing only
        // on /register would attribute every signup to the last click before the
        // form rather than the click that brought the visitor in.
        it.each(viewFiles)('%s reaches the attribution partial via habitsAnalytics', (fileName) => {
            const rendered = hbs.handlebars.compile(
                fs.readFileSync(path.join(VIEWS_DIR, fileName), 'utf8'),
            )({
                title: 't', description: 'd', canonicalUrl: 'https://habits.therr.com/', apiBaseJson: '""',
            });

            expect(rendered).toContain(STORAGE_KEY);
        });
    });

    describe('what it records', () => {
        it('stores every utm parameter under the field names the API expects', () => {
            const stored = runCaptureOn(
                '/?utm_source=google&utm_medium=cpc&utm_campaign=fwh-web-us-search-2026q3'
                + '&utm_term=accountability+partner+app&utm_content=rsa1',
            );

            expect(stored).toMatchObject({
                utmSource: 'google',
                utmMedium: 'cpc',
                utmCampaign: 'fwh-web-us-search-2026q3',
                utmTerm: 'accountability partner app',
                utmContent: 'rsa1',
                surface: 'habits',
                landingPath: '/',
            });
        });

        it('marks the surface so habits traffic is separable from therr.com', () => {
            expect(runCaptureOn('/')?.surface).toBe('habits');
        });

        it('records the landing path but never the query string', () => {
            const stored = runCaptureOn('/blog/why-streaks-break?utm_campaign=x&email=someone@example.com');

            expect(stored?.landingPath).toBe('/blog/why-streaks-break');
            expect(JSON.stringify(stored)).not.toContain('someone@example.com');
        });

        it('keeps an external referrer', () => {
            expect(runCaptureOn('/', 'https://news.ycombinator.com/item?id=1')?.referrer)
                .toBe('https://news.ycombinator.com/item?id=1');
        });

        it('drops a self-referral, which is a funnel hop and not an acquisition', () => {
            // Otherwise crossing therr.app -> habits.therr.com overwrites
            // "arrived from Google" with "arrived from ourselves".
            expect(runCaptureOn('/', 'https://www.therr.app/blog')?.referrer).toBeUndefined();
            expect(runCaptureOn('/', 'https://www.therr.com/')?.referrer).toBeUndefined();
        });

        it('first touch wins — a later utm does not overwrite the session', () => {
            runCaptureOn('/?utm_campaign=first');
            window.history.replaceState({}, '', '/register?utm_campaign=second');
            runCapture(captureScript(), '');

            expect(JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) as string).utmCampaign)
                .toBe('first');
        });

        it('records an untagged visit rather than nothing', () => {
            // "direct" is a real and useful answer; storing nothing would let the
            // next internal link with a utm on it claim the session.
            expect(runCaptureOn('/')).toMatchObject({ surface: 'habits', landingPath: '/' });
        });

        it('truncates to the column widths the server sanitizer enforces', () => {
            const stored = runCaptureOn(`/?utm_campaign=${'c'.repeat(400)}`);

            expect(stored?.utmCampaign).toHaveLength(255);
        });
    });

    describe('store links carry the session attribution into the app', () => {
        // Regression: visitors leave habits.therr.com through the store button,
        // not /register (16 store clicks to 1 register_start in the 30 days to
        // 18 Oct 2026). A bare store link dropped their UTMs at Play, so every
        // web-driven install read as google-play / organic.
        const STORE = 'https://play.google.com/store/apps/details?id=com.therr.habits';

        const storeLinkScript = (): string => {
            const blocks = fs.readFileSync(ATTRIBUTION_PARTIAL, 'utf8').match(/<script>([\s\S]*?)<\/script>/g) || [];

            if (blocks.length < 2) throw new Error('habitsAttribution.hbs no longer contains the store-link <script> block');

            return blocks[1].replace(/<\/?script>/g, '');
        };

        /** The referrer Play would hand the app, decoded the way installReferrer.ts reads it. */
        const referrerFor = (stored: Record<string, string> | null, href = STORE): URLSearchParams | null => {
            window.sessionStorage.clear();
            if (stored) window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
            document.body.innerHTML = `<a id="store" href="${href}">Get it</a>`;
            // eslint-disable-next-line no-new-func
            new Function(storeLinkScript())();

            const decorated = new URL((document.getElementById('store') as HTMLAnchorElement).href);
            const referrer = decorated.searchParams.get('referrer');

            return referrer === null ? null : new URLSearchParams(referrer);
        };

        it('passes a paid click\'s UTMs through unchanged', () => {
            const referrer = referrerFor({
                utmSource: 'google', utmMedium: 'cpc', utmCampaign: 'fwh-web-us-search-2026q3', utmTerm: 'habit app', surface: 'habits',
            });

            expect(referrer?.get('utm_source')).toBe('google');
            expect(referrer?.get('utm_medium')).toBe('cpc');
            expect(referrer?.get('utm_campaign')).toBe('fwh-web-us-search-2026q3');
            expect(referrer?.get('utm_term')).toBe('habit app');
        });

        it('keeps the app id as the first query parameter', () => {
            referrerFor({ utmCampaign: 'x', surface: 'habits' });

            expect((document.getElementById('store') as HTMLAnchorElement).getAttribute('href'))
                .toMatch(/^https:\/\/play\.google\.com\/store\/apps\/details\?id=com\.therr\.habits&referrer=/);
        });

        it('marks an untagged visit as web-driven, never as Play\'s organic placeholder', () => {
            // installReferrer.ts discards google-play / organic, so this must differ from it.
            const referrer = referrerFor({ surface: 'habits', landingPath: '/' });

            expect(referrer?.get('utm_source')).toBe('habits.therr.com');
            expect(referrer?.get('utm_medium')).toBe('referral');
        });

        it('names the external referring host for an untagged visit', () => {
            const referrer = referrerFor({ surface: 'habits', referrer: 'https://www.reddit.com/r/getdisciplined/comments/1' });

            expect(referrer?.get('utm_content')).toBe('reddit.com');
        });

        it('names the page type an untagged visit landed on as its campaign', () => {
            // Without this a friend's invite link, a challenge link and a challenge guide all
            // arrived in the app as the same habits.therr.com / referral.
            const campaignFor = (landingPath: string) => referrerFor({ surface: 'habits', landingPath })?.get('utm_campaign');

            expect(campaignFor('/invite/some-user')).toBe('web-invite');
            expect(campaignFor('/invite/link/2b1f6a52-6f8e-4d3c-9a43-5d6c0b8b7e11')).toBe('web-invite');
            expect(campaignFor('/claim-pact/2b1f6a52-6f8e-4d3c-9a43-5d6c0b8b7e11')).toBe('web-pact-invite');
            expect(campaignFor('/c/abc123')).toBe('web-challenge');
            expect(campaignFor('/challenges')).toBe('web-guide');
            expect(campaignFor('/challenges/30-day-no-spend')).toBe('web-guide');
            expect(campaignFor('/es/retos/30-dias-sin-gastar')).toBe('web-guide');
            expect(campaignFor('/fr/defis')).toBe('web-guide');
            expect(campaignFor('/coaches')).toBe('web-coaches');
            expect(campaignFor('/blog/why-streaks-work')).toBe('web-blog');
            expect(campaignFor('/u/someone')).toBe('web-profile');
            expect(campaignFor('/')).toBe('web-landing');
            expect(campaignFor('/es')).toBe('web-landing');
            expect(campaignFor('/fr')).toBe('web-landing');
            expect(campaignFor('/privacy-policy')).toBe('web-other');
        });

        it('falls back to the current page when nothing was stored', () => {
            // jsdom's default location is '/', the landing page.
            expect(referrerFor(null)?.get('utm_campaign')).toBe('web-landing');
        });

        it('never replaces a campaign the visit arrived with', () => {
            const referrer = referrerFor({
                utmSource: 'reddit', utmMedium: 'community', utmCampaign: 'challenge-nospend-nov', surface: 'habits', landingPath: '/c/abc123',
            });

            expect(referrer?.get('utm_campaign')).toBe('challenge-nospend-nov');
            expect(referrer?.get('utm_source')).toBe('reddit');
        });

        it('still decorates when there is no stored record at all', () => {
            expect(referrerFor(null)?.get('utm_source')).toBe('habits.therr.com');
        });

        describe('a visitor who came for a challenge', () => {
            const TOKEN = 'AbCdEf123456';

            afterEach(() => {
                window.localStorage.clear();
                window.history.replaceState({}, '', '/');
            });

            // Regression (#2988): "Get the app" on a challenge page installed an app that had
            // no idea which challenge the visitor came from.
            it('carries the challenge on screen, ahead of the campaign', () => {
                window.history.replaceState({}, '', `/c/${TOKEN}`);
                const referrer = referrerFor({ utmSource: 'reddit', utmCampaign: 'x'.repeat(255), surface: 'habits' });

                expect(referrer?.toString().startsWith(`challenge=${TOKEN}&`)).toBe(true);
                expect(referrer?.get('utm_source')).toBe('reddit');
            });

            it('carries it through sign-up, from the link or from the remembered Join tap', () => {
                window.history.replaceState({}, '', `/register?challenge=${TOKEN}`);
                expect(referrerFor(null)?.get('challenge')).toBe(TOKEN);

                window.history.replaceState({}, '', '/verify-account');
                window.localStorage.setItem('habitsPendingChallenge', JSON.stringify({ token: TOKEN, at: Date.now() }));
                expect(referrerFor(null)?.get('challenge')).toBe(TOKEN);
                // habits/login.hbs still needs it, so reading must not clear it.
                expect(window.localStorage.getItem('habitsPendingChallenge')).not.toBeNull();
            });

            it('ignores a stale, malformed or absent challenge', () => {
                const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
                expect(referrerFor(null)?.has('challenge')).toBe(false);

                window.localStorage.setItem('habitsPendingChallenge', JSON.stringify({ token: TOKEN, at: eightDaysAgo }));
                expect(referrerFor(null)?.has('challenge')).toBe(false);

                window.localStorage.setItem('habitsPendingChallenge', 'not json');
                window.history.replaceState({}, '', '/register?challenge=%22%3E%3Cscript%3E');
                const referrer = referrerFor(null);
                expect(referrer?.has('challenge')).toBe(false);
                expect(referrer?.get('utm_source')).toBe('habits.therr.com');
            });
        });

        describe('a visitor who came from a friend\'s invite', () => {
            const TOKEN = '2b1f6a52-6f8e-4d3c-9a43-5d6c0b8b7e11';
            const INVITE_PARAMS = ['invite', 'invite_token', 'pact'];

            afterEach(() => {
                window.history.replaceState({}, '', '/');
            });

            /** The one invite parameter the store link carries for a page, as 'name=value'. */
            const inviteFor = (url: string): string | null => {
                window.history.replaceState({}, '', url);
                const referrer = referrerFor(null);
                const found = INVITE_PARAMS.filter((name) => referrer?.has(name)).map((name) => `${name}=${referrer?.get(name)}`);
                expect(found.length).toBeLessThan(2);
                return found[0] || null;
            };

            // Regression (#3009): the invite died at the Play Store, so a friend who installed
            // from an invite link signed up with no connection to the person who asked them.
            it.each([
                ['/invite/maya', 'invite=maya'],
                ['/invite/Maya.R-1/?lang=es&habit=Run', 'invite=Maya.R-1'],
                ['/es/invite/maya', 'invite=maya'],
                ['/fr-ca/invite/maya', 'invite=maya'],
                [`/invite/link/${TOKEN}`, `invite_token=${TOKEN}`],
                [`/fr/invite/link/${TOKEN}`, `invite_token=${TOKEN}`],
                [`/claim-pact/${TOKEN}`, `pact=${TOKEN}`],
                ['/register?invite-code=maya', 'invite=maya'],
                [`/register?invite-token=${TOKEN}`, `invite_token=${TOKEN}`],
            ])('carries the invite on %s', (url, expected) => {
                expect(inviteFor(url)).toBe(expected);
            });

            it.each([
                ['/'],
                ['/invite'],
                ['/invite/link'],
                ['/invite/null'],
                ['/invite/link/not-a-token'],
                ['/claim-pact/not-a-token'],
                ['/register?invite-code=%22%3E%3Cscript%3E'],
                ['/register?invite-code=maya%26utm_source%3Dspoofed'],
                ['/blog/why-streaks-work?invite-code=maya'],
            ])('carries none on %s', (url) => {
                expect(inviteFor(url)).toBeNull();
            });

            it('goes ahead of the campaign, which stays intact', () => {
                window.history.replaceState({}, '', '/invite/maya');
                const referrer = referrerFor({ utmSource: 'reddit', utmCampaign: 'x'.repeat(255), surface: 'habits' });

                expect(referrer?.toString().startsWith('invite=maya&')).toBe(true);
                expect(referrer?.get('utm_source')).toBe('reddit');
            });

            it('counts an invite link with a language prefix as an invite', () => {
                expect(referrerFor({ surface: 'habits', landingPath: '/es/invite/maya' })?.get('utm_campaign')).toBe('web-invite');
                expect(referrerFor({ surface: 'habits', landingPath: `/fr-ca/claim-pact/${TOKEN}` })?.get('utm_campaign')).toBe('web-pact-invite');
            });
        });

        it('leaves other apps\' store links and already-decorated links alone', () => {
            expect(referrerFor({ surface: 'habits' }, 'https://play.google.com/store/apps/details?id=com.therr.mobile.Therr'))
                .toBeNull();
            expect(referrerFor({ utmCampaign: 'x', surface: 'habits' }, `${STORE}&referrer=utm_source%3Dkept`)?.get('utm_source'))
                .toBe('kept');
        });
    });

    describe('parity with therr-react/utilities/attribution.ts', () => {
        // The server sanitizer drops unknown keys silently, so a field renamed on
        // one side and not the other does not error — it just stops being
        // recorded, on a surface nobody is watching.
        const util = fs.readFileSync(ATTRIBUTION_UTIL, 'utf8');
        const partial = fs.readFileSync(ATTRIBUTION_PARTIAL, 'utf8');

        it('uses the same sessionStorage key', () => {
            expect(util).toContain(`ATTRIBUTION_STORAGE_KEY = '${STORAGE_KEY}'`);
            expect(partial).toContain(`'${STORAGE_KEY}'`);
        });

        it.each([
            ['utmSource', 'utm_source'],
            ['utmMedium', 'utm_medium'],
            ['utmCampaign', 'utm_campaign'],
            ['utmContent', 'utm_content'],
            ['utmTerm', 'utm_term'],
        ])('maps %s from %s in both implementations', (field, param) => {
            expect(util).toContain(`['${field}', '${param}']`);
            expect(partial).toContain(`['${field}', '${param}']`);
        });

        it.each([
            ['MAX_UTM_LENGTH', 'MAX_UTM', '255'],
            ['MAX_REFERRER_LENGTH', 'MAX_REFERRER', '1024'],
            ['MAX_PATH_LENGTH', 'MAX_PATH', '512'],
        ])('shares the %s cap', (utilName, partialName, value) => {
            expect(util).toContain(`${utilName} = ${value}`);
            expect(partial).toContain(`${partialName} = ${value}`);
        });

        it('declares habits as a valid surface on the typed side', () => {
            expect(util).toContain("'habits'");
        });
    });
});
