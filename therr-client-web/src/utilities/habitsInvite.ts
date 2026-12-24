/**
 * The invite landings on habits.therr.com ('/invite/<user>', '/invite/link/<token>',
 * '/claim-pact/<token>', each optionally behind '/es', '/fr' or '/fr-ca') and their share card.
 *
 * An accepted invite brings in the best-retaining user the app gets (friends who join through an
 * invite reach three check-in days at about 14%, against 2.5% for everyone else), and most invite
 * links are opened from WhatsApp or SMS. So the page has to read as a personal ask in the
 * invitee's language, and the link has to unfurl with a picture rather than as a bare URL (#3268).
 *
 * Copy lives in the landing dictionaries (src/habitsLocales/<locale>/dictionary.json → `invite`),
 * which `npm run locales:check` keeps in parity. Inviter names and habit names are other people's
 * input: the view renders them with the double-stash, and the card escapes them as XML.
 *
 * Kept out of server-client.tsx so it is unit-testable: importing that file starts an Express listener.
 */
import {
    HabitsInviteRouteKind, HabitsInviteLocaleCode, IHabitsInviteRouteMatch, UUID_V4_RE,
} from './habitsSubdomainRoutes';
import {
    HABITS_ORIGIN,
    HabitsLandingLocale,
    getHabitsLandingLocaleByCode,
    getHabitsLandingLocaleConfig,
    parseHabitsAcceptLanguage,
    readHabitsLocaleCookie,
    withHabitsLang,
} from './habitsLanding';
import {
    CARD_HEIGHT, CARD_WIDTH, cardText, escapeXml, fill,
} from './habitsChallenge';

const HABIT_NAME_MAX_CHARS = 60;

/**
 * True when a signed-out `/users/by-username/:userName` lookup was refused because the account
 * exists but its profile is private. users-service answers 400 for that and 404 when there is no
 * such account (`getUserHelper`, handlers/helpers/user.ts).
 */
export const isPrivateProfileError = (err: any): boolean => err?.response?.status === 400;

/**
 * The name to show on an invite when looking the inviter up failed. Somebody with a private
 * profile still shared this link, so the page names them by the username already in its URL, and
 * by nothing else from the account. Every other failure stays '' (the generic headline), so a
 * made-up username is never presented as a person.
 */
export const getInviterNameFromLookupError = (match: IHabitsInviteRouteMatch, err: any): string => (
    match.kind === 'invite-username' && isPrivateProfileError(err) ? match.value : ''
);

/**
 * The habit an invite link names, from its `?habit=` parameter, or '' when there is none worth
 * showing.
 *
 * The parameter is set by the app's share sheet, which already puts the habit name in the message
 * text beside the link. It is still untrusted (anyone can edit a URL), so it is cut to one short
 * line, and anything that looks like a link is dropped rather than shown on this domain as if the
 * inviter had written it.
 */
export const sanitizeInviteHabitName = (raw: unknown): string => {
    if (typeof raw !== 'string') {
        return '';
    }
    // eslint-disable-next-line no-control-regex
    const collapsed = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!collapsed || /https?:|www\.|[a-z0-9-]\.(com|net|org|app|io|co|me|ly|link|xyz)\b|[<>\\@]/i.test(collapsed)) {
        return '';
    }
    const chars = Array.from(collapsed);
    return chars.length <= HABIT_NAME_MAX_CHARS ? collapsed : `${chars.slice(0, HABIT_NAME_MAX_CHARS - 1).join('').trimEnd()}…`;
};

/**
 * Which language an invite page renders in, in priority order:
 *   1. The path prefix the sharer's app put on the link ('/es/invite/...').
 *   2. `?lang=` (the share card's URL carries it, so its text matches the page that linked it).
 *   3. The visitor's remembered landing-page choice, then their browser's Accept-Language.
 *   4. English.
 */
export const resolveHabitsInviteLocale = ({
    localeCode,
    langParam,
    cookieHeader,
    acceptLanguage,
}: {
    localeCode: HabitsInviteLocaleCode | null;
    langParam?: unknown;
    cookieHeader?: string | null;
    acceptLanguage?: string | null;
}): HabitsLandingLocale => (
    getHabitsLandingLocaleByCode(localeCode)
    || getHabitsLandingLocaleByCode(typeof langParam === 'string' ? langParam : null)
    || readHabitsLocaleCookie(cookieHeader)
    || parseHabitsAcceptLanguage(acceptLanguage)
    || 'en-us'
);

const getInviteCopy = (locale: HabitsLandingLocale) => getHabitsLandingLocaleConfig(locale).copy.invite;

interface IInviteCopyInput {
    kind: HabitsInviteRouteKind;
    locale: HabitsLandingLocale;
    inviterName: string;
    habitName: string;
}

const getHeading = ({
    kind, locale, inviterName, habitName,
}: IInviteCopyInput): string => {
    const copy = getInviteCopy(locale);
    const vars = { name: inviterName, habit: habitName };
    if (inviterName && habitName) {
        return fill(copy.headingWithHabit, vars);
    }
    if (kind === 'claim-pact') {
        return inviterName ? fill(copy.headingPactNamed, vars) : copy.headingPactGeneric;
    }
    return inviterName ? fill(copy.headingNamed, vars) : copy.headingGeneric;
};

/**
 * The share card's URL for an invite page: '/og' + the path as requested, plus the language and
 * habit, so the card says what the page says. Absolute, because unfurlers need it to be.
 */
export const buildHabitsInviteCardUrl = ({
    requestPath,
    locale,
    habitName,
}: {
    requestPath: string;
    locale: HabitsLandingLocale;
    habitName: string;
}): string => {
    const params = new URLSearchParams({ lang: getHabitsLandingLocaleConfig(locale).code });
    if (habitName) {
        params.set('habit', habitName);
    }
    return `${HABITS_ORIGIN}/og${requestPath}?${params.toString()}`;
};

/**
 * Where "Join on the web" goes. A pact invitation signs the invitee in (someone already signed in
 * goes straight through to the web app); everyone else needs an account first. The pact token is
 * not in this URL: the page remembers it when the link is tapped, and the web app redeems it. See
 * views/habits/invite.hbs.
 *
 * The invite rides along to sign-up (#3013), under the same `invite-code` name www.therr.com uses.
 * views/habits/register.hbs sends it with the registration, which is what connects the new account
 * to the inviter. Without it an iPhone invitee, whose main button this is, joined without the
 * friend who asked them.
 */
export const buildHabitsInviteWebCtaHref = (kind: HabitsInviteRouteKind, inviteValue: string): string => {
    if (kind === 'claim-pact') {
        return '/login?returnTo=%2Fapp';
    }
    if (kind === 'invite-username' && inviteValue) {
        return `/register?invite-code=${encodeURIComponent(inviteValue)}`;
    }
    // The gateway refuses a registration whose token is not a v4 UUID, so a mangled link must not
    // carry one: signing up without the connection beats not signing up.
    if (kind === 'invite-link' && UUID_V4_RE.test(inviteValue)) {
        return `/register?invite-token=${inviteValue}`;
    }
    return '/register';
};

/**
 * Everything views/habits/invite.hbs needs. Values are raw: the view HTML-escapes them, and
 * escaping here as well would double-encode a name such as "Jane & John".
 */
export const buildHabitsInviteViewContext = ({
    kind,
    locale,
    inviterName,
    habitName,
    inviteValue,
    requestPath,
}: IInviteCopyInput & {
    /** The username or token in the invite path; '' when it names nobody. */
    inviteValue: string;
    requestPath: string;
}) => {
    const config = getHabitsLandingLocaleConfig(locale);
    const copy = config.copy.invite;
    const vars = { name: inviterName, habit: habitName };
    const isClaim = kind === 'claim-pact';

    let title: string;
    if (isClaim) {
        title = copy.titlePact;
    } else {
        title = inviterName ? fill(copy.titleNamed, vars) : copy.titleGeneric;
    }

    return {
        htmlLang: config.htmlLang,
        ogLocale: config.ogLocale,
        title,
        description: copy.description,
        canonicalUrl: `${HABITS_ORIGIN}${requestPath}`,
        heading: getHeading({
            kind, locale, inviterName, habitName,
        }),
        body: inviterName ? fill(copy.bodyNamed, vars) : copy.bodyGeneric,
        ctaNote: copy.ctaNote,
        storeCta: copy.storeCta,
        noAndroidLabel: copy.noAndroid,
        // The path for an invitee with no Android phone.
        webCtaHref: withHabitsLang(buildHabitsInviteWebCtaHref(kind, inviteValue), locale),
        webCtaLabel: isClaim ? copy.webAccept : copy.webJoin,
        // A pact link can reach a friend who has no account yet (#3009), so it offers both.
        webCreateAccountLabel: isClaim ? copy.webCreateAccount : '',
        webCreateAccountHref: withHabitsLang('/register', locale),
        // Only a well-formed token is worth remembering; the API knows no other kind.
        pactToken: isClaim && UUID_V4_RE.test(inviteValue) ? inviteValue : '',
        stepsHeading: copy.stepsHeading,
        stepOne: isClaim ? copy.stepAcceptSignIn : copy.stepAcceptJoin,
        stepTwo: copy.stepCheckIn,
        stepThree: copy.stepStreak,
        // Every invite URL gets an image, so a WhatsApp or SMS preview is never a bare link.
        ogImageUrl: buildHabitsInviteCardUrl({ requestPath, locale, habitName }),
        ogImageAlt: getHeading({
            kind, locale, inviterName, habitName,
        }),
        footerCopy: config.copy.footer,
    };
};

/** The page a dead challenge link renders (it reuses the invite view and its install CTA). */
export const buildHabitsChallengeNotFoundViewContext = (locale: HabitsLandingLocale, requestPath: string) => {
    const config = getHabitsLandingLocaleConfig(locale);
    const copy = config.copy.invite;
    return {
        htmlLang: config.htmlLang,
        ogLocale: config.ogLocale,
        title: copy.challengeEndedTitle,
        description: copy.challengeEndedDescription,
        canonicalUrl: `${HABITS_ORIGIN}${requestPath}`,
        heading: copy.challengeEndedHeading,
        body: copy.challengeEndedBody,
        ctaNote: copy.ctaNote,
        storeCta: copy.storeCta,
        noAndroidLabel: copy.noAndroid,
        webCtaHref: withHabitsLang('/register', locale),
        webCtaLabel: copy.webJoin,
        stepsHeading: copy.stepsHeading,
        stepOne: copy.stepAcceptJoin,
        stepTwo: copy.stepCheckIn,
        stepThree: copy.stepStreak,
        ogImageUrl: `${HABITS_ORIGIN}/assets/images/habits-og-image.png`,
        ogImageAlt: copy.challengeEndedHeading,
        footerCopy: config.copy.footer,
    };
};

const initialOf = (name: string): string => {
    const first = Array.from(name.trim())[0] || '';
    return first.toUpperCase();
};

/**
 * The invite's share card as SVG, 1200x630 like the challenge card it borrows its look from:
 * "{Name} invited you", the habit, and a two-avatar pact chip. Rasterised by renderSvgToPng.
 */
export const buildHabitsInviteCardSvg = ({
    locale,
    inviterName,
    habitName,
}: {
    locale: HabitsLandingLocale;
    inviterName: string;
    habitName: string;
}): string => {
    const copy = getInviteCopy(locale);
    const title = inviterName ? fill(copy.cardTitleNamed, { name: inviterName }) : copy.cardTitleGeneric;
    const sub = habitName || copy.cardSubGeneric;
    const initial = inviterName ? initialOf(inviterName) : '';

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">`
        + '<style>'
        + 'text{font-family:Lexend}'
        + '.brand{font-size:24px;font-weight:700;fill:#f6c94a;letter-spacing:3px}'
        + '.title{font-size:64px;font-weight:700;fill:#ffffff}'
        + '.sub{font-size:40px;fill:#ece6f3}'
        + '.avatar{font-size:44px;font-weight:700;fill:#2e2140}'
        + '.cta{font-size:28px;font-weight:700;fill:#2e2140}'
        + '</style>'
        + '<rect width="100%" height="100%" fill="#2e2140"/>'
        + '<rect x="0" y="0" width="12" height="100%" fill="#f6c94a"/>'
        + `<text x="96" y="92" class="brand">${escapeXml(copy.cardKicker)}</text>`
        + `<text x="96" y="236" class="title">${cardText(title, 28)}</text>`
        + `<text x="96" y="314" class="sub">${cardText(sub, 44)}</text>`
        + '<circle cx="150" cy="430" r="54" fill="#f6c94a"/>'
        + `<text x="150" y="446" class="avatar" text-anchor="middle">${escapeXml(initial)}</text>`
        + '<circle cx="236" cy="430" r="54" fill="#b9aecb" stroke="#2e2140" stroke-width="6"/>'
        + '<text x="236" y="446" class="avatar" text-anchor="middle">?</text>'
        + '<rect x="72" y="532" width="520" height="64" rx="32" fill="#f6c94a"/>'
        + `<text x="332" y="574" class="cta" text-anchor="middle">${escapeXml(copy.cardCta)}</text>`
        + '</svg>';
};
