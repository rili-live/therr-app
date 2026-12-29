import beeline from './beeline'; // eslint-disable-line import/order
import axios from 'axios';
import * as fs from 'fs';
import * as path from 'path';
import compression from 'compression';
import express from 'express';
import expressStaticGzip from 'express-static-gzip';
import hbs from 'hbs';
import helmet from 'helmet';
import * as React from 'react';
import * as ReactDOMServer from 'react-dom/server';
import { matchPath } from 'react-router-dom';
import { StaticRouter } from 'react-router-dom/server';
// ReactGA removed from server — analytics should only run client-side
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { MantineProvider } from '@mantine/core';
import { GoogleOAuthProvider } from '@react-oauth/google';
import printLogs from 'therr-js-utilities/print-logs';
import serialize from 'serialize-javascript';
import {
    BrandVariations, Categories, Cities, Content, HABITS_FREE_HABIT_LIMIT,
    HABITS_REFERRAL_REWARD_ACTIVE_DAYS, HABITS_REFERRAL_REWARD_FRIEND_COUNT,
} from 'therr-js-utilities/constants';
import { buildSpaceSlug } from 'therr-js-utilities/slugify';
import { getGa4Configs } from 'therr-react/utilities/analytics';
import routeConfig from './routeConfig';
import rootReducer from './redux/reducers';
import translator from './services/translator';
import socketIOMiddleWare from './socket-io-middleware';
import getUserImageUri from './utilities/getUserImageUri';
import * as globalConfig from '../../global-config';
import getUserContentUri from './utilities/getUserContentUri';
import {
    getGuide, getPublishedGuides, resolveGuideForLocale, getCategoryUrlSlug,
} from './utilities/guideContent';
import { buildGuideSchemas } from './utilities/guideJsonLd';
import isShareableImageUri from './utilities/isShareableImageUri';
import { buildLocationsPagePath, resolveCityShortcutPath, resolveLocationsPagination } from './utilities/locationsPagination';
import serializeJsonLd from './utilities/serializeJsonLd';
import { resolveSpaceCanonicalPath, spaceHasLocalizedContent } from './utilities/spaceLocaleCanonical';
import {
    HabitsInviteLocaleCode,
    IHabitsInviteRouteMatch,
    UUID_V4_RE,
    matchHabitsInviteCardPath,
    matchHabitsInviteRoute,
    splitHabitsInviteLocalePrefix,
} from './utilities/habitsSubdomainRoutes';
import {
    buildHabitsChallengeNotFoundViewContext,
    buildHabitsInviteCardSvg,
    buildHabitsInviteViewContext,
    getInviterNameFromLookupError,
    isPrivateProfileError,
    resolveHabitsInviteLocale,
    sanitizeInviteHabitName,
} from './utilities/habitsInvite';
import {
    HABITS_BLOG_LIST_DESCRIPTION,
    HABITS_BLOG_LIST_TITLE,
    HABITS_BLOG_POSTS,
    buildHabitsBlogJsonLd,
    isHabitsBlogListPath,
    matchHabitsBlogPost,
} from './utilities/habitsBlog';
import {
    HabitsLandingLocale,
    HabitsLandingResolution,
    buildHabitsLandingViewContext,
    getHabitsLandingLocaleByCode,
    resolveHabitsLandingRequest,
} from './utilities/habitsLanding';
import { HabitsAuthPage, buildHabitsAuthViewContext, resolveHabitsAuthLocale } from './utilities/habitsAuth';
import { renderHabitsLlmsTxt } from './utilities/habitsLlmsTxt';
import {
    buildHabitsAppViewContext,
    computeHabitsAppAssetVersion,
    isHabitsAppPath,
    resolveHabitDeepLinkRedirect,
    resolveHabitsAppLocale,
} from './utilities/habitsApp';
import {
    CHALLENGE_CARD_PATH_RE,
    CHALLENGE_PATH_RE,
    IPublicChallenge,
    buildChallengeCardSvg,
    buildChallengeViewContext,
    renderSvgToPng,
} from './utilities/habitsChallenge';
import {
    buildHabitsChallengeHubViewContext,
    buildHabitsChallengePageViewContext,
    getHabitsChallengeLinksByTemplate,
    getHabitsChallengeSitemapEntries,
    matchHabitsChallengePath,
} from './utilities/habitsChallengePages';
import {
    buildHabitsComparePageViewContext,
    getHabitsCompareLandingLinks,
    getHabitsCompareSitemapEntries,
    matchHabitsComparePath,
} from './utilities/habitsComparePages';
import { HABITS_HOSTS, resolveAppleAppSiteAssociation, resolveAssetLinksFileName } from './utilities/wellKnownAssets';
import { buildSpaceMetaDescription, getPublishableHours, pruneEmptyJsonLdFields } from './utilities/spaceSeo';

axios.defaults.baseURL = (globalConfig[process.env.NODE_ENV] || globalConfig.production).baseApiGatewayRoute;
axios.defaults.headers['x-platform'] = 'desktop';
axios.defaults.headers['x-brand-variation'] = BrandVariations.THERR;

// TODO: RFRONT-9: Fix window is undefined hack?
/* eslint-disable */
declare global {
    namespace NodeJS {
        interface Global {
            window: any;
        }
    }
}
/* eslint-enable */

if (!process.env.BROWSER) {
    global.window = ({ document: {} } as any); // Temporarily define window for server-side
    global.document = ({} as any); // Temporarily define window for server-side
}
import Layout from './components/Layout'; // eslint-disable-line
import getRoutes, { IRoute } from './routes'; // eslint-disable-line
import { DEFAULT_ITEMS_PER_PAGE } from './routes/ListSpaces'; // eslint-disable-line
import mantineTheme from './styles/mantine-theme'; // eslint-disable-line

// Initialize the server and configure support for handlebars templates
const app = express();

// Trust the reverse proxy (Nginx Ingress) to provide real client IP via
// X-Forwarded-For. Value of 1 = trust one proxy hop (Nginx Ingress).
// Increase to 2 when Cloudflare is added in front of the ingress.
if (process.env.NODE_ENV !== 'development') {
    app.set('trust proxy', 1);
}

// Enable gzip/deflate compression for all responses
app.use(compression());

if (process.env.NODE_ENV !== 'development') {
    app.use(helmet({
        // Allow Google Sign-In popup to communicate back via postMessage
        crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
        // Use strict-origin-when-cross-origin so OSM tile servers receive a Referer header
        // (Helmet defaults to no-referrer which causes OSM to block tile requests)
        referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                connectSrc: [
                    "'self'",
                    'https://*.therr.com',
                    'wss://*.therr.com',
                    // Google Analytics
                    'https://*.google-analytics.com',
                    'https://*.analytics.google.com',
                    'https://*.googletagmanager.com',
                    // Google Sign-In
                    'https://accounts.google.com',
                    // Map tile providers (Carto CDN)
                    'https://*.basemaps.cartocdn.com',
                    // Cloudflare Insights beacon
                    'https://static.cloudflareinsights.com',
                ],
                frameSrc: [
                    "'self'",
                    'https://accounts.google.com',
                ],
                scriptSrc: [
                    "'self'",
                    "'unsafe-inline'",
                    'https://*.googletagmanager.com',
                    'https://*.google-analytics.com',
                    // Google Sign-In
                    'https://accounts.google.com',
                    // Cloudflare Insights / Web Analytics
                    'https://static.cloudflareinsights.com',
                ],
                // Disable Helmet's default script-src-attr 'none' which blocks inline
                // event handlers from third-party scripts (Google Sign-In, analytics, etc.)
                scriptSrcAttr: null,
                styleSrc: [
                    "'self'",
                    "'unsafe-inline'",
                    'https://fonts.googleapis.com',
                    // Google Sign-In
                    'https://accounts.google.com',
                ],
                fontSrc: [
                    "'self'",
                    'https://fonts.gstatic.com',
                ],
                imgSrc: [
                    "'self'",
                    'data:',
                    'https://*.therr.com',
                    'https://ik.imagekit.io',
                    'https://robohash.org',
                    'https://*.google-analytics.com',
                    'https://*.googletagmanager.com',
                    // Leaflet map tiles and marker icons
                    'https://tile.openstreetmap.org',
                    'https://*.tile.openstreetmap.org',
                    'https://*.basemaps.cartocdn.com',
                    'https://unpkg.com',
                    // LaunchKiwi badge on the Friends with Habits landing page
                    'https://launchkiwi.com',
                ],
                workerSrc: ["'self'", 'blob:'],
            },
        },
    }));
}
app.set('view engine', 'hbs');
app.set('views', path.join(__dirname, 'views'));

// Shared chunks of markup (currently the Friends with Habits footer) that would
// otherwise be copy-pasted into every .hbs view and drift apart.
//
// `registerPartials` reads the directory asynchronously, but hbs queues any
// render that arrives while registration is in flight and replays it once the
// partials are on the instance, so there is no boot race to guard against.
// The instance must be the same one express resolves for the 'hbs' view engine
// — it is, because webpack leaves `hbs` external and both requires land on the
// single copy in the root node_modules.
hbs.registerPartials(path.join(__dirname, 'views/partials'));

// Digital Asset Links — must be served per-brand on the matching hostname so
// Android App Links verification picks up the correct package + cert fingerprint.
//
// This cannot be left to expressStaticGzip, and could not use a bare __dirname
// path. Both of those failed in production:
//
//   1. express-static-gzip@3 bundles its own serve-static@2/send@1, whose
//      `dotfiles` default is 'ignore' and which dropped send@0's exemption for
//      paths whose *final* segment is not itself a dotfile. Every request under
//      `/.well-known/` therefore 404'd out of the static middleware and fell
//      through to the SSR catch-all, which answered 200 with a "Not Found" HTML
//      page — Google's verifier saw HTML where it wanted JSON.
//   2. webpack bundles this server with `node.__dirname: true`, which compiles
//      `__dirname` to the *relative* string "src". serve-static resolves a
//      relative root against cwd so it kept working, but `res.sendFile()` throws
//      "path must be absolute" on a relative path — that was the 500 on
//      habits.therr.com. `path.resolve` pins it to an absolute path.
//
// Registered before expressStaticGzip so the per-host file wins, and before the
// bare-domain → www redirect further down, because App Links verification does
// not follow redirects: therr.com has to answer 200 itself, not 301 to www.
const WELL_KNOWN_DIR = path.resolve(__dirname, '../build/static/.well-known');
app.get('/.well-known/assetlinks.json', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.type('application/json');
    return res.sendFile(resolveAssetLinksFileName(req.hostname), { root: WELL_KNOWN_DIR });
});

// Apple's equivalent, which opens the iOS apps. Registered here for the same reasons: the Habits host
// middleware further down answers 404 to any path it does not know, which is what it did to this one.
app.get(['/.well-known/apple-app-site-association', '/apple-app-site-association'], (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).json(resolveAppleAppSiteAssociation(req.hostname));
});

// Every other /.well-known file (security.txt, …).
// Mounted at the prefix so the dotfile segment is consumed by the mount path and
// never reaches serve-static's dotfiles check — see (1) above.
app.use('/.well-known', express.static(WELL_KNOWN_DIR, {
    index: false,
    setHeaders: (res) => res.setHeader('Cache-Control', 'public, max-age=3600'),
}));

// habits-llms.txt is a template (utilities/habitsLlmsTxt.ts); only its rendered form, at
// habits.therr.com/llms.txt, is published. Unrendered, it shows placeholders and expired offers.
app.get('/habits-llms.txt', (req, res) => res.status(404).send('Not found'));

// Define the folder that will be used for static assets
// Serves pre-compressed .br and .gz files when the client supports them
app.use(expressStaticGzip(path.join(__dirname, '/../build/static/'), {
    enableBrotli: true,
    orderPreference: ['br', 'gzip'],
    // express-static-gzip reads `index` from the top-level options. Without this, it defaults
    // to 'index.html' and rewrites any request ending in '/' (including habits.therr.com/)
    // from '/' → '/index.html' before downstream middleware runs — which breaks exact path
    // matching in the habits subdomain middleware below.
    index: false,
    serveStatic: {
        index: false,
        setHeaders: (res, filePath) => {
            if (filePath.endsWith('.js') || filePath.endsWith('.css')) {
                res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            } else {
                res.setHeader('Cache-Control', 'public, max-age=86400');
            }
        },
    },
}));
// Return 404 for any static asset extension that wasn't found by expressStaticGzip.
// Without this, missing bundles (e.g. stale hash after a deploy) fall through to the
// SSR catch-all and return HTML, causing "Unexpected token '<'" in the browser.
app.use((req, res, next) => {
    if (/\.(js|css|map|br|gz)$/.test(req.path)) {
        return res.status(404).type('text/plain').send('Not found');
    }
    next();
});

// ── Friends with Habits subdomain (habits.therr.com) ──
// Hostname-aware routing for the Habits brand's minimal landing site. Serves a
// small, self-contained set of static-style pages (landing + privacy + terms)
// without invoking React SSR. Required for Google Play submission, which needs
// a publicly-reachable Habits-branded privacy URL.
//
// k8s ingress (k8s/prod/ingress-service.yaml) routes habits.therr.com and
// www.habits.therr.com to client-cluster-ip-service:7070 — the same pod that
// serves therr.com. This middleware short-circuits those requests before the
// rest of the Therr SSR pipeline runs.
// HABITS_HOSTS is shared with the Digital Asset Links route above — see
// ./utilities/wellKnownAssets.
interface IHabitsRendererEntry {
    view: string;
    title: string;
    description: string;
    // Auth-sensitive pages (verify, login, unsubscribe) opt out of caching;
    // public marketing pages get the default SWR cache.
    cacheControl?: string;
    // Pages that hit the API from inline JS need the gateway base URL injected
    // into the template (Handlebars triple-stash safe-string for raw JSON).
    needsApiBase?: boolean;
    // The account pages are localized: their title, description and copy come from
    // utilities/habitsAuth.ts, in the visitor's language.
    authPage?: HabitsAuthPage;
}
/**
 * Measurement ids for the habits views, as a JSON string for the analytics partial.
 *
 * Derived from the same `getGa4Configs` the React clients call, so habits.therr.com
 * cannot drift onto a different property than therr.com. Computed once at boot —
 * `globalConfig` does not change per request.
 *
 * `'habits'` is its own attribution surface: the subdomain shares a registrable
 * domain and a serving pod with therr.com, so without a distinct `surface` value
 * its traffic is unsplittable from the main web app in every GA4 report.
 *
 * serialize-javascript escapes `<`, `>` and `&`, which is what makes this safe to
 * interpolate into a `<script>` body via a Handlebars triple-stash.
 */
const HABITS_GA_MEASUREMENT_IDS_JSON = serialize(
    getGa4Configs(globalConfig[process.env.NODE_ENV] || globalConfig.production, 'habits')
        .map(({ trackingId }) => trackingId),
    { isJSON: true },
);
// The web app shell varies by the visitor's language, so only the browser may keep it,
// and it revalidates each time: the shell is what carries the app script's version.
const HABITS_APP_SHELL_CACHE = 'private, no-cache';
// Hashed once at boot; the script cannot change while the process runs. path.resolve for the
// same reason as WELL_KNOWN_DIR above: webpack compiles __dirname to a relative string.
const HABITS_APP_ASSET_VERSION = computeHabitsAppAssetVersion(path.resolve(__dirname, '../build/static/habits/app.js'));
const HABITS_DEFAULT_CACHE = 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400';

// habits.therr.com/llms.txt template, read on first request (see the /llms.txt branch below).
let habitsLlmsTxtTemplate: string | undefined;

const HABITS_NO_STORE = 'no-store';
// The landing root varies by visitor (see renderHabitsLandingView), so only the browser caches it.
const HABITS_LANDING_ROOT_CACHE = 'private, max-age=300';
// The landing page ('/', '/es', '/fr') is not in this table: it is localized, and
// handled by renderHabitsLandingView below.
const HABITS_ROUTE_RENDERERS: Record<string, IHabitsRendererEntry> = {
    // Coach waitlist: the demand test for a coach tier (campaigns/habits-coaches-web.yaml).
    // Public and indexable, since coaches searching for a client-accountability tool are the
    // audience; the waitlist form posts to /subscribers/signup, hence needsApiBase.
    '/coaches': {
        view: 'habits/coaches',
        title: 'Friends with Habits for Coaches — Client Habit Accountability',
        description: 'See your clients\' habits between sessions. Daily check-ins with photo proof, '
            + 'streaks and nudges for habit-based coaches. Join the coach waitlist.',
        needsApiBase: true,
    },
    '/privacy-policy': {
        view: 'habits/privacy-policy',
        title: 'Privacy Policy — Friends with Habits',
        description: 'Privacy policy for the Friends with Habits mobile app.',
    },
    '/terms-of-service': {
        view: 'habits/terms-of-service',
        title: 'Terms of Service — Friends with Habits',
        description: 'Terms of service for the Friends with Habits mobile app.',
    },
    '/verify-account': {
        view: 'habits/verify-account',
        title: 'Verify your email — Friends with Habits',
        description: 'Confirm your Friends with Habits email address.',
        cacheControl: HABITS_NO_STORE,
        needsApiBase: true,
        authPage: 'verifyAccount',
    },
    // The paid web arm's conversion page. Until this existed, habits.therr.com
    // had no registration route at all: every ad click landed on a page whose
    // only CTA was the Play Store, so main."userAcquisition" received nothing
    // from this domain and the campaign that justified its budget on full
    // attribution was measuring nothing. See campaigns/habits-web-landing.yaml.
    '/register': {
        view: 'habits/register',
        title: 'Create your account — Friends with Habits',
        description: 'Create a Friends with Habits account. Free to start, '
            + 'then pact up with a friend and keep each other on streak.',
        cacheControl: HABITS_NO_STORE,
        needsApiBase: true,
        authPage: 'register',
    },
    '/login': {
        view: 'habits/login',
        title: 'Sign in — Friends with Habits',
        description: 'Sign in to your Friends with Habits account.',
        cacheControl: HABITS_NO_STORE,
        needsApiBase: true,
        authPage: 'login',
    },
    '/logout': {
        view: 'habits/logout',
        title: 'Sign out — Friends with Habits',
        description: 'Sign out of your Friends with Habits account.',
        cacheControl: HABITS_NO_STORE,
        needsApiBase: true,
        authPage: 'logout',
    },
    '/emails/unsubscribe': {
        view: 'habits/unsubscribe',
        title: 'Email preferences — Friends with Habits',
        description: 'Manage which Friends with Habits emails you receive.',
        cacheControl: HABITS_NO_STORE,
        needsApiBase: true,
    },
    // Habits counterpart of the React /verify-phone route on www.therr.com. Both are the
    // no-app fallback for the therr.com/verify-phone link, which opens the mobile app when
    // it is installed — and this host is a verified App Link for com.therr.habits, so
    // without this entry a HABITS user without the app hit the allowlist 404 instead.
    '/verify-phone': {
        view: 'habits/verify-phone',
        title: 'Verify your phone — Friends with Habits',
        description: 'Confirm your phone number for Friends with Habits.',
        cacheControl: HABITS_NO_STORE,
        needsApiBase: true,
        authPage: 'verifyPhone',
    },
};
// Public profile path on the Habits subdomain — used by user-profile QR codes.
// Format: /u/:userName  (alphanumeric, dot, dash, underscore — keep tight to avoid abuse)
const HABITS_PROFILE_PATH_RE = /^\/u\/([A-Za-z0-9._-]{1,64})\/?$/;

// The inviter lookup blocks the invite landing's render, and axios has no default
// timeout — without this a stalled gateway holds the SSR request open indefinitely
// instead of degrading to the generic headline this resolver already falls back to.
const HABITS_INVITER_LOOKUP_TIMEOUT_MS = 4000;

/**
 * Resolves the display name (and avatar) of whoever sent an invite, for the
 * invite landing's headline. Best-effort by design: the invite is still valid and
 * still worth an install CTA when the lookup fails, so every failure path returns
 * empty values rather than propagating.
 */
const resolveHabitsInviter = async (match: IHabitsInviteRouteMatch): Promise<{
    inviterName: string;
    avatarUri: string;
}> => {
    const empty = { inviterName: '', avatarUri: '' };

    // These lookups render a Friends with Habits page, but axios' module-level default
    // is THERR (correct for the React app, which never serves this host). Without the
    // override, `by-username` — which IS brand-scoped, via getBrandContext + brandVariations
    // enrollment — resolves a habits inviter against the therr brand and finds nothing for
    // a habits-only account. This resolver is best-effort, so that surfaced as the generic
    // headline rather than an error: the invite silently lost "X wants to make a pact with you".
    const habitsHeaders = { 'x-brand-variation': BrandVariations.HABITS };

    try {
        // No username (a bare '/invite', or '/invite/null' from an older app build): nobody to
        // look up, so skip the round-trip and render the generic headline.
        if (match.kind === 'invite-username' && match.value) {
            const response = await axios.get(
                `/users-service/users/by-username/${encodeURIComponent(match.value)}`,
                { timeout: HABITS_INVITER_LOOKUP_TIMEOUT_MS, headers: habitsHeaders },
            );
            const inviter = response?.data;
            if (!inviter?.userName) {
                return empty;
            }
            const displayName = inviter.isBusinessAccount
                ? inviter.firstName
                : [inviter.firstName, inviter.lastName].filter(Boolean).join(' ').trim();
            return {
                inviterName: displayName || inviter.userName,
                // Only a real profile picture. getUserImageUri falls back to a robohash
                // avatar keyed on user id, which reads as broken next to "X invited you" —
                // the initial placeholder in the template is the better empty state.
                avatarUri: inviter.media?.profilePicture
                    ? getUserImageUri({ details: inviter }, 480)
                    : '',
            };
        }

        // Token landings ('/invite/link/:token'). The endpoint validates a v4 UUID,
        // so anything else is a malformed link — skip the round-trip and fall back
        // to the generic headline.
        if (match.kind === 'invite-link' && UUID_V4_RE.test(match.value)) {
            // Sent for consistency; this endpoint resolves invites cross-brand on purpose,
            // so the invitee can be deep-linked into whichever app the invite came from.
            const response = await axios.get(
                `/users-service/users/invites/${encodeURIComponent(match.value)}`,
                { timeout: HABITS_INVITER_LOOKUP_TIMEOUT_MS, headers: habitsHeaders },
            );
            return {
                inviterName: response?.data?.inviterName || '',
                avatarUri: '',
            };
        }
    } catch (err) {
        return { ...empty, inviterName: getInviterNameFromLookupError(match, err) };
    }

    return empty;
};

/**
 * Invite, magic-invite-link, and pact-claim landings for habits.therr.com.
 *
 * These URLs are minted by the HABITS brand itself — invite emails and SMS build
 * them from hostContext's `appHostFull` (https://habits.therr.com), and pact
 * invitations point at /claim-pact/:token on the same host. The React SSR routes
 * that back them only serve www.therr.com, so on this host every one of them used
 * to fall through to the hard 404 at the end of this middleware.
 *
 * An unresolvable username or token still renders the page: 404ing someone who
 * followed a real invite is the bug being fixed, and the install CTA is useful
 * regardless of whether the lookup succeeded.
 */
// Resolved like WELL_KNOWN_DIR: webpack compiles `__dirname` to the relative "src", which
// path.resolve pins against the process cwd (therr-client-web, locally and in the image).
const HABITS_CARD_FONTS_DIR = path.resolve(__dirname, 'assets/fonts');

const resolveInviteRequestLocale = (req, localeCode: HabitsInviteLocaleCode | null) => resolveHabitsInviteLocale({
    localeCode,
    langParam: req.query?.lang,
    cookieHeader: req.headers.cookie,
    acceptLanguage: req.headers['accept-language'],
});

const renderHabitsInviteView = async (req, res, match: IHabitsInviteRouteMatch, localeCode: HabitsInviteLocaleCode | null) => {
    const { inviterName, avatarUri } = await resolveHabitsInviter(match);
    const firstInitial = inviterName ? inviterName.trim().charAt(0).toUpperCase() : '';

    // Personal, token-bearing URLs: never cached by a shared proxy. (Which language the page is in
    // can also depend on the visitor's cookie and Accept-Language.)
    res.setHeader('Cache-Control', HABITS_NO_STORE);

    // Values are handed to Handlebars raw; `{{value}}` HTML-escapes by default and
    // pre-escaping here would double-encode names containing & < > " '.
    return res.render('habits/invite', {
        ...buildHabitsInviteViewContext({
            kind: match.kind,
            locale: resolveInviteRequestLocale(req, localeCode),
            inviterName,
            habitName: sanitizeInviteHabitName(req.query?.habit),
            inviteValue: match.value,
            requestPath: req.path,
        }),
        inviterName,
        avatarUri,
        hasAvatar: !!avatarUri,
        firstInitial,
        // The claim-pact path segment is the long claim *token*, not the PACT-XXXX code that
        // Register's code field accepts (users-service users.ts only redeems /^PACT-[A-Z0-9]{4}$/).
        // Showing the token as "Your pact code" handed invitees a value they could not enter
        // anywhere. The short code is in the invite email/SMS, and pact invites only go to
        // people who already have an account the pact is attached to, so drop the line
        // rather than add an endpoint that turns a token into a code.
        inviteCodeLabel: '',
        inviteCode: '',
    });
};

// An invite's share card changes only when the inviter renames themselves, and every unfurler
// keeps its own copy anyway.
const HABITS_INVITE_CARD_CACHE = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400';

const renderHabitsInviteCard = async (req, res, invitePath: string) => {
    const { localeCode, path: unprefixedPath } = splitHabitsInviteLocalePrefix(invitePath);
    const match = matchHabitsInviteRoute(unprefixedPath);
    try {
        if (!match) {
            throw new Error('not an invite path');
        }
        const { inviterName } = await resolveHabitsInviter(match);
        const svg = buildHabitsInviteCardSvg({
            locale: resolveInviteRequestLocale(req, localeCode),
            inviterName,
            habitName: sanitizeInviteHabitName(req.query?.habit),
        });
        const png = await renderSvgToPng(svg, HABITS_CARD_FONTS_DIR);
        res.setHeader('Cache-Control', HABITS_INVITE_CARD_CACHE);
        res.type('image/png');
        return res.send(png);
    } catch (err) {
        // Same fallback as the challenge card: an unfurler that gets an error caches "no image".
        res.setHeader('Cache-Control', HABITS_NO_STORE);
        return res.redirect(302, '/assets/images/habits-og-image.png');
    }
};

// ── Challenges (habits.therr.com/c/:token) ──
// See utilities/habitsChallenge.ts. The page and its share card read the same public endpoint.

// Standings move with every check-in, so both are cached briefly. A share card is fetched once
// by each unfurler and then held by that platform anyway.
const HABITS_CHALLENGE_PAGE_CACHE = 'public, max-age=60, s-maxage=60, stale-while-revalidate=300';
const HABITS_CHALLENGE_PAGE_PRIVATE_CACHE = 'private, max-age=60';
const HABITS_CHALLENGE_CARD_CACHE = 'public, max-age=300, s-maxage=600, stale-while-revalidate=3600';
const HABITS_CHALLENGE_LOOKUP_TIMEOUT_MS = 4000;

const fetchPublicChallenge = async (token: string, locale: HabitsLandingLocale): Promise<IPublicChallenge | null> => {
    try {
        // Same brand-scoping trap as resolveHabitsInviter: send the habits header explicitly.
        const response = await axios.get(
            `/users-service/habits/challenges/by-token/${encodeURIComponent(token)}`,
            {
                timeout: HABITS_CHALLENGE_LOOKUP_TIMEOUT_MS,
                // The locale names a member who has no username ("Someone").
                headers: { 'x-brand-variation': BrandVariations.HABITS, 'x-localecode': locale },
            },
        );
        return response?.data?.joinToken ? response.data : null;
    } catch (err) {
        return null;
    }
};

/** The language a URL names with `?lang=`, or null when it leaves the choice to the visitor. */
const getRequestedHabitsLocale = (req) => getHabitsLandingLocaleByCode(typeof req.query?.lang === 'string' ? req.query.lang : null);

const renderHabitsChallengeView = async (req, res, token: string) => {
    const locale = resolveInviteRequestLocale(req, null);
    const challenge = await fetchPublicChallenge(token, locale);

    if (!challenge) {
        res.setHeader('Cache-Control', HABITS_NO_STORE);
        return res.status(404).render('habits/invite', {
            ...buildHabitsChallengeNotFoundViewContext(locale, req.path),
            inviteCodeLabel: '',
            inviteCode: '',
        });
    }

    // Without `?lang=` the language depends on who is asking, and Cloudflare ignores Vary on HTML:
    // a shared copy would hand one visitor's language to everyone. See renderHabitsLandingView.
    const context = buildChallengeViewContext(challenge, locale);
    if (getRequestedHabitsLocale(req)) {
        res.setHeader('Cache-Control', HABITS_CHALLENGE_PAGE_CACHE);
    } else {
        res.setHeader('Cache-Control', HABITS_CHALLENGE_PAGE_PRIVATE_CACHE);
        res.setHeader('Vary', 'Accept-Language, Cookie');
    }
    // Handlebars escapes `{{value}}`; the JSON values go into a <script> via triple-stash, so
    // they are serialized (which escapes <, > and &) rather than interpolated raw.
    return res.render('habits/challenge', {
        ...context,
        apiBaseJson: serialize(
            (globalConfig[process.env.NODE_ENV] || globalConfig.production).baseApiGatewayRoute,
            { isJSON: true },
        ),
        joinTokenJson: serialize(challenge.joinToken, { isJSON: true }),
        habitGoalIdJson: serialize(challenge.habitGoalId, { isJSON: true }),
        isJoinableJson: serialize(context.isJoinable, { isJSON: true }),
        shareUrlJson: serialize(context.shareUrl, { isJSON: true }),
        localeJson: serialize(context.locale, { isJSON: true }),
        scriptCopyJson: serialize(context.scriptCopy, { isJSON: true }),
    });
};

const renderHabitsChallengeCard = async (req, res, token: string) => {
    // Only the URL picks the card's language, because the image is cached for everyone.
    const locale = getRequestedHabitsLocale(req) || 'en-us';
    const challenge = await fetchPublicChallenge(token, locale);

    try {
        if (!challenge) {
            throw new Error('challenge not found');
        }
        const svg = buildChallengeCardSvg(challenge, locale);
        const png = await renderSvgToPng(svg, HABITS_CARD_FONTS_DIR);
        res.setHeader('Cache-Control', HABITS_CHALLENGE_CARD_CACHE);
        res.type('image/png');
        return res.send(png);
    } catch (err) {
        // An unfurler that gets an error caches "no image" for the link. The generic brand
        // card is a better thing to remember than nothing.
        res.setHeader('Cache-Control', HABITS_NO_STORE);
        return res.redirect(302, '/assets/images/habits-og-image.png');
    }
};

/**
 * The Friends with Habits landing page, in English ('/'), Spanish ('/es') or French ('/fr').
 *
 * '/' picks a language for visitors who did not ask for one — the remembered switcher
 * choice, else the browser's Accept-Language — so a visitor from Mexico arriving on the
 * bare domain is redirected to '/es'. See utilities/habitsLanding.ts for the full order.
 */
const renderHabitsLandingView = (req, res, resolution: HabitsLandingResolution) => {
    if (resolution.action === 'redirect') {
        // Depends on the visitor's cookie and language, so no shared cache may keep it.
        res.setHeader('Cache-Control', HABITS_NO_STORE);
        res.setHeader('Vary', 'Accept-Language, Cookie');
        if (resolution.setCookie) {
            res.setHeader('Set-Cookie', resolution.setCookie);
        }
        return res.redirect(302, resolution.location);
    }

    if (req.path === '/') {
        // A Spanish- or French-preferring browser is redirected away from '/', so the English
        // body it would otherwise get is only correct for the headers that produced it. Vary says
        // so, but a CDN (Cloudflare among them) ignores Vary on HTML and would hand one cached
        // English copy to every visitor, so the redirect would never fire on a cache hit. Hence
        // `private`: the browser may keep its own copy, which Vary does describe, and no shared
        // cache keeps one. '/es' and '/fr' are the same for everyone and stay shared-cacheable.
        res.setHeader('Cache-Control', HABITS_LANDING_ROOT_CACHE);
        res.setHeader('Vary', 'Accept-Language, Cookie');
    } else {
        res.setHeader('Cache-Control', HABITS_DEFAULT_CACHE);
    }
    return res.render('habits/landing', {
        ...buildHabitsLandingViewContext(resolution.locale, {
            freeHabitLimit: HABITS_FREE_HABIT_LIMIT,
            referralFriendCount: HABITS_REFERRAL_REWARD_FRIEND_COUNT,
            referralActiveDays: HABITS_REFERRAL_REWARD_ACTIVE_DAYS,
        }),
        popularChallengeLinks: getHabitsChallengeLinksByTemplate(resolution.locale),
        // "Full comparison" links under the landing table, one per /vs/<app> page (#3529).
        compareLinks: getHabitsCompareLandingLinks(resolution.locale),
        // The iOS waitlist dialog posts to /subscribers/signup. The value is build-time
        // config, identical for every visitor, so it does not make this page unsafe to
        // serve from the shared cache HABITS_DEFAULT_CACHE puts it in.
        apiBaseJson: serialize(
            (globalConfig[process.env.NODE_ENV] || globalConfig.production).baseApiGatewayRoute,
            { isJSON: true },
        ),
    });
};

app.use(async (req, res, next) => {
    if (!HABITS_HOSTS.has(req.hostname)) {
        return next();
    }
    // Set on res.locals rather than passed per `res.render` call: Express merges
    // locals into every view's context, so a habits view added later inherits
    // analytics without anyone remembering to wire it. That is the failure this
    // fixes — the views were never tagged at all, and nothing failed loudly.
    res.locals.gaMeasurementIdsJson = HABITS_GA_MEASUREMENT_IDS_JSON;
    // Crawler policy for this host. Deliberately permissive to AI retrieval agents —
    // GEO discovery is the point of this subdomain — but the personal, token-bearing
    // and auth-sensitive paths are kept out of the crawl budget. They already carry
    // `<meta name="robots" content="noindex">`; this stops the fetch as well.
    if (req.path === '/robots.txt') {
        res.type('text/plain');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.send([
            'User-agent: *',
            'Allow: /',
            'Disallow: /invite/',
            'Disallow: /claim-pact/',
            'Disallow: /verify-account',
            'Disallow: /login',
            'Disallow: /logout',
            // The signed-in web app. Nothing to index: every view is the visitor's own data.
            'Disallow: /app$',
            'Disallow: /app/',
            'Disallow: /emails/',
            // /register is deliberately NOT disallowed despite being noindex.
            // It is a paid-campaign destination, and Google Ads' own crawler
            // disapproves ads whose landing path it cannot fetch. noindex keeps
            // it out of the index; a Disallow would additionally stop the
            // noindex being seen, which is the worse of the two failures.
            '',
            'Sitemap: https://habits.therr.com/sitemap.xml',
            '',
        ].join('\n'));
    }
    // Without this, a brand-new subdomain with no inbound links has no discovery
    // path at all beyond the therr.app footer link.
    if (req.path === '/sitemap.xml') {
        const today = new Date().toISOString().split('T')[0];
        const urls: { loc: string; priority: string; changefreq: string; lastmod?: string; alternates?: { hreflang: string; href: string }[] }[] = [
            { loc: 'https://habits.therr.com/', priority: '1.0', changefreq: 'weekly' },
            { loc: 'https://habits.therr.com/es', priority: '1.0', changefreq: 'weekly' },
            { loc: 'https://habits.therr.com/fr', priority: '1.0', changefreq: 'weekly' },
            { loc: 'https://habits.therr.com/blog', priority: '0.8', changefreq: 'weekly' },
            { loc: 'https://habits.therr.com/coaches', priority: '0.8', changefreq: 'monthly' },
            // Generated from the same list the routes serve, so a new cross-post is
            // never published without a sitemap entry — this subdomain has almost no
            // inbound links, so the sitemap is most of how a page gets discovered.
            ...HABITS_BLOG_POSTS.map((post) => ({
                loc: post.canonicalUrl,
                priority: '0.7',
                changefreq: 'monthly',
            })),
            // Challenge guides and their hubs, from the same route table that serves them. Each
            // carries its real content date (not today) and its hreflang siblings.
            ...getHabitsChallengeSitemapEntries(),
            // Comparison pages (/vs/habitshare, /vs/habitica and their /es, /fr siblings), also from
            // the route table that serves them.
            ...getHabitsCompareSitemapEntries(),
            { loc: 'https://habits.therr.com/privacy-policy', priority: '0.4', changefreq: 'yearly' },
            { loc: 'https://habits.therr.com/terms-of-service', priority: '0.4', changefreq: 'yearly' },
        ];
        const urlXml = urls.map(({
            loc, priority, changefreq, lastmod, alternates,
        }) => `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${lastmod || today}</lastmod>`
            + `${(alternates || []).map(({ hreflang, href }) => `\n    <xhtml:link rel="alternate" hreflang="${hreflang}" href="${href}"/>`).join('')}`
            + `\n    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>\n  </url>`);
        res.type('application/xml');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.send('<?xml version="1.0" encoding="utf-8" standalone="yes" ?>\n'
            + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
            + `${urlXml.join('\n')}\n</urlset>`);
    }
    // The app-wide /llms.txt route is registered *after* this middleware and is
    // therr.com-specific anyway, so on this host it used to hit the hard 404 below.
    if (req.path === '/llms.txt') {
        // A template: the config-driven facts and the dated Founder Pass lines are filled in per
        // request (utilities/habitsLlmsTxt.ts). The file is read once; it only changes on deploy.
        habitsLlmsTxtTemplate = habitsLlmsTxtTemplate
            ?? fs.readFileSync(path.resolve(__dirname, '../build/static/habits-llms.txt'), 'utf8');
        res.type('text/plain');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.send(renderHabitsLlmsTxt(habitsLlmsTxtTemplate, {
            freeHabitLimit: HABITS_FREE_HABIT_LIMIT,
            referralFriendCount: HABITS_REFERRAL_REWARD_FRIEND_COUNT,
            referralActiveDays: HABITS_REFERRAL_REWARD_ACTIVE_DAYS,
        }));
    }
    if (isHabitsBlogListPath(req.path)) {
        res.setHeader('Cache-Control', HABITS_DEFAULT_CACHE);
        return res.render('habits/blog-list', {
            title: HABITS_BLOG_LIST_TITLE,
            description: HABITS_BLOG_LIST_DESCRIPTION,
            canonicalUrl: 'https://habits.therr.com/blog',
            posts: HABITS_BLOG_POSTS,
        });
    }
    // Returns null for an unknown slug as well as a non-blog path, so a mistyped
    // URL falls through to the 404 below rather than rendering an empty post.
    const blogPost = matchHabitsBlogPost(req.path);
    if (blogPost) {
        res.setHeader('Cache-Control', HABITS_DEFAULT_CACHE);
        return res.render('habits/blog-post', {
            // `title` is the <title> tag and carries the brand suffix; `postTitle`
            // is the <h1>, which should not repeat it.
            title: `${blogPost.title} — Friends with Habits`,
            postTitle: blogPost.title,
            description: blogPost.description,
            keywords: blogPost.keywords,
            canonicalUrl: blogPost.canonicalUrl,
            date: blogPost.date,
            dateDisplay: blogPost.dateDisplay,
            author: blogPost.author,
            bodyHtml: blogPost.bodyHtml,
            relatedLandingUrl: blogPost.relatedLandingUrl,
            jsonLd: buildHabitsBlogJsonLd(blogPost),
        });
    }
    // Challenge guides (/challenges, /es/retos, /fr/defis and the pages under them). See
    // utilities/habitsChallengePages.ts. Static content, identical for every visitor.
    const challengeGuideMatch = matchHabitsChallengePath(req.path);
    if (challengeGuideMatch) {
        res.setHeader('Cache-Control', HABITS_DEFAULT_CACHE);
        if (challengeGuideMatch.kind === 'hub') {
            return res.render('habits/challenge-hub', buildHabitsChallengeHubViewContext(challengeGuideMatch.locale));
        }
        return res.render('habits/challenge-guide', buildHabitsChallengePageViewContext(
            challengeGuideMatch.locale,
            challengeGuideMatch.template,
            challengeGuideMatch.days,
        ));
    }
    // Comparison pages (/vs/<app>, /es/vs/<app>, /fr/vs/<app>). See utilities/habitsComparePages.ts.
    // An unknown slug is not in the route table, so it falls through to the 404 below.
    const compareMatch = matchHabitsComparePath(req.path);
    if (compareMatch) {
        res.setHeader('Cache-Control', HABITS_DEFAULT_CACHE);
        return res.render('habits/compare', buildHabitsComparePageViewContext(
            compareMatch.locale,
            compareMatch.competitor,
            { freeHabitLimit: HABITS_FREE_HABIT_LIMIT },
        ));
    }
    const challengeCardMatch = req.path.match(CHALLENGE_CARD_PATH_RE);
    if (challengeCardMatch) {
        return renderHabitsChallengeCard(req, res, challengeCardMatch[1]);
    }
    const challengeMatch = req.path.match(CHALLENGE_PATH_RE);
    if (challengeMatch) {
        return renderHabitsChallengeView(req, res, challengeMatch[1]);
    }
    const profileMatch = req.path.match(HABITS_PROFILE_PATH_RE);
    if (profileMatch) {
        const userName = profileMatch[1];
        try {
            // Same brand-scoping trap as resolveHabitsInviter: without the habits header the lookup
            // resolves against axios' THERR default and 404s every habits-only profile.
            const apiResponse = await axios.get(
                `/users-service/users/by-username/${encodeURIComponent(userName)}`,
                { headers: { 'x-brand-variation': BrandVariations.HABITS } },
            );
            const userInView = apiResponse?.data;
            if (!userInView || !userInView.userName) {
                return res.status(404).render('habits/profile-not-found', {
                    title: 'User not found — Friends with Habits',
                    description: 'This Friends with Habits profile could not be found.',
                    canonicalUrl: `https://habits.therr.com/u/${userName}`,
                    userName,
                });
            }
            const displayName = userInView.isBusinessAccount
                ? userInView.firstName
                : [userInView.firstName, userInView.lastName].filter(Boolean).join(' ').trim();
            const resolvedDisplayName = displayName || userInView.userName;
            const avatarUri = getUserImageUri({ details: userInView }, 480) || '';
            const firstInitial = (resolvedDisplayName || '?').trim().charAt(0).toUpperCase() || '?';
            const appBrands: string[] = Array.isArray(userInView.appBrands) ? userInView.appBrands : [];
            const hasTherrAccount = appBrands.includes(BrandVariations.THERR);
            const bio = userInView.settingsBio || '';
            res.setHeader('Cache-Control', 'public, max-age=120, s-maxage=600, stale-while-revalidate=3600');
            // Hand raw values to Handlebars; `{{value}}` HTML-escapes by default. Pre-escaping
            // here would double-encode any `&`, `<`, `>`, `"`, or `'` in user-supplied first/last
            // name or bio (e.g. `Jane & John` would render as `Jane &amp;amp; John`).
            return res.render('habits/profile', {
                title: `${resolvedDisplayName} on Friends with Habits`,
                description: `${resolvedDisplayName}'s profile on Friends with Habits — pact up, check in, build streaks.`,
                canonicalUrl: `https://habits.therr.com/u/${userInView.userName}`,
                displayName: resolvedDisplayName,
                userName: userInView.userName,
                bio,
                avatarUri,
                hasAvatar: !!avatarUri,
                hasBio: !!bio,
                firstInitial,
                hasTherrAccount,
                therrProfileUrl: `https://www.therr.com/u/${userInView.userName}`,
            });
        } catch (err) {
            if (isPrivateProfileError(err)) {
                // Still a 404 to crawlers and link previews: there is no public page here.
                return res.status(404).render('habits/profile-not-found', {
                    title: 'Private profile — Friends with Habits',
                    description: 'This Friends with Habits profile is private.',
                    canonicalUrl: `https://habits.therr.com/u/${userName}`,
                    userName,
                    isPrivate: true,
                });
            }
            return res.status(404).render('habits/profile-not-found', {
                title: 'User not found — Friends with Habits',
                description: 'This Friends with Habits profile could not be found.',
                canonicalUrl: `https://habits.therr.com/u/${userName}`,
                userName,
            });
        }
    }
    // `/habits/<id>` from a retention email, with no app to catch it (#3286): Play on Android,
    // the web app's habit elsewhere. See resolveHabitDeepLinkRedirect.
    const habitDeepLink = resolveHabitDeepLinkRedirect(req.path, req.query, req.headers['user-agent']);
    if (habitDeepLink) {
        res.setHeader('Cache-Control', 'no-store');
        return res.redirect(302, habitDeepLink);
    }
    const inviteCardPath = matchHabitsInviteCardPath(req.path);
    if (inviteCardPath) {
        return renderHabitsInviteCard(req, res, inviteCardPath);
    }
    // An invite path may carry a language prefix ('/es/invite/<user>'); see habitsSubdomainRoutes.ts.
    const invitePrefix = splitHabitsInviteLocalePrefix(req.path);
    const inviteMatch = matchHabitsInviteRoute(invitePrefix.path);
    if (inviteMatch) {
        return renderHabitsInviteView(req, res, inviteMatch, invitePrefix.localeCode);
    }
    // The signed-in web app (utilities/habitsApp.ts). The shell carries no user data, only
    // the dictionary for the visitor's language, but that language comes from their cookie
    // and Accept-Language, so it must not be shared-cached under one URL.
    if (isHabitsAppPath(req.path)) {
        res.setHeader('Cache-Control', HABITS_APP_SHELL_CACHE);
        res.setHeader('Vary', 'Accept-Language, Cookie');
        return res.render('habits/app', buildHabitsAppViewContext(
            resolveHabitsAppLocale({
                cookieHeader: req.headers.cookie,
                acceptLanguage: req.headers['accept-language'],
            }),
            {
                apiBase: (globalConfig[process.env.NODE_ENV] || globalConfig.production).baseApiGatewayRoute,
                assetVersion: HABITS_APP_ASSET_VERSION,
                pathname: req.path,
            },
        ));
    }
    const landingResolution = resolveHabitsLandingRequest({
        pathname: req.path,
        search: req.originalUrl.split('?')[1] || '',
        cookieHeader: req.headers.cookie,
        acceptLanguage: req.headers['accept-language'],
    });
    if (landingResolution) {
        return renderHabitsLandingView(req, res, landingResolution);
    }
    const renderer = HABITS_ROUTE_RENDERERS[req.path];
    if (!renderer) {
        return res.status(404).type('text/plain').send('Not found');
    }
    res.setHeader('Cache-Control', renderer.cacheControl || HABITS_DEFAULT_CACHE);
    const renderContext: Record<string, unknown> = {
        title: renderer.title,
        description: renderer.description,
        canonicalUrl: `https://habits.therr.com${req.path === '/' ? '' : req.path}`,
    };
    if (renderer.authPage) {
        const { locale, setCookie } = resolveHabitsAuthLocale({
            langParam: req.query?.lang,
            cookieHeader: req.headers.cookie,
            acceptLanguage: req.headers['accept-language'],
        });
        if (setCookie) {
            res.setHeader('Set-Cookie', setCookie);
        }
        Object.assign(renderContext, buildHabitsAuthViewContext(renderer.authPage, locale));
    }
    if (renderer.needsApiBase) {
        // serialize-javascript escapes <, >, &, etc. so it's safe to interpolate
        // into a <script> body via Handlebars triple-stash ({{{apiBaseJson}}}).
        renderContext.apiBaseJson = serialize(
            (globalConfig[process.env.NODE_ENV] || globalConfig.production).baseApiGatewayRoute,
            { isJSON: true },
        );
    }
    return res.render(renderer.view, renderContext);
});

app.get('/robots.txt', express.static(path.join(__dirname, '/../build/static/robots.txt')));
app.get('/llms.txt', express.static(path.join(__dirname, '/../build/static/llms.txt')));
app.get('/opensearch.xml', express.static(path.join(__dirname, '/../build/static/opensearch.xml')));

// AI crawler policy — complements robots.txt with per-LLM-agent permissions.
// Served at both /ai.txt and /.well-known/ai.txt (the emerging canonical location).
// express.static() takes a directory, not a file, so the previous form here never
// served anything; /ai.txt only worked because expressStaticGzip had already
// answered it, and /.well-known/ai.txt 404'd.
app.get(['/ai.txt', '/.well-known/ai.txt'], (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.type('text/plain');
    return res.sendFile('ai.txt', { root: path.resolve(__dirname, '../build/static') });
});

// IndexNow key file endpoint for Bing/Yandex verification
// Key must be alphanumeric/hyphens only (8-128 chars) to prevent route injection
const indexNowKey = process.env.INDEXNOW_API_KEY;
if (indexNowKey && /^[a-zA-Z0-9-]{8,128}$/.test(indexNowKey)) {
    app.get(`/${indexNowKey}.txt`, (req, res) => {
        res.type('text/plain').send(indexNowKey);
    });
}

// Dynamic sitemap index with paginated space sub-sitemaps
const SITEMAP_CACHE_TTL = 60 * 60 * 1000; // 1 hour
const ITEMS_PER_SITEMAP = 1000;
const SPACES_PER_SITEMAP = ITEMS_PER_SITEMAP;

// Cache for sitemap pages: key is page identifier (e.g., 'index', 'static', 'spaces-1')
const sitemapCaches: Record<string, { xml: string; timestamp: number }> = {};

const getSitemapCache = (key: string): string | null => {
    const cached = sitemapCaches[key];
    if (cached && (Date.now() - cached.timestamp) < SITEMAP_CACHE_TTL) {
        return cached.xml;
    }
    return null;
};

const setSitemapCache = (key: string, xml: string) => {
    sitemapCaches[key] = { xml, timestamp: Date.now() };
};

// Build URL entries for English (unprefixed), Spanish (/es), and French Canadian (/fr) versions.
// `localeEntries: false` lists only the English URL, for pages whose /es and /fr variants
// are canonicalized to it: a sitemap should list canonical URLs only. The hreflang links
// stay on the entry either way.
const buildUrlSet = (loc: string, lastmod: string, priority: string, { localeEntries = true }: { localeEntries?: boolean } = {}) => {
    const esLoc = loc === '/' ? '/es' : `/es${loc}`;
    const frLoc = loc === '/' ? '/fr' : `/fr${loc}`;
    // eslint-disable-next-line max-len
    const hreflangLinks = `    <xhtml:link rel="alternate" hreflang="en-US" href="https://www.therr.com${loc}" />\n    <xhtml:link rel="alternate" hreflang="es-MX" href="https://www.therr.com${esLoc}" />\n    <xhtml:link rel="alternate" hreflang="fr-CA" href="https://www.therr.com${frLoc}" />\n    <xhtml:link rel="alternate" hreflang="x-default" href="https://www.therr.com${loc}" />`;
    // eslint-disable-next-line max-len
    const enEntry = `  <url>\n    <loc>https://www.therr.com${loc}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <priority>${priority}</priority>\n${hreflangLinks}\n  </url>`;
    if (!localeEntries) {
        return enEntry;
    }
    // eslint-disable-next-line max-len
    const esEntry = `  <url>\n    <loc>https://www.therr.com${esLoc}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <priority>${priority}</priority>\n${hreflangLinks}\n  </url>`;
    // eslint-disable-next-line max-len
    const frEntry = `  <url>\n    <loc>https://www.therr.com${frLoc}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <priority>${priority}</priority>\n${hreflangLinks}\n  </url>`;
    return `${enEntry}\n${esEntry}\n${frEntry}`;
};

// Fetch a page of spaces for sitemap generation
// latitude=0&longitude=0 with a global distanceOverride fetches all spaces regardless of location
const fetchSpacesPage = async (pageNumber: number): Promise<any[]> => {
    const response = await axios.post(
        `/maps-service/spaces/list?itemsPerPage=${SPACES_PER_SITEMAP}&pageNumber=${pageNumber}&latitude=0&longitude=0`,
        { distanceOverride: 40075 * (1000 / 2) },
    );
    return response?.data?.results || [];
};

// Fetch a page of events for sitemap generation
// latitude=0&longitude=0 with a global distanceOverride fetches all events regardless of location
const fetchEventsPage = async (pageNumber: number): Promise<any[]> => {
    const response = await axios.post(
        `/maps-service/events/search?itemsPerPage=${ITEMS_PER_SITEMAP}&pageNumber=${pageNumber}&latitude=0&longitude=0`,
        { distanceOverride: 40075 * (1000 / 2) },
    );
    return response?.data?.results || [];
};

// Fetch a page of public groups/forums for sitemap generation
const fetchGroupsPage = async (pageNumber: number): Promise<any[]> => {
    const response = await axios.post(
        `/messages-service/forums/search?itemsPerPage=${ITEMS_PER_SITEMAP}&pageNumber=${pageNumber}`,
        {},
    );
    return response?.data?.results || [];
};

// Discover total pages for a given fetch function
const discoverTotalPages = async (
    fetchFn: (page: number) => Promise<any[]>,
): Promise<number> => {
    let totalPages = 0;
    let page = 1;
    // eslint-disable-next-line no-constant-condition
    while (true) {
        // eslint-disable-next-line no-await-in-loop
        const results = await fetchFn(page);
        if (results.length > 0) {
            totalPages = page;
        }
        if (results.length < ITEMS_PER_SITEMAP) {
            break;
        }
        page += 1;
    }
    return totalPages;
};

// Sitemap index: /sitemap.xml
// Discovers total pages by fetching spaces until an empty page is returned
app.get('/sitemap.xml', async (req, res) => {
    const cached = getSitemapCache('index');
    if (cached) {
        res.set('Content-Type', 'application/xml');
        res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
        return res.send(cached);
    }

    let totalSpacePages = 0;
    let totalEventPages = 0;
    let totalGroupPages = 0;

    try {
        totalSpacePages = await discoverTotalPages(fetchSpacesPage);
    } catch (err) {
        printLogs({
            level: 'error',
            messageOrigin: 'SERVER_CLIENT',
            messages: 'Failed to fetch space count for sitemap index',
            tracer: beeline,
            traceArgs: { errorMessage: (err as any)?.message },
        });
        totalSpacePages = 1;
    }

    try {
        totalEventPages = await discoverTotalPages(fetchEventsPage);
    } catch (err) {
        printLogs({
            level: 'error',
            messageOrigin: 'SERVER_CLIENT',
            messages: 'Failed to fetch event count for sitemap index',
            tracer: beeline,
            traceArgs: { errorMessage: (err as any)?.message },
        });
    }

    try {
        totalGroupPages = await discoverTotalPages(fetchGroupsPage);
    } catch (err) {
        printLogs({
            level: 'error',
            messageOrigin: 'SERVER_CLIENT',
            messages: 'Failed to fetch group count for sitemap index',
            tracer: beeline,
            traceArgs: { errorMessage: (err as any)?.message },
        });
    }

    const today = new Date().toISOString().split('T')[0];

    const sitemaps = [
        `  <sitemap>\n    <loc>https://www.therr.com/sitemap-static.xml</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`,
        `  <sitemap>\n    <loc>https://www.therr.com/sitemap-city-categories.xml</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`,
        `  <sitemap>\n    <loc>https://www.therr.com/sitemap-guides.xml</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`,
        ...Array.from({ length: totalSpacePages }, (_, i) => (
            `  <sitemap>\n    <loc>https://www.therr.com/sitemap-spaces-${i + 1}.xml</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`
        )),
        ...Array.from({ length: totalEventPages }, (_, i) => (
            `  <sitemap>\n    <loc>https://www.therr.com/sitemap-events-${i + 1}.xml</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`
        )),
        ...Array.from({ length: totalGroupPages }, (_, i) => (
            `  <sitemap>\n    <loc>https://www.therr.com/sitemap-groups-${i + 1}.xml</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`
        )),
    ];

    // eslint-disable-next-line max-len
    const xml = `<?xml version="1.0" encoding="utf-8" standalone="yes" ?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemaps.join('\n')}\n</sitemapindex>`;

    setSitemapCache('index', xml);
    res.set('Content-Type', 'application/xml');
    res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
    return res.send(xml);
});

// Static pages sitemap: /sitemap-static.xml
app.get('/sitemap-static.xml', (req, res) => {
    const cached = getSitemapCache('static');
    if (cached) {
        res.set('Content-Type', 'application/xml');
        res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
        return res.send(cached);
    }

    // Category landing pages for SEO (e.g. /locations/restaurants, /locations/bars)
    const categoryUrls = Object.values(Categories.CategorySlugMap).map((slug) => ({
        loc: `/locations/${slug}`,
        priority: '0.85',
    }));

    // City landing pages for SEO (e.g. /locations/city/denver-co)
    const cityUrls = Cities.CitiesList.map((city) => ({
        loc: `/locations/city/${city.slug}`,
        priority: '0.80',
    }));

    const staticUrls = [
        { loc: '/', priority: '1.0' },
        { loc: '/login', priority: '0.8' },
        { loc: '/register', priority: '0.8' },
        { loc: '/locations', priority: '0.9' },
        { loc: '/locations/cities', priority: '0.9' },
        { loc: '/locations/categories', priority: '0.9' },
        { loc: '/api-access', priority: '0.6' },
        ...categoryUrls,
        ...cityUrls,
    ];

    const today = new Date().toISOString().split('T')[0];
    const urls = staticUrls.map((u) => buildUrlSet(u.loc, today, u.priority));

    // eslint-disable-next-line max-len
    const xml = `<?xml version="1.0" encoding="utf-8" standalone="yes" ?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>`;

    setSitemapCache('static', xml);
    res.set('Content-Type', 'application/xml');
    res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
    return res.send(xml);
});

// City + category combination sitemap: /sitemap-city-categories.xml
// Generates one URL per city × category combination (~900 pages × 3 locales)
app.get('/sitemap-city-categories.xml', (req, res) => {
    const cached = getSitemapCache('city-categories');
    if (cached) {
        res.set('Content-Type', 'application/xml');
        res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
        return res.send(cached);
    }

    const today = new Date().toISOString().split('T')[0];
    const categorySlugs = Object.values(Categories.CategorySlugMap);
    const urls: string[] = [];

    Cities.CitiesList.forEach((city) => {
        categorySlugs.forEach((catSlug) => {
            urls.push(buildUrlSet(`/locations/city/${city.slug}/${catSlug}`, today, '0.75'));
        });
    });

    // eslint-disable-next-line max-len
    const xml = `<?xml version="1.0" encoding="utf-8" standalone="yes" ?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>`;

    setSitemapCache('city-categories', xml);
    res.set('Content-Type', 'application/xml');
    res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
    return res.send(xml);
});

// Editorial guides sitemap: /sitemap-guides.xml
// Includes the /guides hub, per-city/category hubs, and each published post.
app.get('/sitemap-guides.xml', (req, res) => {
    const cached = getSitemapCache('guides');
    if (cached) {
        res.set('Content-Type', 'application/xml');
        res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
        return res.send(cached);
    }

    const today = new Date().toISOString().split('T')[0];
    const posts = getPublishedGuides();
    const cities = new Set<string>();
    const categories = new Set<string>();
    const hashtags = new Set<string>();
    posts.forEach((p) => {
        if (p.city) cities.add(p.city);
        if (p.category) categories.add(p.category);
        if (p.hashtag) hashtags.add(p.hashtag);
    });

    const urls: string[] = [];
    urls.push(buildUrlSet('/guides', today, '0.85'));
    cities.forEach((c) => urls.push(buildUrlSet(`/guides/city/${c}`, today, '0.75')));
    categories.forEach((c) => {
        const slug = getCategoryUrlSlug(c);
        if (slug) urls.push(buildUrlSet(`/guides/category/${slug}`, today, '0.75'));
    });
    hashtags.forEach((h) => urls.push(buildUrlSet(`/guides/hashtag/${h}`, today, '0.75')));
    posts.forEach((p) => {
        const lastmod = (p.updatedAt || p.publishedAt || today).slice(0, 10);
        urls.push(buildUrlSet(`/guides/${p.slug}`, lastmod, '0.80'));
    });

    // eslint-disable-next-line max-len
    const xml = `<?xml version="1.0" encoding="utf-8" standalone="yes" ?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>`;

    setSitemapCache('guides', xml);
    res.set('Content-Type', 'application/xml');
    res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
    return res.send(xml);
});

// Paginated spaces sitemaps: /sitemap-spaces-1.xml, /sitemap-spaces-2.xml, etc.
app.get(/^\/sitemap-spaces-(\d+)\.xml$/, async (req, res) => {
    const page = parseInt(req.params[0], 10);
    if (page < 1 || Number.isNaN(page)) {
        return res.status(404).send('Not found');
    }

    const cacheKey = `spaces-${page}`;
    const cached = getSitemapCache(cacheKey);
    if (cached) {
        res.set('Content-Type', 'application/xml');
        res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
        return res.send(cached);
    }

    let spaces: any[] = [];
    try {
        spaces = await fetchSpacesPage(page);
    } catch (err) {
        console.log(err);
        printLogs({
            level: 'error',
            messageOrigin: 'SERVER_CLIENT',
            messages: `Failed to fetch spaces for sitemap page ${page}`,
            tracer: beeline,
            traceArgs: { errorMessage: (err as any)?.message },
        });
    }

    if (spaces.length === 0) {
        return res.status(404).send('Not found');
    }

    // Filter out non-public spaces (e.g. businesses marked as closed).
    // The API does not filter by isPublic, so we must do it client-side.
    // This may result in some sitemap pages having fewer entries than SPACES_PER_SITEMAP.
    const publicSpaces = spaces.filter((space: any) => space.isPublic !== false);

    if (publicSpaces.length === 0) {
        return res.status(404).send('Not found');
    }

    const today = new Date().toISOString().split('T')[0];

    // Collect public image URLs for a space to emit via <image:image> sitemap extension.
    // Only public photos (USER_IMAGE_PUBLIC) are crawlable; signed/private URLs are skipped.
    const getSpaceImageTags = (space: any): string => {
        if (!Array.isArray(space?.medias) || space.medias.length === 0) return '';
        const imageUrls: string[] = [];
        space.medias.forEach((media: any) => {
            if (!media?.path || media?.type !== Content.mediaTypes.USER_IMAGE_PUBLIC) return;
            const uri = getUserContentUri(media, 1200, 1200);
            if (/\.(jpe?g|png|webp)(\?|$)/i.test(uri)) {
                imageUrls.push(uri);
            }
        });
        // Google accepts up to 1000 images per URL but most sites limit for file size
        return imageUrls.slice(0, 10).map((url) => (
            `    <image:image>\n      <image:loc>${url.replace(/&/g, '&amp;')}</image:loc>\n    </image:image>`
        )).join('\n');
    };

    const urls = publicSpaces.map((space: any) => {
        const lastmod = space.updatedAt ? new Date(space.updatedAt).toISOString().split('T')[0] : today;
        const slug = buildSpaceSlug(space.notificationMsg, space.addressLocality, space.addressRegion);
        const spacePath = slug ? `/spaces/${space.id}/${slug}` : `/spaces/${space.id}`;
        // /es and /fr space pages canonicalize to the English URL (#3531), so only it is listed.
        const urlSet = buildUrlSet(spacePath, lastmod, '0.7', {
            localeEntries: spaceHasLocalizedContent('es') || spaceHasLocalizedContent('fr-ca'),
        });
        const imageTags = getSpaceImageTags(space);
        if (!imageTags) return urlSet;
        // Inject <image:image> children into each <url> block (English variant only — Google
        // deduplicates images across hreflang variants anyway, so attaching to one is sufficient).
        return urlSet.replace(/( {2}<url>\n {4}<loc>https:\/\/www\.therr\.com\/spaces\/[^<]+<\/loc>[\s\S]*?)\n( {2}<\/url>)/, `$1\n${imageTags}\n$2`);
    });

    // eslint-disable-next-line max-len
    const xml = `<?xml version="1.0" encoding="utf-8" standalone="yes" ?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.join('\n')}\n</urlset>`;

    setSitemapCache(cacheKey, xml);
    res.set('Content-Type', 'application/xml');
    res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
    return res.send(xml);
});

// Paginated events sitemaps: /sitemap-events-1.xml, /sitemap-events-2.xml, etc.
app.get(/^\/sitemap-events-(\d+)\.xml$/, async (req, res) => {
    const page = parseInt(req.params[0], 10);
    if (page < 1 || Number.isNaN(page)) {
        return res.status(404).send('Not found');
    }

    const cacheKey = `events-${page}`;
    const cached = getSitemapCache(cacheKey);
    if (cached) {
        res.set('Content-Type', 'application/xml');
        res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
        return res.send(cached);
    }

    let events: any[] = [];
    try {
        events = await fetchEventsPage(page);
    } catch (err) {
        console.log(err);
        printLogs({
            level: 'error',
            messageOrigin: 'SERVER_CLIENT',
            messages: `Failed to fetch events for sitemap page ${page}`,
            tracer: beeline,
            traceArgs: { errorMessage: (err as any)?.message },
        });
    }

    // Filter out non-public events (API does not filter by isPublic)
    const publicEvents = events.filter((event: any) => event.isPublic !== false);

    if (publicEvents.length === 0) {
        return res.status(404).send('Not found');
    }

    const today = new Date().toISOString().split('T')[0];
    const urls = publicEvents.map((event: any) => {
        const lastmod = event.updatedAt ? new Date(event.updatedAt).toISOString().split('T')[0] : today;
        return buildUrlSet(`/events/${event.id}`, lastmod, '0.7');
    });

    // eslint-disable-next-line max-len
    const xml = `<?xml version="1.0" encoding="utf-8" standalone="yes" ?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>`;

    setSitemapCache(cacheKey, xml);
    res.set('Content-Type', 'application/xml');
    res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
    return res.send(xml);
});

// Paginated groups sitemaps: /sitemap-groups-1.xml, /sitemap-groups-2.xml, etc.
app.get(/^\/sitemap-groups-(\d+)\.xml$/, async (req, res) => {
    const page = parseInt(req.params[0], 10);
    if (page < 1 || Number.isNaN(page)) {
        return res.status(404).send('Not found');
    }

    const cacheKey = `groups-${page}`;
    const cached = getSitemapCache(cacheKey);
    if (cached) {
        res.set('Content-Type', 'application/xml');
        res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
        return res.send(cached);
    }

    let groups: any[] = [];
    try {
        groups = await fetchGroupsPage(page);
    } catch (err) {
        printLogs({
            level: 'error',
            messageOrigin: 'SERVER_CLIENT',
            messages: `Failed to fetch groups for sitemap page ${page}`,
            tracer: beeline,
            traceArgs: { errorMessage: (err as any)?.message },
        });
    }

    // Filter out non-public groups (API does not filter by isPublic)
    const publicGroups = groups.filter((group: any) => group.isPublic !== false);

    if (publicGroups.length === 0) {
        return res.status(404).send('Not found');
    }

    const today = new Date().toISOString().split('T')[0];
    const urls = publicGroups.map((group: any) => {
        const lastmod = group.updatedAt ? new Date(group.updatedAt).toISOString().split('T')[0] : today;
        return buildUrlSet(`/groups/${group.id}`, lastmod, '0.7');
    });

    // eslint-disable-next-line max-len
    const xml = `<?xml version="1.0" encoding="utf-8" standalone="yes" ?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>`;

    setSitemapCache(cacheKey, xml);
    res.set('Content-Type', 'application/xml');
    res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
    return res.send(xml);
});

app.get('/healthcheck', (req, res) => { res.status(200).json('OK'); }); // Healthcheck

// Redirect bare domain to www (preserves path and query string)
app.use((req, res, next) => {
    const host = req.hostname;
    if (host === 'therr.com') {
        return res.redirect(301, `https://www.therr.com${req.originalUrl}`);
    }
    next();
});

// Locale URL prefix support
const prefixToLocale: Record<string, string> = { es: 'es', fr: 'fr-ca' };

// Redirect /en/* to /* (strip unnecessary English prefix)
app.get('/en', (req, res) => res.redirect(301, '/'));
app.get('/en/*', (req, res) => {
    const stripped = req.path.replace(/^\/en/, '') || '/';
    res.redirect(301, stripped);
});

// Redirect /fr-ca/* to /fr/* (canonical French prefix)
app.get('/fr-ca', (req, res) => res.redirect(301, '/fr'));
app.get('/fr-ca/*', (req, res) => {
    const stripped = req.path.replace(/^\/fr-ca/, '/fr');
    res.redirect(301, stripped);
});

// Locale prefix middleware: detect and strip /es/ prefix before route matching
app.use((req: any, res, next) => {
    const localeMatch = req.path.match(/^\/(es|fr)(\/.*)?$/);
    if (localeMatch) {
        req.localeFromUrl = prefixToLocale[localeMatch[1]];
        req.localePrefix = `/${localeMatch[1]}`;
        const strippedPath = localeMatch[2] || '/';
        const queryString = req.url.includes('?') ? req.url.substring(req.url.indexOf('?')) : '';
        req.url = strippedPath + queryString;
    } else {
        req.localeFromUrl = 'en-us';
        req.localePrefix = '';
    }
    next();
});

const renderThoughtView = (req, res, config, {
    markup,
    state,
}, initialState, localeVars) => {
    const title = config.head.title;
    const description = config.head.description
        // eslint-disable-next-line max-len
        || 'Therr App is local-first community app and social network that allows connections through the digital space around us. We help you grow authentic connections daily.';

    const thoughtId = req.params?.thoughtId;
    const userState = initialState?.user || {};
    const thought = userState?.thoughts?.find((t) => t.id === thoughtId) || null;
    const thoughtTitle = thought?.message ? thought.message.substring(0, 70) : title;
    const thoughtDescription = (thought?.message || description).replace(/\\n/g, ' ')
        .replace(/\\r/g, ' ').substring(0, 300);
    const authorName = thought?.fromUserFirstName && thought?.fromUserLastName
        ? `${thought.fromUserFirstName} ${thought.fromUserLastName}` : '';
    const authorId = thought?.fromUserId || '';
    const thoughtCategory = thought?.category || '';

    const thoughtSchema: any = {
        '@context': 'https://schema.org',
        '@type': 'SocialMediaPosting',
        '@id': `https://www.therr.com${localeVars.canonicalPath}`,
        headline: thoughtTitle,
        datePublished: thought?.createdAt || '',
        author: {
            '@type': 'Person',
            name: authorName,
            url: authorId ? `https://therr.com/users/${authorId}` : '',
        },
    };

    if (thought?.message) {
        thoughtSchema.articleBody = thoughtDescription;
    }

    const breadcrumbItems: any[] = [
        {
            '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.therr.com/',
        },
        {
            '@type': 'ListItem', position: 2, name: 'Posts', item: 'https://www.therr.com/posts/thoughts',
        },
        { '@type': 'ListItem', position: 3, name: thoughtTitle },
    ];

    const breadcrumbSchema = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: breadcrumbItems,
    };

    return res.render(config.view, {
        title: thoughtTitle,
        description: thoughtDescription,
        datePublished: thought?.createdAt,
        authorName,
        authorId,
        thoughtCategory,
        thoughtSchema: serializeJsonLd(thoughtSchema),
        breadcrumbSchema: serializeJsonLd(breadcrumbSchema),
        markup,
        routePath: config.route,
        state,
        ...localeVars,
    });
};

const renderMomentView = (req, res, config, {
    markup,
    state,
}, initialState, localeVars) => {
    const routePath = config.route;
    const routeView = config.view;
    const title = config.head.title;
    const description = config.head.description
        // eslint-disable-next-line max-len
        || 'Therr App is local-first community app and social network that allows connections through the digital space around us. We help you grow authentic connections daily.';

    const momentId = req.params?.momentId;
    const content = initialState?.content || {};
    const moment = initialState?.map?.moments[momentId];
    const momentTitle = moment ? moment?.notificationMsg : title;
    const momentDescription = (moment?.message || description).replace(/\\n/g, ' ')
        .replace(/\\r/g, ' ').substring(0, 300);
    const authorName = moment?.fromUserFirstName && moment?.fromUserLastName ? `${moment?.fromUserFirstName} ${moment?.fromUserLastName}` : '';
    const authorId = moment?.fromUserId || '';

    // autocrop=true is required so ImageKit returns exact 1200x630 and the og:image:width/height meta tags stay accurate.
    let metaImgUrl;
    let metaImgWidth = 0;
    let metaImgHeight = 0;
    const schemaImages: string[] = [];
    if (moment?.medias?.length) {
        moment.medias.forEach((media) => {
            if (media?.path && media?.type === Content.mediaTypes.USER_IMAGE_PUBLIC) {
                const uri = getUserContentUri(media, 1200, 1200);
                if (uri && (uri.includes('.jpg') || uri.includes('.jpeg') || uri.includes('.png'))) {
                    schemaImages.push(uri);
                }
            }
        });
    }

    const mediaPath = (moment?.medias?.[0]?.path);
    const mediaType = (moment?.medias?.[0]?.type);
    const momentMediaUri = mediaPath && mediaType === Content.mediaTypes.USER_IMAGE_PUBLIC
        ? getUserContentUri(moment.medias?.[0], 630, 1200, true)
        : content?.media?.[mediaPath];

    if (momentMediaUri) {
        if (momentMediaUri.includes('.jpg') || momentMediaUri.includes('.jpeg') || momentMediaUri.includes('.png')) {
            metaImgUrl = momentMediaUri;
            metaImgWidth = 1200;
            metaImgHeight = 630;
        }
    }

    const metaImgAlt = authorName ? `${authorName} on Therr: ${momentTitle}` : momentTitle;
    const momentCategory = moment?.category || '';

    const momentSchema: any = {
        '@context': 'https://schema.org',
        '@type': 'SocialMediaPosting',
        '@id': `https://www.therr.com${localeVars.canonicalPath}`,
        headline: momentTitle,
        datePublished: moment?.createdAt || '',
        dateModified: moment?.updatedAt || moment?.createdAt || '',
        image: schemaImages.length > 0 ? schemaImages : (metaImgUrl || ''),
        author: {
            '@type': 'Person',
            name: authorName,
            url: authorId ? `https://therr.com/users/${authorId}` : '',
        },
    };

    if (moment?.message) {
        momentSchema.articleBody = momentDescription;
    }

    // Breadcrumb schema
    const breadcrumbItems: any[] = [
        {
            '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.therr.com/',
        },
        {
            '@type': 'ListItem', position: 2, name: 'Moments', item: 'https://www.therr.com/explore',
        },
        { '@type': 'ListItem', position: 3, name: momentTitle },
    ];

    const breadcrumbSchema = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: breadcrumbItems,
    };

    return res.render(routeView, {
        title: momentTitle,
        description: momentDescription,
        datePublished: moment?.createdAt,
        dateModified: moment?.updatedAt || moment?.createdAt,
        authorName,
        authorId,
        momentCategory,
        metaImgUrl,
        metaImgAlt,
        metaImgWidth,
        metaImgHeight,
        momentSchema: serializeJsonLd(momentSchema),
        breadcrumbSchema: serializeJsonLd(breadcrumbSchema),
        markup,
        routePath,
        state,
        ...localeVars,
    });
};

const renderSpaceView = (req, res, config, {
    markup,
    state,
}, initialState, localeVars) => {
    const routePath = config.route;
    const routeView = config.view;
    const title = config.head.title;
    const description = config.head.description
        // eslint-disable-next-line max-len
        || 'Therr App is local-first community app and social network that allows connections through the digital space around us. We help you grow authentic connections daily.';

    const spaceId = req.params?.spaceId;
    const content = initialState?.content || {};
    const space = initialState?.map?.spaces[spaceId];

    // Return 404 status for missing/deleted spaces so search engines de-index them
    if (!space) {
        return res.status(404).render(routeView, {
            title,
            description,
            markup,
            routePath,
            state,
            ...localeVars,
        });
    }

    // 301 redirect to keyword-rich slug URL if slug is missing or incorrect
    if (space.notificationMsg) {
        const expectedSlug = buildSpaceSlug(space.notificationMsg, space.addressLocality, space.addressRegion);
        const currentSlug = req.params?.spaceSlug || '';
        if (expectedSlug && currentSlug !== expectedSlug) {
            const lp = localeVars.localePrefix;
            return res.redirect(301, `${lp}/spaces/${spaceId}/${expectedSlug}`);
        }
    }

    const spaceNameBase = space.notificationMsg || title;
    const locationParts = [space?.addressLocality, space?.addressRegion].filter(Boolean);
    const spaceTitle = locationParts.length > 0 ? `${spaceNameBase} in ${locationParts.join(', ')}` : spaceNameBase;
    const spaceDescription = buildSpaceMetaDescription(space, spaceNameBase, req.localeFromUrl || 'en-us');
    const spacePhoneNumber = space?.phoneNumber || '';
    const spaceCountry = space?.region || '';
    const spaceAddressLocality = space?.addressLocality || '';
    const spaceAddressRegion = space?.addressRegion || '';
    const spaceAddressStreet = space?.addressStreetAddress || '';
    const spacePostalCode = space?.postalCode || '';
    const spaceWebsiteUrl = space?.websiteUrl || '';
    const spacePriceRange = space?.priceRange || 0;
    const spaceFoodGenre = space?.foodStyle || '';

    let metaImgUrl;

    // Collect all public image URLs for schema
    const schemaImages: string[] = [];
    if (space.medias?.length) {
        space.medias.forEach((media) => {
            if (media?.path && media?.type === Content.mediaTypes.USER_IMAGE_PUBLIC) {
                const uri = getUserContentUri(media, 600, 600);
                if (isShareableImageUri(uri)) {
                    schemaImages.push(uri);
                }
            }
        });
    }

    if (schemaImages.length) {
        // The first usable public photo, even when the first media is not one (#3530)
        [metaImgUrl] = schemaImages;
    } else {
        // Otherwise the first media's signed url, when it is an image crawlers can read
        const mediaPath = (space.medias?.[0]?.path);
        const signedMediaUri = mediaPath ? content?.media?.[mediaPath] : undefined;
        if (isShareableImageUri(signedMediaUri)) {
            metaImgUrl = signedMediaUri;
        }
    }

    // Map category to schema.org type
    const categorySchemaMap: { [key: string]: string } = {
        'categories.restaurant/food': 'Restaurant',
        'categories.food': 'Restaurant',
        'categories.menu': 'Restaurant',
        'categories.bar/drinks': 'BarOrNightClub',
        'categories.drinks': 'BarOrNightClub',
        'categories.nightLife': 'BarOrNightClub',
        'categories.hotels/lodging': 'LodgingBusiness',
        'categories.fitness/sports': 'SportsActivityLocation',
        'categories.fitness': 'SportsActivityLocation',
        'categories.sports': 'SportsActivityLocation',
        'categories.storefront/shop': 'Store',
        'categories.storefront': 'Store',
        'categories.museum/academia': 'Museum',
        'categories.event/space': 'EventVenue',
    };
    const schemaType = categorySchemaMap[space?.category] || 'LocalBusiness';

    const spaceLatitude = space?.latitude || '';
    const spaceLongitude = space?.longitude || '';
    const spaceAddressReadable = space?.addressReadable || '';

    const spaceSchema: any = {
        '@context': 'https://schema.org',
        '@type': schemaType,
        name: spaceNameBase,
        image: schemaImages.length > 0 ? schemaImages : metaImgUrl,
        // Only when known: a default would state a price range the place may not have
        priceRange: spacePriceRange ? '$'.repeat(spacePriceRange) : undefined,
        telephone: spacePhoneNumber,
        address: {
            '@type': 'PostalAddress',
            streetAddress: spaceAddressStreet,
            addressLocality: spaceAddressLocality,
            addressCountry: spaceCountry,
            addressRegion: spaceAddressRegion,
            postalCode: spacePostalCode,
        },
        url: spaceWebsiteUrl,
        servesCuisine: spaceFoodGenre,
    };

    if (space?.menuUrl) {
        spaceSchema.hasMenu = space.menuUrl;
    }

    if (space?.reservationUrl) {
        spaceSchema.acceptsReservations = space.reservationUrl;
    }

    if (spaceLatitude && spaceLongitude) {
        spaceSchema.geo = {
            '@type': 'GeoCoordinates',
            latitude: spaceLatitude,
            longitude: spaceLongitude,
        };
    }

    if (space?.rating?.avgRating) {
        spaceSchema.aggregateRating = {
            '@type': 'AggregateRating',
            ratingValue: space.rating.avgRating,
            reviewCount: space.rating.totalRatings,
            bestRating: 5,
        };
    }

    const spaceHours = getPublishableHours(space);
    spaceSchema.openingHours = spaceHours;

    if (space?.reviews) {
        spaceSchema.review = space?.reviews.slice(0, 10).map((review) => ({
            '@type': 'Review',
            author: {
                '@type': 'Person',
                name: review.author,
            },
            datePublished: review.createdAt,
            reviewRating: {
                '@type': 'Rating',
                ratingValue: review.rating,
                bestRating: 5,
            },
            reviewBody: review.text,
        }));
    }

    // Breadcrumb schema
    const breadcrumbLocality = spaceAddressLocality || spaceAddressRegion || '';
    const breadcrumbItems: any[] = [
        {
            '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.therr.com/',
        },
        {
            '@type': 'ListItem', position: 2, name: 'Locations', item: 'https://www.therr.com/locations',
        },
    ];
    if (breadcrumbLocality) {
        breadcrumbItems.push({
            '@type': 'ListItem',
            position: 3,
            name: breadcrumbLocality,
            item: `https://www.therr.com/locations?locality=${encodeURIComponent(breadcrumbLocality)}`,
        });
        breadcrumbItems.push({ '@type': 'ListItem', position: 4, name: spaceNameBase });
    } else {
        breadcrumbItems.push({ '@type': 'ListItem', position: 3, name: spaceNameBase });
    }

    const breadcrumbSchema = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: breadcrumbItems,
    };

    // FAQPage schema — auto-generated from structured data
    const faqEntries: { question: string; answer: string }[] = [];
    const spaceNameForFaq = space?.notificationMsg || spaceTitle;

    if (spaceAddressReadable || spaceAddressStreet) {
        faqEntries.push({
            question: `Where is ${spaceNameForFaq} located?`,
            answer: spaceAddressReadable || [spaceAddressStreet, spaceAddressLocality, spaceAddressRegion, spacePostalCode].filter(Boolean).join(', '),
        });
    }

    if (spaceHours.length) {
        faqEntries.push({
            question: `What are the hours of ${spaceNameForFaq}?`,
            answer: `The hours are: ${spaceHours.join('; ')}.`,
        });
    }

    if (spaceFoodGenre) {
        faqEntries.push({
            question: `What type of food does ${spaceNameForFaq} serve?`,
            answer: `${spaceNameForFaq} serves ${spaceFoodGenre} cuisine.`,
        });
    }

    if (spacePriceRange) {
        const priceLabel = ['', 'budget-friendly', 'moderate', 'upscale', 'fine dining'][spacePriceRange] || 'moderate';
        faqEntries.push({
            question: `What is the price range at ${spaceNameForFaq}?`,
            answer: `${spaceNameForFaq} is ${priceLabel} (${'$'.repeat(spacePriceRange)}).`,
        });
    }

    if (spacePhoneNumber) {
        faqEntries.push({
            question: `What is the phone number for ${spaceNameForFaq}?`,
            answer: `You can reach ${spaceNameForFaq} at ${spacePhoneNumber}.`,
        });
    }

    let faqSchemaStr = '';
    if (faqEntries.length > 0) {
        const faqSchema = {
            '@context': 'https://schema.org',
            '@type': 'FAQPage',
            mainEntity: faqEntries.map((entry) => ({
                '@type': 'Question',
                name: entry.question,
                acceptedAnswer: {
                    '@type': 'Answer',
                    text: entry.answer,
                },
            })),
        };
        faqSchemaStr = serializeJsonLd(faqSchema);
    }

    return res.render(routeView, {
        title: spaceTitle,
        description: spaceDescription,
        metaImgUrl,
        spaceCountry,
        spacePhoneNumber,
        spaceAddressLocality,
        spaceAddressStreet,
        spaceAddressRegion,
        spacePostalCode,
        spaceWebsiteUrl,
        spacePriceRange,
        spaceLatitude,
        spaceLongitude,
        spaceAddressReadable,
        // Fields we do not know are left out rather than sent empty
        spaceSchema: serializeJsonLd(pruneEmptyJsonLdFields(spaceSchema)),
        breadcrumbSchema: serializeJsonLd(breadcrumbSchema),
        faqSchema: faqSchemaStr,
        markup,
        routePath,
        state,
        ...localeVars,
        // /es and /fr serve the same English text as the en page, so they consolidate on it.
        canonicalPath: resolveSpaceCanonicalPath(req.localeFromUrl, localeVars),
    });
};

const renderEventView = (req, res, config, {
    markup,
    state,
}, initialState, localeVars) => {
    const routePath = config.route;
    const routeView = config.view;
    const title = config.head.title;
    const description = config.head.description
        // eslint-disable-next-line max-len
        || 'Therr App is local-first community app and social network that allows connections through the digital space around us. We help you grow authentic connections daily.';

    const eventId = req.params?.eventId;
    const content = initialState?.content || {};
    const event = initialState?.map?.events[eventId];
    const eventTitle = event ? event?.notificationMsg : title;
    const eventDescription = (event?.message || description).replace(/\\n/g, ' ')
        .replace(/\\r/g, ' ').substring(0, 300);
    const organizerName = event?.fromUserFirstName && event?.fromUserLastName
        ? `${event?.fromUserFirstName} ${event?.fromUserLastName}` : '';

    let metaImgUrl;

    // Use the cacheable api-gateway media endpoint when image is public otherwise fallback to signed url
    const mediaPath = (event?.medias?.[0]?.path);
    const mediaType = (event?.medias?.[0]?.type);
    const eventMediaUri = mediaPath && mediaType === Content.mediaTypes.USER_IMAGE_PUBLIC
        ? getUserContentUri(event?.medias?.[0], 600, 600)
        : content?.media?.[mediaPath];

    if (eventMediaUri) {
        if (eventMediaUri.includes('.jpg') || eventMediaUri.includes('.jpeg') || eventMediaUri.includes('.png')) {
            metaImgUrl = eventMediaUri;
        }
    }

    const eventStartTime = event?.scheduleStartAt || '';
    const eventEndTime = event?.scheduleStopAt || '';
    const eventLatitude = event?.latitude || event?.space?.latitude || '';
    const eventLongitude = event?.longitude || event?.space?.longitude || '';
    const eventAddressReadable = event?.space?.addressReadable || '';

    // schema.org/Event JSON-LD
    const eventSchema: any = {
        '@context': 'https://schema.org',
        '@type': 'Event',
        name: eventTitle,
        url: `https://www.therr.com${localeVars.canonicalPath}`,
        eventStatus: 'https://schema.org/EventScheduled',
        eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    };

    if (eventDescription) {
        eventSchema.description = eventDescription;
    }
    if (eventStartTime) {
        eventSchema.startDate = eventStartTime;
    }
    if (eventEndTime) {
        eventSchema.endDate = eventEndTime;
    }
    if (event?.updatedAt || event?.createdAt) {
        eventSchema.dateModified = event?.updatedAt || event?.createdAt;
    }
    if (metaImgUrl) {
        eventSchema.image = metaImgUrl;
    }

    // Location from associated space or event lat/lng
    const space = event?.space;
    if (space) {
        eventSchema.location = {
            '@type': 'Place',
            name: space.notificationMsg || '',
            address: {
                '@type': 'PostalAddress',
                streetAddress: space.addressStreetAddress || '',
                addressLocality: space.addressLocality || '',
                addressRegion: space.addressRegion || '',
                postalCode: space.postalCode || '',
                addressCountry: space.region || '',
            },
        };
        if (space.latitude && space.longitude) {
            eventSchema.location.geo = {
                '@type': 'GeoCoordinates',
                latitude: space.latitude,
                longitude: space.longitude,
            };
        }
    } else if (eventLatitude && eventLongitude) {
        eventSchema.location = {
            '@type': 'Place',
            geo: {
                '@type': 'GeoCoordinates',
                latitude: eventLatitude,
                longitude: eventLongitude,
            },
        };
    }

    // Organizer: prefer group, fallback to person
    const groupData = event?.groupId && initialState?.forums?.forumDetails?.[event.groupId];
    if (groupData?.title) {
        eventSchema.organizer = {
            '@type': 'Organization',
            name: groupData.title,
            url: `https://www.therr.com/groups/${event.groupId}`,
        };
    } else if (organizerName) {
        eventSchema.organizer = {
            '@type': 'Person',
            name: organizerName,
            url: event?.fromUserId ? `https://www.therr.com/users/${event.fromUserId}` : '',
        };
    }

    // Breadcrumb schema
    const breadcrumbItems: any[] = [
        {
            '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.therr.com/',
        },
    ];

    if (groupData?.title) {
        breadcrumbItems.push({
            '@type': 'ListItem', position: 2, name: groupData.title, item: `https://www.therr.com/groups/${event.groupId}`,
        });
        breadcrumbItems.push({ '@type': 'ListItem', position: 3, name: eventTitle });
    } else {
        breadcrumbItems.push({
            '@type': 'ListItem', position: 2, name: 'Locations', item: 'https://www.therr.com/locations',
        });
        breadcrumbItems.push({ '@type': 'ListItem', position: 3, name: eventTitle });
    }

    const breadcrumbSchema = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: breadcrumbItems,
    };

    return res.render(routeView, {
        title: eventTitle,
        description: eventDescription,
        organizerName,
        metaImgUrl,
        eventStartTime,
        eventEndTime,
        eventLatitude,
        eventLongitude,
        eventAddressReadable,
        eventSchema: serializeJsonLd(eventSchema),
        breadcrumbSchema: serializeJsonLd(breadcrumbSchema),
        markup,
        routePath,
        state,
        ...localeVars,
    });
};

const renderUserView = (req, res, config, {
    markup,
    state,
}, initialState, localeVars) => {
    const routePath = config.route;
    const routeView = config.view;
    const title = config.head.title;
    const description = config.head.description
        // eslint-disable-next-line max-len
        || 'Therr App is local-first community app and social network that allows connections through the digital space around us. We help you grow authentic connections daily.';

    const user = initialState?.user?.userInView;
    const userName = user ? `${user.firstName} ${user.lastName}` : '';

    let metaImgUrl;
    let metaImgWidth = 0;
    let metaImgHeight = 0;
    if (user?.media?.profilePicture) {
        const url = getUserImageUri({
            details: user,
        }, 1200);
        if (url.includes('.jpg') || url.includes('.jpeg') || url.includes('.png')) {
            metaImgUrl = url;
            metaImgWidth = 1200;
            metaImgHeight = 1200;
        }
    }

    const userHandle = user?.userName || '';
    const userBio = user?.settingsBio || '';
    let metaImgAlt = '';
    if (userName) {
        metaImgAlt = `${userName} on Therr`;
    } else if (userHandle) {
        metaImgAlt = `@${userHandle} on Therr`;
    }

    // Collect social links for schema sameAs
    const sameAs: string[] = [];
    if (user?.socialSyncs?.tiktok?.link) sameAs.push(user.socialSyncs.tiktok.link);
    if (user?.socialSyncs?.twitter?.link) sameAs.push(user.socialSyncs.twitter.link);
    if (user?.socialSyncs?.youtube?.link) sameAs.push(user.socialSyncs.youtube.link);
    if (user?.socialSyncs?.instagram?.link) sameAs.push(user.socialSyncs.instagram.link);
    const twitterUsername = user?.socialSyncs?.twitter?.platformUsername || '';
    const twitterCreator = twitterUsername ? `@${twitterUsername.replace(/^@/, '')}` : '';

    const userSchema: any = {
        '@context': 'https://schema.org',
        '@type': 'Person',
        name: userName,
        url: `https://www.therr.com${localeVars.canonicalPath}`,
    };

    if (metaImgUrl) {
        userSchema.image = metaImgUrl;
    }
    if (userBio) {
        userSchema.description = userBio;
    }
    if (sameAs.length > 0) {
        userSchema.sameAs = sameAs;
    }

    // Breadcrumb schema
    const breadcrumbItems: any[] = [
        {
            '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.therr.com/',
        },
        {
            '@type': 'ListItem', position: 2, name: 'Users', item: 'https://www.therr.com/explore',
        },
        { '@type': 'ListItem', position: 3, name: userName || title },
    ];

    const breadcrumbSchema = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: breadcrumbItems,
    };

    return res.render(routeView, {
        title: userName || title,
        description: userBio || description,
        userHandle,
        metaImgUrl,
        metaImgAlt,
        metaImgWidth,
        metaImgHeight,
        twitterCreator,
        userSchema: serializeJsonLd(userSchema),
        breadcrumbSchema: serializeJsonLd(breadcrumbSchema),
        markup,
        routePath,
        state,
        ...localeVars,
    });
};

// Display name of a /locations/<slug> category. English only, like the rest of the head tags and JSON-LD
// built here; the page body translates the same keys.
const getCategoryName = (slug: string): string => translator('en-us', `pages.spaces.categoryNames.${slug}`);

const renderLocationsView = (req, res, config, {
    markup,
    state,
}, initialState, localeVars) => {
    const routePath = config.route;
    const routeView = config.view;
    const defaultDescription = 'Browse local businesses, restaurants, bars, shops, and events near you. Read reviews, see hours, and get directions.';

    const searchQuery = req.query?.q || '';
    const hasCoords = req.query?.lat && req.query?.lng;

    // Category slug support for dedicated landing pages (e.g. /locations/restaurants)
    const categorySlug = req.params?.categorySlug || '';
    const categoryKey = categorySlug ? Categories.SlugToCategoryMap[categorySlug] : '';
    const categoryLabel = categoryKey ? getCategoryName(categorySlug) : '';

    // City slug support for geo-targeted landing pages (e.g. /locations/city/denver-co)
    const citySlug = req.params?.citySlug || '';
    const cityEntry = citySlug ? Cities.CitySlugMap[citySlug] : null;
    const cityDisplayName = cityEntry ? `${cityEntry.name}, ${cityEntry.stateAbbr}` : '';

    // Geo-targeted meta tags. When a city is selected, emit the full set;
    // when only ?lat=&lng= are present, emit coords-only so crawlers still
    // get a geo anchor even without a known placename.
    let geoPosition = '';
    let geoPlacename = '';
    let geoRegion = '';
    let icbm = '';
    if (cityEntry) {
        geoPosition = `${cityEntry.lat};${cityEntry.lng}`;
        geoPlacename = `${cityEntry.name}, ${cityEntry.state}`;
        geoRegion = `US-${cityEntry.stateAbbr}`;
        icbm = `${cityEntry.lat}, ${cityEntry.lng}`;
    } else if (hasCoords) {
        const lat = parseFloat(req.query.lat);
        const lng = parseFloat(req.query.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
            geoPosition = `${lat};${lng}`;
            icbm = `${lat}, ${lng}`;
        }
    }

    // Dynamic title/description based on city, category, or search query.
    // locations.hbs already prefixes every title with "Therr | ".
    let title: string;
    let description: string;
    if (cityDisplayName && categoryLabel) {
        title = `Best ${categoryLabel} in ${cityDisplayName}`;
        // eslint-disable-next-line max-len
        description = `Find the best ${categoryLabel.toLowerCase()} in ${cityDisplayName}. Browse listings, read reviews, see hours, and get directions on Therr.`;
    } else if (cityDisplayName) {
        title = `Local Businesses in ${cityDisplayName}`;
        // eslint-disable-next-line max-len
        description = `Find local businesses, restaurants, bars, shops, and more in ${cityDisplayName}. Browse listings, read reviews, see hours, and get directions on Therr.`;
    } else if (categoryLabel) {
        title = `Best ${categoryLabel} Near You`;
        description = `Find the best ${categoryLabel.toLowerCase()} near you. Browse listings, read reviews, see hours, and get directions on Therr.`;
    } else if (searchQuery) {
        title = `Spaces near ${searchQuery} - ${config.head.title}`;
        description = `Discover local businesses, restaurants, and events near ${searchQuery}. Browse listings, read reviews, and get directions on Therr.`;
    } else {
        title = config.head.title;
        description = config.head.description || defaultDescription;
    }

    // listSpaces stores its results in map.spaces, keyed by id (therr-react map reducer, LIST_SPACES).
    // Ids are UUIDs, so Object.values keeps the order the API returned them in.
    const spaces: any[] = Object.values(initialState?.map?.spaces || {});

    // :categorySlug doubles as a page number (/locations/18, /locations/city/<city>/2), so the base path
    // and the page come from one helper the client's Next/Previous buttons share (#3538).
    const { basePath: locationsBase, pageNumber } = resolveLocationsPagination(req.params);

    // Build query string for pagination links (preserve search params)
    const paginationQueryParts: string[] = [];
    if (searchQuery) paginationQueryParts.push(`q=${encodeURIComponent(searchQuery)}`);
    if (hasCoords) {
        paginationQueryParts.push(`lat=${req.query.lat}`);
        paginationQueryParts.push(`lng=${req.query.lng}`);
        if (req.query.r) paginationQueryParts.push(`r=${req.query.r}`);
    }
    const paginationQs = paginationQueryParts.length > 0 ? `?${paginationQueryParts.join('&')}` : '';

    // ItemList schema from prefetched spaces (include keyword-rich slugs in URLs)
    const lp = localeVars.localePrefix;
    const itemListElements = spaces.slice(0, 50).map((space: any, index: number) => {
        const slug = buildSpaceSlug(space.notificationMsg, space.addressLocality, space.addressRegion);
        return {
            '@type': 'ListItem',
            position: index + 1,
            url: `https://www.therr.com${lp}/spaces/${space.id}${slug ? `/${slug}` : ''}`,
            name: space.notificationMsg || space.id,
        };
    });

    let itemListName = 'Business Locations on Therr';
    if (cityDisplayName && categoryLabel) {
        itemListName = `${categoryLabel} in ${cityDisplayName} on Therr`;
    } else if (cityDisplayName) {
        itemListName = `Local Businesses in ${cityDisplayName} on Therr`;
    } else if (categoryLabel) {
        itemListName = `${categoryLabel} on Therr`;
    } else if (searchQuery) {
        itemListName = `Spaces near ${searchQuery}`;
    }
    const itemListSchema: any = {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: itemListName,
        numberOfItems: itemListElements.length,
        itemListElement: itemListElements,
    };

    // SearchAction schema
    const searchActionSchema = {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        url: 'https://www.therr.com',
        potentialAction: {
            '@type': 'SearchAction',
            target: 'https://www.therr.com/locations?q={search_term_string}',
            'query-input': 'required name=search_term_string',
        },
    };

    // Geographic structured data for local directory SEO
    const geoSpaces = spaces.filter((s: any) => s.latitude && s.longitude).slice(0, 20);
    const localBusinessSchemas = geoSpaces.map((space: any) => {
        const slug = buildSpaceSlug(space.notificationMsg, space.addressLocality, space.addressRegion);
        return {
            '@type': 'LocalBusiness',
            name: space.notificationMsg || space.id,
            url: `https://www.therr.com${lp}/spaces/${space.id}${slug ? `/${slug}` : ''}`,
            ...(space.addressReadable && { address: space.addressReadable }),
            geo: {
                '@type': 'GeoCoordinates',
                latitude: space.latitude,
                longitude: space.longitude,
            },
        };
    });

    let collectionName = 'Local Business Directory';
    if (cityDisplayName && categoryLabel) {
        collectionName = `${categoryLabel} in ${cityDisplayName} Directory`;
    } else if (cityDisplayName) {
        collectionName = `${cityDisplayName} Business Directory`;
    } else if (categoryLabel) {
        collectionName = `${categoryLabel} Directory`;
    } else if (searchQuery) {
        collectionName = `Local Businesses near ${searchQuery}`;
    }
    // Auto-generated FAQPage schema for city and category landings.
    // These answer the common queries that AI engines (ChatGPT / Perplexity / Google AI Overviews)
    // surface against local directory pages, built entirely from the structured data we already have.
    const landingFaqEntries: { question: string; answer: string }[] = [];
    const resultCount = spaces.length;
    /* eslint-disable max-len */
    if (cityDisplayName && categoryLabel) {
        landingFaqEntries.push({
            question: `What are the best ${categoryLabel.toLowerCase()} in ${cityDisplayName}?`,
            answer: `Therr's local directory currently lists ${resultCount >= 50 ? '50+' : resultCount || 'several'} ${categoryLabel.toLowerCase()} in ${cityDisplayName}. Listings are ranked by proximity and community engagement, with hours, photos, and reviews from verified visits.`,
        });
        landingFaqEntries.push({
            question: `How many ${categoryLabel.toLowerCase()} are on Therr in ${cityDisplayName}?`,
            answer: `This page is showing up to 50 ${categoryLabel.toLowerCase()} in ${cityDisplayName}; additional listings are available on later pages and on the global ${categoryLabel.toLowerCase()} category page.`,
        });
        landingFaqEntries.push({
            question: `Are the reviews on Therr for ${categoryLabel.toLowerCase()} in ${cityDisplayName} verified?`,
            answer: 'Therr reviews are written by community members, and verified visits (via in-app check-in) earn TherrCoin rewards. The incentive to check in reduces the volume of fake or paid reviews versus traditional aggregators.',
        });
    } else if (cityDisplayName) {
        landingFaqEntries.push({
            question: `What local businesses are on Therr in ${cityDisplayName}?`,
            answer: `Therr's ${cityDisplayName} directory includes restaurants, bars, shops, hotels, gyms, parks, event venues, and more. Listings include hours, photos, reviews, and categories so you can narrow by what you're looking for.`,
        });
        landingFaqEntries.push({
            question: `How can I find the best places to visit in ${cityDisplayName}?`,
            answer: `Use Therr's category filters (restaurants, bars, shops, and more) or the map view to explore ${cityDisplayName} neighborhoods. Community ratings and check-ins surface the spots locals actually visit.`,
        });
        landingFaqEntries.push({
            question: `Does Therr support Spanish and French for ${cityDisplayName} listings?`,
            answer: `Yes — ${cityDisplayName} listings are also available at /es/locations/city/${citySlug} (Spanish) and /fr/locations/city/${citySlug} (French Canadian).`,
        });
    } else if (categoryLabel) {
        landingFaqEntries.push({
            question: `How do I find ${categoryLabel.toLowerCase()} near me on Therr?`,
            answer: `Use the "Near Me" button on the ${categoryLabel} page to filter by your current location, or search by city. Every listing shows distance, hours, and recent reviews.`,
        });
        landingFaqEntries.push({
            question: `Can I browse ${categoryLabel.toLowerCase()} by city on Therr?`,
            answer: `Yes. Visit /locations/cities to pick a specific city and narrow results to ${categoryLabel.toLowerCase()} in that area.`,
        });
    }

    const landingFaqSchema = landingFaqEntries.length > 0 ? {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: landingFaqEntries.map((entry) => ({
            '@type': 'Question',
            name: entry.question,
            acceptedAnswer: { '@type': 'Answer', text: entry.answer },
        })),
    } : null;

    // Short, unique SSR-rendered intro paragraph for city/category landings.
    // This differentiates pages that otherwise share the same <ListSpaces> body.
    let introParagraph = '';
    if (cityDisplayName && categoryLabel) {
        introParagraph = `Looking for ${categoryLabel.toLowerCase()} in ${cityDisplayName}? Therr's local directory surfaces ${categoryLabel.toLowerCase()} in ${cityDisplayName} that real community members have visited, rated, and photographed. Each listing below includes hours, a map, and reviews.`;
    } else if (cityDisplayName) {
        introParagraph = `Explore local businesses in ${cityDisplayName}. Therr's ${cityDisplayName} directory pulls from verified community check-ins so you see what locals actually visit — restaurants, bars, shops, hotels, gyms, parks, and more, with hours, photos, and reviews.`;
    } else if (categoryLabel) {
        introParagraph = `Discover ${categoryLabel.toLowerCase()} near you on Therr. Each listing below is sourced from community members who have visited and reviewed the venue, with hours, photos, and map directions.`;
    }
    /* eslint-enable max-len */

    let spatialCoverage: Record<string, any> | undefined;
    if (cityEntry) {
        spatialCoverage = {
            '@type': 'City',
            name: cityEntry.name,
            containedInPlace: { '@type': 'State', name: cityEntry.state },
            geo: { '@type': 'GeoCoordinates', latitude: cityEntry.lat, longitude: cityEntry.lng },
        };
    } else if (hasCoords) {
        spatialCoverage = {
            '@type': 'Place',
            geo: {
                '@type': 'GeoCoordinates',
                latitude: parseFloat(req.query.lat),
                longitude: parseFloat(req.query.lng),
            },
        };
    }
    const localDirectorySchema = localBusinessSchemas.length > 0
        ? {
            '@context': 'https://schema.org',
            '@type': 'CollectionPage',
            name: collectionName,
            description,
            ...(spatialCoverage && { spatialCoverage }),
            mainEntity: {
                '@type': 'ItemList',
                itemListElement: localBusinessSchemas.map((biz: any, i: number) => ({
                    '@type': 'ListItem',
                    position: i + 1,
                    item: biz,
                })),
            },
        }
        : null;

    // Breadcrumb schema (city + category aware)
    const breadcrumbItems: any[] = [
        {
            '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.therr.com/',
        },
        {
            '@type': 'ListItem', position: 2, name: 'Locations', item: 'https://www.therr.com/locations',
        },
    ];
    if (cityDisplayName) {
        breadcrumbItems.push({
            '@type': 'ListItem', position: 3, name: cityDisplayName, item: `https://www.therr.com/locations/city/${citySlug}`,
        });
    }
    if (categoryLabel) {
        const categoryItem = citySlug
            ? `https://www.therr.com/locations/city/${citySlug}/${categorySlug}`
            : `https://www.therr.com/locations/${categorySlug}`;
        breadcrumbItems.push({
            '@type': 'ListItem', position: breadcrumbItems.length + 1, name: categoryLabel, item: categoryItem,
        });
    } else if (searchQuery && !cityDisplayName) {
        breadcrumbItems.push({
            '@type': 'ListItem', position: 3, name: searchQuery,
        });
    }

    const breadcrumbSchema = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: breadcrumbItems,
    };

    // Pagination links (include locale prefix, category slug, and search params)
    const prevPage = pageNumber > 1
        ? `${lp}${buildLocationsPagePath(locationsBase, pageNumber - 1)}${paginationQs}`
        : '';
    // A short page is the last one, the same rule as the client's Next button.
    const nextPage = spaces.length >= DEFAULT_ITEMS_PER_PAGE
        ? `${lp}${buildLocationsPagePath(locationsBase, pageNumber + 1)}${paginationQs}`
        : '';

    return res.render(routeView, {
        title,
        description,
        itemListSchema: serializeJsonLd(itemListSchema),
        searchActionSchema: serializeJsonLd(searchActionSchema),
        breadcrumbSchema: serializeJsonLd(breadcrumbSchema),
        localDirectorySchema: localDirectorySchema ? serializeJsonLd(localDirectorySchema) : '',
        faqSchema: landingFaqSchema ? serializeJsonLd(landingFaqSchema) : '',
        introParagraph,
        prevPage,
        nextPage,
        // Page 2 onward repeats page 1's title and intro over a different slice of places, and
        // collected impressions as near-identical results (#3531). Keep them out of the index but
        // followable. Not canonicalized to page 1: they list different places, so they are not
        // duplicates of it, and every place is in the space sub-sitemaps regardless.
        robotsNoindex: pageNumber > 1,
        geoPosition,
        geoPlacename,
        geoRegion,
        icbm,
        markup,
        routePath,
        state,
        ...localeVars,
    });
};

/**
 * City Pulse SSR renderer. Reads the prefetched pulse data from Redux and
 * builds meta + JSON-LD that match the page's density. Therr-rich cities get a
 * counts-based description; otherwise we fall back to the Wiki lead paragraph.
 */
const renderCityPulseView = (req, res, config, {
    markup,
    state,
}, initialState, localeVars) => {
    const routePath = config.route;
    const routeView = config.view;

    const citySlug = req.params?.citySlug || '';
    const cityEntry = citySlug ? Cities.CitySlugMap[citySlug] : null;
    const cityDisplayName = cityEntry ? `${cityEntry.name}, ${cityEntry.stateAbbr}` : '';

    const geoPosition = cityEntry ? `${cityEntry.lat};${cityEntry.lng}` : '';
    const geoPlacename = cityEntry ? `${cityEntry.name}, ${cityEntry.state}` : '';
    const geoRegion = cityEntry ? `US-${cityEntry.stateAbbr}` : '';
    const icbm = cityEntry ? `${cityEntry.lat}, ${cityEntry.lng}` : '';

    const pulse = initialState?.map?.cityPulse?.[citySlug] || null;
    const trendingCount = pulse?.therr?.trendingSpaces?.length || 0;
    const eventsCount = pulse?.therr?.upcomingEvents?.length || 0;
    const wikiSummary = pulse?.wiki?.summary || '';
    const hasUnderstand = !!pulse?.wiki?.sections?.understand;

    // Meta title: always "{City}, {StateAbbr}: Local Guide, Events & Places | Therr"
    const title = cityDisplayName
        ? `${cityDisplayName}: Local Guide, Events & Places`
        : (config.head.title || 'City Guide');

    // Meta description: lead with Therr counts when we have depth, else Wiki lead.
    let description: string;
    if (trendingCount >= 6) {
        const eventsFragment = eventsCount ? `, ${eventsCount} events this week` : '';
        // eslint-disable-next-line max-len
        description = `${trendingCount} local spots${eventsFragment} in ${cityDisplayName || 'this city'}. Browse neighborhoods, nearby places, and things to do.`;
    } else if (wikiSummary) {
        const firstSentence = wikiSummary.split(/(?<=[.!?])\s/)[0] || wikiSummary;
        if (firstSentence.length <= 300) {
            description = firstSentence;
        } else {
            // Cut to the last whitespace before 300 so SERPs don't show a
            // mid-word break. Falls back to the hard cut if no space is found.
            const hardCut = firstSentence.slice(0, 300);
            const lastSpace = hardCut.lastIndexOf(' ');
            description = lastSpace > 0 ? `${hardCut.slice(0, lastSpace).trimEnd()}…` : hardCut;
        }
    } else {
        description = config.head.description
            || `Things to do, places to go, and local highlights in ${cityDisplayName || 'this city'}.`;
    }

    const lp = localeVars.localePrefix;

    // schema.org/City — primary entity for the page.
    const citySchema: any = cityEntry ? {
        '@context': 'https://schema.org',
        '@type': 'City',
        name: cityEntry.name,
        containedInPlace: { '@type': 'State', name: cityEntry.state },
        geo: { '@type': 'GeoCoordinates', latitude: cityEntry.lat, longitude: cityEntry.lng },
        url: `https://www.therr.com${lp}/locations/city/${citySlug}`,
    } : {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: title,
    };

    // Breadcrumb (Home → Locations → {City})
    const breadcrumbSchema = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
            {
                '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.therr.com/',
            },
            {
                '@type': 'ListItem', position: 2, name: 'Locations', item: 'https://www.therr.com/locations',
            },
            ...(cityDisplayName ? [{
                '@type': 'ListItem',
                position: 3,
                name: cityDisplayName,
                item: `https://www.therr.com/locations/city/${citySlug}`,
            }] : []),
        ],
    };

    // ItemList of trending spaces (when we have any) — good for rich results.
    let itemListSchema: any = null;
    const trendingSpaces = pulse?.therr?.trendingSpaces || [];
    if (trendingSpaces.length > 0) {
        itemListSchema = {
            '@context': 'https://schema.org',
            '@type': 'ItemList',
            name: `Trending places in ${cityDisplayName || 'this city'}`,
            numberOfItems: trendingSpaces.length,
            itemListElement: trendingSpaces.slice(0, 20).map((space: any, index: number) => {
                const slug = buildSpaceSlug(space.notificationMsg, space.addressLocality, space.addressRegion);
                return {
                    '@type': 'ListItem',
                    position: index + 1,
                    url: `https://www.therr.com${lp}/spaces/${space.id}${slug ? `/${slug}` : ''}`,
                    name: space.notificationMsg || space.id,
                };
            }),
        };
    }

    // TouristDestination when Wikivoyage provided an Understand section —
    // signals to search engines this is editorial guide content.
    const touristDestinationSchema: any = hasUnderstand && cityEntry ? {
        '@context': 'https://schema.org',
        '@type': 'TouristDestination',
        name: cityEntry.name,
        description,
        geo: { '@type': 'GeoCoordinates', latitude: cityEntry.lat, longitude: cityEntry.lng },
    } : null;

    return res.render(routeView, {
        title,
        description,
        cityName: cityEntry?.name || '',
        citySchema: serializeJsonLd(citySchema),
        breadcrumbSchema: serializeJsonLd(breadcrumbSchema),
        itemListSchema: itemListSchema ? serializeJsonLd(itemListSchema) : '',
        touristDestinationSchema: touristDestinationSchema ? serializeJsonLd(touristDestinationSchema) : '',
        geoPosition,
        geoPlacename,
        geoRegion,
        icbm,
        markup,
        routePath,
        state,
        ...localeVars,
    });
};

const renderGuideView = (req, res, config, { markup, state }, initialState, localeVars) => {
    const routePath = config.route;
    const routeView = config.view;
    const slug = req.params?.slug || '';
    const post = slug ? getGuide(slug) : null;

    if (!post || post.status !== 'published') {
        res.status(404);
        return res.render(routeView, {
            title: config.head.title,
            description: config.head.description,
            markup,
            routePath,
            state,
            ...localeVars,
        });
    }

    const urlLocale = req.localeFromUrl || 'en-us';
    const resolved = resolveGuideForLocale(post, urlLocale);

    // If the URL locale has no actual translation, the body falls back to en-us
    // content. Point canonical + Article @id at the en-us URL so Google consolidates
    // ranking signal there instead of indexing the locale URL as a thin duplicate.
    // hreflang siblings still emit all three (see guides.hbs) so the language
    // cluster is discoverable once translations land.
    const hasLocalizedContent = urlLocale === 'en-us' || !!post.locales?.[urlLocale];
    const effectiveCanonicalPath = hasLocalizedContent
        ? localeVars.canonicalPath
        : localeVars.hreflangEn;

    // Build spaceMeta from spaces hydrated by the route's fetchData (see routes/index.tsx),
    // so JSON-LD itemList/touristTrip schemas use real names instead of UUIDs.
    const spaceMeta: Record<string, { name: string; slug?: string }> = {};
    const spacesById: Record<string, any> = initialState?.map?.spaces || {};
    Object.keys(spacesById).forEach((id) => {
        const s = spacesById[id];
        if (!s?.notificationMsg) return;
        spaceMeta[id] = {
            name: s.notificationMsg,
            slug: buildSpaceSlug(s.notificationMsg, s.locality, s.region),
        };
    });

    const schemas = buildGuideSchemas({
        post,
        resolved,
        canonicalPath: effectiveCanonicalPath,
        spaceMeta,
    });

    return res.render(routeView, {
        title: resolved.title,
        description: resolved.description,
        author: post.author || 'Therr',
        cityName: post.city || '',
        categoryName: post.category || '',
        publishedAt: post.publishedAt,
        updatedAt: post.updatedAt || post.publishedAt,
        heroImageUrl: post.heroImage?.url || '',
        articleSchema: schemas.articleSchema,
        breadcrumbSchema: schemas.breadcrumbSchema,
        itemListSchema: schemas.itemListSchema,
        faqSchema: schemas.faqSchema,
        touristTripSchema: schemas.touristTripSchema,
        markup,
        routePath,
        state,
        ...localeVars,
        canonicalPath: effectiveCanonicalPath,
    });
};

// Public shareable list page. Injects per-list title/description, OG tags,
// and a schema.org ItemList. Emits <meta name="robots" content="noindex,follow">
// for thin lists (fewer than 3 items OR no description) so Google doesn't
// index low-quality UGC pages.
const renderPublicListView = (req, res, config, { markup, state }, initialState, localeVars) => {
    const routePath = config.route;
    const routeView = config.view;
    const fallbackTitle = config.head.title;
    const fallbackDescription = config.head.description;

    const list = initialState?.content?.activeUserList;
    const ownerUserId = req.params?.ownerUserId;

    if (!list || !list.isPublic || list.userId !== ownerUserId) {
        res.status(404);
        return res.render(routeView, {
            title: fallbackTitle,
            description: fallbackDescription,
            listName: '',
            robotsNoindex: true,
            markup,
            routePath,
            state,
            ...localeVars,
        });
    }

    const spaces: any[] = list.spaces || [];
    const itemCount = typeof list.itemCount === 'number' ? list.itemCount : spaces.length;

    // Title: "<List name> — a Therr list of places"
    const title = `${list.name} — a Therr list of places`;
    // Description: prefer the owner's description; otherwise synthesize from
    // the first few space names so the snippet is meaningful even for thin lists.
    const truncate = (str: string, max: number) => (str.length > max ? `${str.slice(0, max - 1)}…` : str);
    const listDescription = (list.description || '').toString().trim();
    const fallbackFromSpaces = spaces.slice(0, 6).map((s: any) => s.notificationMsg).filter(Boolean).join(', ');
    const description = truncate(listDescription || fallbackFromSpaces || fallbackDescription, 300);

    // Thin-content gate. Keep these pages out of Google's index until they
    // accumulate real content; `follow` still lets Google follow outbound links
    // to the canonical space pages.
    const robotsNoindex = itemCount < 3 || !listDescription;

    const itemListSchema = {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: list.name,
        numberOfItems: itemCount,
        itemListElement: spaces.slice(0, 50).map((space: any, index: number) => {
            const slug = buildSpaceSlug(space.notificationMsg, space.addressLocality, space.addressRegion);
            return {
                '@type': 'ListItem',
                position: index + 1,
                url: `https://www.therr.com${localeVars.localePrefix || ''}/spaces/${space.id}${slug ? `/${slug}` : ''}`,
                name: space.notificationMsg || space.id,
            };
        }),
    };

    const breadcrumbSchema = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
            {
                '@type': 'ListItem', position: 1, name: 'Therr', item: 'https://www.therr.com/',
            },
            {
                '@type': 'ListItem',
                position: 2,
                name: list.name,
                item: `https://www.therr.com${localeVars.canonicalPath}`,
            },
        ],
    };

    return res.render(routeView, {
        title,
        description,
        listName: list.name,
        robotsNoindex,
        itemListSchema: serializeJsonLd(itemListSchema),
        breadcrumbSchema: serializeJsonLd(breadcrumbSchema),
        markup,
        routePath,
        state,
        ...localeVars,
    });
};

const renderGroupView = (req, res, config, {
    markup,
    state,
}, initialState, localeVars) => {
    const routePath = config.route;
    const routeView = config.view;
    const title = config.head.title;
    const description = config.head.description
        // eslint-disable-next-line max-len
        || 'Therr App is local-first community app and social network that allows connections through the digital space around us. We help you grow authentic connections daily.';

    const groupId = req.params?.groupId;
    const group = initialState?.forums?.forumDetails?.[groupId];
    const groupTitle = group ? group?.title : title;
    const groupDescription = (group?.description || description).replace(/\\n/g, ' ')
        .replace(/\\r/g, ' ').substring(0, 300);

    let metaImgUrl;

    const mediaPath = group?.media?.[0]?.path;
    const mediaType = group?.media?.[0]?.type;
    const groupMediaUri = mediaPath && mediaType === Content.mediaTypes.USER_IMAGE_PUBLIC
        ? getUserContentUri(group?.media?.[0], 600, 600)
        : undefined;

    if (groupMediaUri) {
        if (groupMediaUri.includes('.jpg') || groupMediaUri.includes('.jpeg') || groupMediaUri.includes('.png')) {
            metaImgUrl = groupMediaUri;
        }
    }

    // schema.org/Organization JSON-LD
    const groupSchema: any = {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: groupTitle,
        url: `https://www.therr.com${localeVars.canonicalPath}`,
    };

    if (groupDescription) {
        groupSchema.description = groupDescription;
    }
    if (metaImgUrl) {
        groupSchema.image = metaImgUrl;
    }

    if (group?.events?.length) {
        groupSchema.event = group.events.map((event: any) => {
            const eventEntry: any = {
                '@type': 'Event',
                name: event.notificationMsg || event.title,
                url: `https://www.therr.com/events/${event.id}`,
            };
            if (event.scheduleStartAt) {
                eventEntry.startDate = event.scheduleStartAt;
            }
            return eventEntry;
        });
    }

    // Breadcrumb schema
    const breadcrumbItems: any[] = [
        {
            '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.therr.com/',
        },
        {
            '@type': 'ListItem', position: 2, name: 'Groups', item: 'https://www.therr.com/groups',
        },
        { '@type': 'ListItem', position: 3, name: groupTitle },
    ];

    const breadcrumbSchema = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: breadcrumbItems,
    };

    return res.render(routeView, {
        title: groupTitle,
        description: groupDescription,
        metaImgUrl,
        groupSchema: serializeJsonLd(groupSchema),
        breadcrumbSchema: serializeJsonLd(breadcrumbSchema),
        markup,
        routePath,
        state,
        ...localeVars,
    });
};

const renderHubCitiesView = (req, res, config, { markup, state }, localeVars) => {
    const lp = localeVars.localePrefix;
    const cityItems = [...Cities.CitiesList]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((city, i) => ({
            '@type': 'ListItem',
            position: i + 1,
            name: `${city.name}, ${city.stateAbbr}`,
            url: `https://www.therr.com${lp}/locations/city/${city.slug}`,
        }));

    const itemListSchema = {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: 'Cities with local business directories on Therr',
        numberOfItems: cityItems.length,
        itemListElement: cityItems,
    };

    const breadcrumbSchema = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
            {
                '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.therr.com/',
            },
            {
                '@type': 'ListItem', position: 2, name: 'Locations', item: 'https://www.therr.com/locations',
            },
            { '@type': 'ListItem', position: 3, name: 'Cities' },
        ],
    };

    return res.render('hub', {
        title: config.head.title,
        description: config.head.description,
        itemListSchema: serializeJsonLd(itemListSchema),
        breadcrumbSchema: serializeJsonLd(breadcrumbSchema),
        markup,
        routePath: config.route,
        state,
        ...localeVars,
    });
};

const renderHubCategoriesView = (req, res, config, { markup, state }, localeVars) => {
    const lp = localeVars.localePrefix;
    const categoryEntries = Object.values(Categories.CategorySlugMap)
        .map((slug) => ({ slug, label: getCategoryName(slug) }))
        .sort((a, b) => a.label.localeCompare(b.label));

    const categoryItems = categoryEntries.map((cat, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: cat.label,
        url: `https://www.therr.com${lp}/locations/${cat.slug}`,
    }));

    const itemListSchema = {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: 'Local business categories on Therr',
        numberOfItems: categoryItems.length,
        itemListElement: categoryItems,
    };

    const breadcrumbSchema = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
            {
                '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.therr.com/',
            },
            {
                '@type': 'ListItem', position: 2, name: 'Locations', item: 'https://www.therr.com/locations',
            },
            { '@type': 'ListItem', position: 3, name: 'Categories' },
        ],
    };

    return res.render('hub', {
        title: config.head.title,
        description: config.head.description,
        itemListSchema: serializeJsonLd(itemListSchema),
        breadcrumbSchema: serializeJsonLd(breadcrumbSchema),
        markup,
        routePath: config.route,
        state,
        ...localeVars,
    });
};

const renderHomeView = (req, res, config, { markup, state }, localeVars) => {
    const organizationSchema = {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: 'Therr',
        url: 'https://www.therr.com',
        logo: 'https://therr.com/assets/images/meta-image-logo.png',
        sameAs: [
            'https://twitter.com/therr_app',
            'https://www.instagram.com/therr_app',
            'https://www.linkedin.com/company/therr-app',
            'https://github.com/rili-live/therr-app',
            'https://apps.apple.com/us/app/therr/id1569988763',
            'https://play.google.com/store/apps/details?id=app.therrmobile',
        ],
    };

    const websiteSchema = {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: 'Therr',
        url: 'https://www.therr.com',
        potentialAction: {
            '@type': 'SearchAction',
            target: {
                '@type': 'EntryPoint',
                urlTemplate: 'https://www.therr.com/locations?q={search_term_string}',
            },
            'query-input': 'required name=search_term_string',
        },
    };

    return res.render(config.view, {
        title: config.head.title,
        description: config.head.description,
        organizationSchema: serializeJsonLd(organizationSchema),
        websiteSchema: serializeJsonLd(websiteSchema),
        markup,
        routePath: config.route,
        state,
        ...localeVars,
    });
};

const renderInviteView = (req, res, config, {
    markup,
    state,
}, localeVars) => {
    const routePath = config.route;
    const routeView = config.view;
    const rawUsername = req.params?.username || '';
    const username = rawUsername.replace(/[^a-zA-Z0-9_-]/g, '').substring(0, 50);
    const title = `Join ${username} on Therr App`;
    const description = `Join the local community & rewards app. Sign up with ${username}'s invite and you both earn rewards!`;

    return res.render(routeView, {
        title,
        description,
        markup,
        routePath,
        state,
        ...localeVars,
    });
};

// Locale detection for SSR
const localeMap: Record<string, { htmlLang: string; ogLocale: string }> = {
    'en-us': { htmlLang: 'en-US', ogLocale: 'en_US' },
    es: { htmlLang: 'es-MX', ogLocale: 'es_MX' },
    'fr-ca': { htmlLang: 'fr-CA', ogLocale: 'fr_CA' },
};

const getLocaleVars = (req: any) => {
    // URL prefix is the source of truth for page locale
    const locale = req.localeFromUrl || 'en-us';
    const { htmlLang, ogLocale } = localeMap[locale] || localeMap['en-us'];
    const basePath = req.path; // stripped path (no locale prefix)
    const localePrefix = req.localePrefix || '';

    // Canonical URL uses the current locale's full path
    let canonicalPath = basePath;
    if (localePrefix) {
        canonicalPath = basePath === '/' ? localePrefix : `${localePrefix}${basePath}`;
    }
    // hreflang links: English = unprefixed, Spanish = /es prefixed, French = /fr prefixed
    const hreflangEn = basePath;
    const hreflangEs = basePath === '/' ? '/es' : `/es${basePath}`;
    const hreflangFr = basePath === '/' ? '/fr' : `/fr${basePath}`;

    return {
        htmlLang,
        ogLocale,
        canonicalPath,
        hreflangEn,
        hreflangEs,
        hreflangFr,
        localePrefix,
        googleSiteVerification: process.env.GOOGLE_SITE_VERIFICATION || '',
        bingSiteVerification: process.env.BING_SITE_VERIFICATION || '',
        pinterestVerification: process.env.PINTEREST_VERIFICATION || '',
    };
};

// ── Cloudflare CDN cache headers for SSR pages ──
// Public, crawlable pages get edge-cached (s-maxage) with short browser cache (max-age).
// stale-while-revalidate lets the CDN serve stale content while fetching a fresh copy.
// Auth-dependent / private pages are never cached at the CDN.
const publicRoutePatterns = [
    /^\/$/,
    /^\/login$/,
    /^\/register$/,
    /^\/locations(\/\d+)?$/,
    /^\/locations\/cities$/,
    /^\/locations\/categories$/,
    /^\/locations\/[a-z-]+(\/\d+)?$/,
    /^\/locations\/city\/[a-z-]+(\/\d+)?$/,
    /^\/locations\/city\/[a-z-]+\/[a-z-]+(\/\d+)?$/,
    /^\/spaces\/[^/]+$/,
    /^\/spaces\/[^/]+\/[^/]+$/,
    /^\/events\/[^/]+$/,
    /^\/groups(\/[^/]+)?$/,
    /^\/moments\/[^/]+$/,
    /^\/thoughts\/[^/]+$/,
    /^\/users\/[^/]+$/,
    /^\/invite(\/[^/]+)?$/,
    /^\/lists\/[^/]+\/[a-z0-9-]+$/,
    /^\/child-safety$/,
    /^\/api-access$/,
    /^\/go-mobile$/,
    /^\/app-feedback$/,
    /^\/reset-password$/,
    /^\/verify-account$/,
];

const isPublicRoute = (pathname: string): boolean => publicRoutePatterns.some((re) => re.test(pathname));

app.use((req: any, res, next) => {
    // Skip static assets — expressStaticGzip sets its own headers
    // Skip sitemap/robots/healthcheck endpoints — they set their own headers
    if (req.path.match(/\.(js|css|map|br|gz|ico|png|jpg|jpeg|svg|webp|woff2?|ttf|eot|txt|xml)$/)) {
        return next();
    }

    const strippedPath = req.path; // locale prefix already stripped by earlier middleware

    if (isPublicRoute(strippedPath)) {
        // CDN caches for 5 min, browser caches for 60s, serve stale up to 10 min while revalidating
        res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
    } else {
        // Private/auth pages: never cache at CDN or browser
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('CDN-Cache-Control', 'no-store');
    }

    next();
});

// /locations/chicago-il -> /locations/city/chicago-il, before the routes below serve it as a directory page (#3538)
app.get('/locations/:slug', (req: any, res, next) => {
    const cityPath = resolveCityShortcutPath(req.params.slug);
    if (!cityPath) {
        return next();
    }

    const queryIndex = req.originalUrl.indexOf('?');
    const query = queryIndex === -1 ? '' : req.originalUrl.slice(queryIndex);
    return res.redirect(301, `${req.localePrefix || ''}${cityPath}${query}`);
});

// Universal routing and rendering for SEO
routeConfig.forEach((config) => {
    const routePath = config.route;
    const routeView = config.view;
    const title = config.head.title;
    const description = config.head.description
    || 'A nearby newsfeed app & social network that allows connections through the space around us. Users and local businesses creating authentic connections.';

    app.get(routePath, (req: any, res) => {
        const colorScheme = (req.headers.cookie?.match(/therr-color-scheme=(light|dark)/)?.[1] || 'light') as 'light' | 'dark';
        const promises: any = [];
        const staticContext: any = {};
        const urlLocale = req.localeFromUrl || 'en-us';
        const initialState: any = {
            user: {
                details: {},
                settings: {
                    locale: urlLocale,
                },
            },
        };
        const store = configureStore({
            reducer: rootReducer,
            preloadedState: initialState,
            middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(socketIOMiddleWare),
        });

        getRoutes({
            isAuthorized: () => true, // This is a noop since we don't need to check auth in order to fetch data
        }).some((route: IRoute) => {
            const match = matchPath(route.path, req.path);
            if (match && route.fetchData) {
                const Comp = route.element;
                const initData = (Comp && route.fetchData) || (() => Promise.resolve());
                // fetchData calls a dispatch on the store updating the current state before render
                promises.push(initData(store.dispatch, match.params, req.query)
                    .catch((error) => {
                        printLogs({
                            level: 'error',
                            messageOrigin: 'SERVER_CLIENT',
                            messages: 'Failed to prefetch data',
                            tracer: beeline,
                            traceArgs: {
                                errorMessage: error?.message,
                            },
                        });
                    }));
            }
            return !!match;
        });

        Promise.all(promises).then(() => {
            const localePrefix = req.localePrefix || '';
            const envVars = globalConfig[process.env.NODE_ENV] || globalConfig.production;
            const renderMarkup = (shouldServerRenderContent: boolean) => ReactDOMServer.renderToString(
                <GoogleOAuthProvider clientId={envVars.googleOAuth2WebClientId}>
                    <MantineProvider theme={mantineTheme} defaultColorScheme={colorScheme}>
                        <Provider store={store}>
                            <StaticRouter
                                // The locale middleware strips the prefix from req.url, but the
                                // router expects it under its basename, as the browser's URL has
                                // it. Without it, /es and /fr pages rendered no markup at all.
                                location={`${localePrefix}${req.url}`}
                                basename={localePrefix || undefined}
                                future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
                            >
                                <Layout shouldServerRenderContent={shouldServerRenderContent} />
                            </StaticRouter>
                        </Provider>
                    </MantineProvider>
                </GoogleOAuthProvider>,
            );

            let markup;
            try {
                markup = renderMarkup(true);
            } catch (renderError: any) {
                // A route body that throws on the server (#3530) must not take the page down. Serve
                // it the way it was before the body was server-rendered: header only, with the
                // client rendering the rest.
                printLogs({
                    level: 'error',
                    messageOrigin: 'SERVER_CLIENT',
                    messages: 'Failed to server-render route content; serving the header only',
                    tracer: beeline,
                    traceArgs: {
                        errorMessage: renderError?.message,
                        path: req.path,
                    },
                });
                markup = renderMarkup(false);
            }

            // This gets the initial state created after all dispatches are called in fetchData
            Object.assign(initialState, store.getState());

            const state = serialize(initialState, {
                isJSON: true,
            }).replace(/</g, '\\u003c');

            if (staticContext.url) {
                printLogs({
                    level: 'info',
                    messageOrigin: 'SERVER_CLIENT',
                    messages: 'Somewhere a <Redirect> was rendered',
                    tracer: beeline,
                    traceArgs: {
                        redirectUrl: staticContext.url,
                    },
                });
                res.writeHead(staticContext.statusCode, {
                    Location: staticContext.url,
                });
                res.end();
            } else {
                const localeVars = getLocaleVars(req);

                if (routeView === 'thoughts') {
                    return renderThoughtView(req, res, config, {
                        markup,
                        state,
                    }, initialState, localeVars);
                }

                if (routeView === 'moments') {
                    return renderMomentView(req, res, config, {
                        markup,
                        state,
                    }, initialState, localeVars);
                }

                if (routeView === 'locations') {
                    return renderLocationsView(req, res, config, {
                        markup,
                        state,
                    }, initialState, localeVars);
                }

                if (routeView === 'city-pulse') {
                    return renderCityPulseView(req, res, config, {
                        markup,
                        state,
                    }, initialState, localeVars);
                }

                if (routeView === 'groups') {
                    return renderGroupView(req, res, config, {
                        markup,
                        state,
                    }, initialState, localeVars);
                }

                if (routeView === 'events') {
                    return renderEventView(req, res, config, {
                        markup,
                        state,
                    }, initialState, localeVars);
                }

                if (routeView === 'spaces') {
                    return renderSpaceView(req, res, config, {
                        markup,
                        state,
                    }, initialState, localeVars);
                }

                if (routeView === 'users') {
                    return renderUserView(req, res, config, {
                        markup,
                        state,
                    }, initialState, localeVars);
                }

                if (routeView === 'invite') {
                    return renderInviteView(req, res, config, {
                        markup,
                        state,
                    }, localeVars);
                }

                if (routeView === 'hub-cities') {
                    return renderHubCitiesView(req, res, config, { markup, state }, localeVars);
                }

                if (routeView === 'hub-categories') {
                    return renderHubCategoriesView(req, res, config, { markup, state }, localeVars);
                }

                // Home route: inject Organization + WebSite JSON-LD with SiteLinks SearchAction.
                // Uses the existing `index` view which accepts optional schema blocks.
                if (routePath === '/' && routeView === 'index') {
                    return renderHomeView(req, res, config, { markup, state }, localeVars);
                }

                if (routeView === 'guides') {
                    return renderGuideView(req, res, config, { markup, state }, initialState, localeVars);
                }

                if (routeView === 'public-list') {
                    return renderPublicListView(req, res, config, { markup, state }, initialState, localeVars);
                }

                return res.render(routeView, {
                    title,
                    description,
                    markup,
                    routePath,
                    state,
                    ...localeVars,
                });
            }
        }).catch((err) => {
            console.log(err);
        });
    });
});

// Start the server
const port = process.env.CLIENT_PORT;
app.listen(port, () => {
    printLogs({
        level: 'info',
        messageOrigin: 'SERVER_CLIENT',
        messages: `Server running on port, ${port}, with process id ${process.pid}`,
        tracer: beeline,
        traceArgs: {
            port,
            processId: process.pid,
        },
    });
});

process.on('uncaughtExceptionMonitor', (err, origin) => {
    printLogs({
        level: 'error',
        messageOrigin: 'SERVER_CLIENT',
        messages: ['Uncaught Exception'],
        tracer: beeline,
        traceArgs: {
            port: process.env.CLIENT_PORT,
            processId: process.pid,
            isUncaughtException: true,
            errorMessage: err?.message,
            errorOrigin: origin,
            source: origin,
        },
    });
});
