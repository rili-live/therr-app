/**
 * Path matching for the invite-style landings served on the Friends with Habits
 * subdomain (habits.therr.com).
 *
 * The habits host is handled by a dedicated middleware in server-client.tsx that
 * short-circuits React SSR and hard-404s anything outside its allowlist. These URLs
 * are minted by the HABITS brand's own emails and SMS (hostContext resolves
 * `appHostFull` to https://habits.therr.com), so they have to resolve here — the
 * equivalent React routes only exist on www.therr.com.
 *
 * Kept in its own module (rather than inline in server-client.tsx) so the matching
 * is unit-testable: importing server-client.tsx starts an Express listener.
 */

export type HabitsInviteRouteKind = 'invite-link' | 'invite-username' | 'claim-pact';

export interface IHabitsInviteRouteMatch {
    kind: HabitsInviteRouteKind;
    /**
     * The captured token (invite-link, claim-pact) or userName (invite-username). '' when the path
     * names no user, which renders the generic invite landing without an inviter lookup.
     */
    value: string;
}

// Tokens are UUIDs, but the match here is deliberately loose: a malformed token
// should still render the "get the app" landing rather than 404 an invite. Lookups
// that hit the API validate with UUID_V4_RE first.
const TOKEN_SEGMENT = '[A-Za-z0-9-]{8,64}';
// The token is optional so a truncated '/invite/link' still lands on the invite page
// (with a generic headline) instead of being read as a user named 'link'.
const INVITE_LINK_PATH_RE = new RegExp(`^/invite/link(?:/(${TOKEN_SEGMENT}))?/?$`);
const CLAIM_PACT_PATH_RE = new RegExp(`^/claim-pact/(${TOKEN_SEGMENT})/?$`);
// Usernames only — keep tight to avoid rendering a page for arbitrary paths. The username is
// optional: the app shares a bare '/invite' when the sharer has no username yet, and older builds
// shared '/invite/' — both get the generic invite landing rather than the allowlist 404.
const INVITE_USERNAME_PATH_RE = /^\/invite(?:\/([A-Za-z0-9._-]{1,64}))?\/?$/;

// What a template literal makes of a missing username. Older app builds shared `/invite/null`
// for accounts without one; it is not anybody's username, so it must not be looked up as one.
const PLACEHOLDER_USERNAMES = new Set(['null', 'undefined']);

/** The username an /invite/:username path names, or '' when it names nobody. */
export const normalizeInviteUserName = (value?: string | null): string => (
    !value || PLACEHOLDER_USERNAMES.has(value.toLowerCase()) ? '' : value
);

export const UUID_V4_RE = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-4[0-9A-Fa-f]{3}-[89ABab][0-9A-Fa-f]{3}-[0-9A-Fa-f]{12}$/;

/**
 * Resolves a request path to the invite landing it should render, or null when the
 * path is not an invite-style route (the caller falls back to its own allowlist).
 */
export const matchHabitsInviteRoute = (pathname: string): IHabitsInviteRouteMatch | null => {
    // '/invite/link/:token' is matched first: it is more specific than
    // '/invite/:username', which cannot span the extra path segment anyway.
    const inviteLinkMatch = pathname.match(INVITE_LINK_PATH_RE);
    if (inviteLinkMatch) {
        return { kind: 'invite-link', value: inviteLinkMatch[1] || '' };
    }

    const claimPactMatch = pathname.match(CLAIM_PACT_PATH_RE);
    if (claimPactMatch) {
        return { kind: 'claim-pact', value: claimPactMatch[1] };
    }

    const inviteUserNameMatch = pathname.match(INVITE_USERNAME_PATH_RE);
    if (inviteUserNameMatch) {
        return { kind: 'invite-username', value: normalizeInviteUserName(inviteUserNameMatch[1]) };
    }

    return null;
};

/**
 * Language prefixes an invite path can carry. The Friends with Habits app builds its invite
 * links with the sharer's locale in front (TherrMobile utilities/shareUrls.ts getLocaleUrlPrefix:
 * '/es/invite/<user>', '/fr-ca/invite/<user>'), and '/fr' is the landing page's own French
 * prefix, so a hand-edited link works too. English is unprefixed.
 */
const INVITE_LOCALE_PREFIX_RE = /^\/(es|fr|fr-ca)(?=\/)/;

export type HabitsInviteLocaleCode = 'es' | 'fr';

/**
 * Splits a leading language prefix off an invite path. Every Spanish or French sharer's invite
 * link carried one, and none of the invite routes accepted it, so those links all fell through to
 * the allowlist 404. The prefix also says which language the invitee should read the page in.
 */
export const splitHabitsInviteLocalePrefix = (pathname: string): { localeCode: HabitsInviteLocaleCode | null; path: string } => {
    const match = pathname.match(INVITE_LOCALE_PREFIX_RE);
    if (!match) {
        return { localeCode: null, path: pathname };
    }
    return {
        localeCode: match[1] === 'es' ? 'es' : 'fr',
        path: pathname.slice(match[0].length),
    };
};

/**
 * The share card of an invite lives at '/og' + the invite's own path ('/og/invite/<user>',
 * '/og/es/invite/<user>', '/og/claim-pact/<token>'), so no route has to tell a username apart
 * from 'card.png'. Returns the invite path the card is for, or null.
 */
const INVITE_CARD_PREFIX = '/og';

export const matchHabitsInviteCardPath = (pathname: string): string | null => (
    pathname.indexOf(`${INVITE_CARD_PREFIX}/`) === 0 ? pathname.slice(INVITE_CARD_PREFIX.length) : null
);

export const buildHabitsInviteCardPath = (invitePath: string): string => `${INVITE_CARD_PREFIX}${invitePath}`;

export default matchHabitsInviteRoute;
