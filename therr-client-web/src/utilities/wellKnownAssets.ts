/**
 * Hostnames served by the Friends with Habits brand. habits.therr.com and
 * www.habits.therr.com are routed by the k8s ingress to the same pod that serves
 * therr.com, so every host-specific behaviour keys off this set.
 */
export const HABITS_HOSTS = new Set(['habits.therr.com', 'www.habits.therr.com']);

/**
 * Picks the Digital Asset Links file for a hostname.
 *
 * Each host claimed by an `android:autoVerify` intent-filter must serve an
 * assetlinks.json naming *that build's* applicationId — see the appLinkHostsByAppId
 * map in TherrMobile/android/app/build.gradle. habits.therr.com is claimed by
 * com.therr.habits; therr.com by app.therrmobile. Serving the wrong file fails
 * verification silently and Android hands the link back to the browser.
 */
export const resolveAssetLinksFileName = (hostname: string): string => (
    HABITS_HOSTS.has(hostname) ? 'assetlinks.habits.json' : 'assetlinks.json'
);

const APPLE_TEAM_ID = '22AN4MZ6H5';

const THERR_APP_SITE_ASSOCIATION = {
    applinks: {
        apps: [],
        details: [
            {
                appID: `${APPLE_TEAM_ID}.com.therr.mobile.Therr`,
                paths: ['*'],
            },
        ],
    },
};

// In Apple's patterns `?` is exactly one character and `*` is any number of them.
const UUID_PATTERN = [8, 4, 4, 4, 12].map((length) => '?'.repeat(length)).join('-');

/**
 * An invite, with the language prefixes habitsSubdomainRoutes.ts accepts. The first match wins. An
 * invite that names nobody ('/invite/link' with no token, and the '/invite/null' older builds shared)
 * does nothing in the app, while the web page still offers the install.
 */
const buildInviteComponents = (prefix: string) => [
    { '/': `${prefix}/invite/link/${UUID_PATTERN}` },
    { '/': `${prefix}/invite/link`, exclude: true },
    { '/': `${prefix}/invite/link/*`, exclude: true },
    { '/': `${prefix}/invite/null`, exclude: true },
    { '/': `${prefix}/invite/undefined`, exclude: true },
    { '/': `${prefix}/invite/?*` },
];

/**
 * Only the links `handleAppUniversalLinkURL` (TherrMobile Layout.tsx on niche/HABITS-general) opens on
 * a screen of their own. iOS gives a listed link to the app and never loads the page, so a path the app
 * does not route is a dead end. E-mail verification and unsubscribe stay on the web on purpose: the app
 * handles them for some sign-in states only, and the pages work for all of them.
 */
const HABITS_APP_SITE_ASSOCIATION = {
    applinks: {
        details: [
            {
                appIDs: [`${APPLE_TEAM_ID}.com.therr.habits`],
                components: [
                    { '/': `/c/${'?'.repeat(12)}` },
                    { '/': `/claim-pact/${UUID_PATTERN}` },
                    { '/': `/habits/${UUID_PATTERN}` },
                    { '/': '/verify-phone' },
                    ...['', '/es', '/fr', '/fr-ca'].flatMap(buildInviteComponents),
                ],
            },
        ],
    },
};

/**
 * Picks the Apple association file for a hostname. Each host in an iOS app's `applinks:` entitlement
 * must serve a file naming that app, directly: iOS does not follow redirects for it. A wrong or
 * missing file is silent, and the link opens in Safari.
 */
export const resolveAppleAppSiteAssociation = (hostname: string) => (
    HABITS_HOSTS.has(hostname) ? HABITS_APP_SITE_ASSOCIATION : THERR_APP_SITE_ASSOCIATION
);
