import { buildInviteUrl } from './shareUrls';

/**
 * The text and link a user sends when inviting a friend to a pact (#3268).
 *
 * The old share text was an app ad that never named the habit ("Join me on {appName} — we build
 * streaks together…"), and 65 of 83 partner invites were never accepted. This one is a personal
 * ask that names the habit, in the sender's language. The habit also goes on the link as `?habit=`,
 * so the invite page on habits.therr.com and its link-preview card can say "Maya wants to do
 * Morning run with you". The web side sanitises the parameter (therr-client-web
 * utilities/habitsInvite.ts), so it is passed through as typed, trimmed and capped.
 */
const HABIT_PARAM_MAX_CHARS = 60;

type Translate = (key: string, params?: Record<string, any>) => string;

/**
 * habits.therr.com links carry no locale prefix (shareUrls.ts), so the sharer's language rides on
 * `?lang=` instead, which the invite page reads ahead of the invitee's browser language.
 */
const getInviteLangParam = (locale: string): string | null => {
    const primary = (locale || '').toLowerCase().split('-')[0];
    return primary === 'es' || primary === 'fr' ? primary : null;
};

const withInviteParams = (url: string, locale: string, habitName?: string | null): string => {
    const params: string[] = [];
    const habit = Array.from((habitName || '').trim()).slice(0, HABIT_PARAM_MAX_CHARS).join('');
    if (habit) {
        params.push(`habit=${encodeURIComponent(habit)}`);
    }
    const lang = getInviteLangParam(locale);
    if (lang) {
        params.push(`lang=${lang}`);
    }
    return params.length ? `${url}?${params.join('&')}` : url;
};

export const buildPactInviteShareUrl = (locale: string, userName?: string | null, habitName?: string | null): string => (
    withInviteParams(buildInviteUrl(locale, userName), locale, habitName)
);

/** The same, on a pact's own link (`/claim-pact/<token>`), which the server builds. */
export const buildPactLinkShareUrl = (claimUrl: string, locale: string, habitName?: string | null): string => (
    withInviteParams(claimUrl, locale, habitName)
);

export const buildPactInviteShareMessage = (
    translate: Translate,
    { habitName, shareUrl }: { habitName?: string | null; shareUrl: string },
): string => {
    const habit = (habitName || '').trim();
    return habit
        ? translate('pages.pacts.inviteShare.message', { habitName: habit, shareUrl })
        : translate('pages.pacts.inviteShare.messageNoHabit', { shareUrl });
};
