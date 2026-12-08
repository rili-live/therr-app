import { resolvePurchaseValue } from '../../utilities/habitsBilling';

/**
 * Presentation math for `UpgradePaywall`, kept apart from the screen so it can
 * be unit-tested without the native module graph (same reason as `pactState`).
 */

/**
 * How many months of the monthly plan the founder unlock costs — the number
 * that makes "pay once" concrete. Null whenever it cannot be stated honestly:
 * either price unknown, prices in different currencies (a rate we do not have),
 * or a ratio under one month, where "pays for itself in 0 months" reads as a
 * mistake rather than a deal.
 *
 * The smallest whole N for which "less than N months" is true: 3 for a 2.86
 * ratio ("2 months" would be an overstatement), and 5 — not 4 — for an exact
 * 4.0, which costs four months, not less. The epsilon keeps a ratio that is
 * exact in micros but lands a hair under the integer in floating point (20.97
 * / 6.99) from rounding down into a false claim.
 */
export const getFounderValueAnchorMonths = (
    founderProduct: any,
    premiumProduct: any,
): number | null => {
    const founder = resolvePurchaseValue(founderProduct);
    const monthly = resolvePurchaseValue(premiumProduct);

    if (!founder || !monthly || founder.currency !== monthly.currency) {
        return null;
    }

    if (!(monthly.value > 0) || !(founder.value > 0)) {
        return null;
    }

    const months = Math.floor((founder.value / monthly.value) + 1e-9) + 1;

    return months >= 1 ? months : null;
};

/**
 * Share of founder seats already claimed, for the seat meter's fill width.
 *
 * Clamped to [0, 1] because both numbers arrive over the wire, and a bar that
 * overflows its track (a `claimed` above `total`) or renders a negative width
 * is a layout glitch on the one screen that asks for money. A claimed seat is
 * always visible: below a few percent the fill would round away to nothing and
 * the meter would say "nobody has bought this", which is not what the number
 * says.
 */
const MIN_VISIBLE_FILL = 0.03;

export const getSeatFillRatio = (offer: { claimed?: number; total?: number } | null | undefined): number => {
    const claimed = Number(offer?.claimed);
    const total = Number(offer?.total);

    if (!Number.isFinite(claimed) || !Number.isFinite(total) || total <= 0 || claimed <= 0) {
        return 0;
    }

    return Math.min(1, Math.max(MIN_VISIBLE_FILL, claimed / total));
};

/**
 * "4,982" rather than "4982": a seat count is the one number on the screen
 * meant to be read at a glance, and the thousands separator is what makes a
 * four-digit figure legible. Falls back to the bare digits where `Intl` is
 * unavailable (an old Hermes without the locale data) rather than throwing.
 */
export const formatSeatCount = (value: number | undefined | null, locale: string): string => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return '';
    }

    try {
        return value.toLocaleString(locale);
    } catch {
        return `${value}`;
    }
};

export interface IPaywallHeaderState {
    /** The account bought the Founder Pass (a lifetime purchase is on record). */
    ownsFounderPass: boolean;
    /** The account is entitled to Plus by any route: subscription, founder, referral reward, admin. */
    isEntitled: boolean;
    /** The Founder Pass is purchasable right now (`shouldShowFounderCta`). */
    isFounderOffered: boolean;
}

/**
 * The header subtitle key for the paywall when it was opened by choice (not by a
 * 402, which has its own limit copy).
 *
 * "Pay once. Plus for life." describes only the Founder Pass. It used to show to
 * everyone, including a Plus subscriber who will be billed again, and it would have
 * kept showing after the pass ends. It now shows only to a founder, and the offer
 * line names the founder option only while that option is on offer.
 */
export const getPaywallSubtitleKey = ({ ownsFounderPass, isEntitled, isFounderOffered }: IPaywallHeaderState): string => {
    if (ownsFounderPass) {
        return 'pages.upgrade.subtitle';
    }

    if (!isEntitled && isFounderOffered) {
        return 'pages.upgrade.subtitleChoice';
    }

    return 'pages.upgrade.subtitlePlus';
};

/**
 * The 402 ("you've reached the free limit") subtitle key. It offers "Plus for life" only
 * while the Founder Pass can actually be bought, and plain "Plus" otherwise.
 */
export const getPaywallLimitSubtitleKey = (isFounderOffered: boolean): string => (isFounderOffered
    ? 'pages.upgrade.limitSubtitle'
    : 'pages.upgrade.limitSubtitlePlus');

/**
 * Why the Founder Pass cannot be bought, for the seat caption. The server folds the
 * end date into `isSoldOut` (`habitsLifetime.ts`) so that deployed clients hide the CTA
 * when the date passes. That leaves "All founder spots have been claimed" as the reason
 * given, which after 2027-01-31 is false: the offer ended, the seats did not run out.
 * `endsAt` tells the two apart.
 */
export const getFounderUnavailableKey = (
    endsAtIso: string | null | undefined,
    now: number = Date.now(),
): string => {
    const endsAt = endsAtIso ? Date.parse(endsAtIso) : NaN;

    return Number.isFinite(endsAt) && now >= endsAt
        ? 'pages.upgrade.founderEnded'
        : 'pages.upgrade.soldOut';
};
