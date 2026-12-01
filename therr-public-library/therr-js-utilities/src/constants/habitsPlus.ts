/**
 * Friends with Habits Plus — the identifiers and dates the server, the web landing
 * page and the mobile paywall must agree on (#3275). Prices are NOT here: they live
 * in Play Console per country, and the client renders whatever Play returns. The
 * pricing decision is recorded in docs/niche-sub-apps/habits/HABITS_PAYMENT_WORKFLOW.md.
 *
 * One Play subscription product (`habits_premium_monthly`, a legacy id — Play product
 * ids are permanent) carries both base plans; the server verifies any base plan on it.
 */

/** Base plan ids configured in Play Console on the Plus subscription product. */
const HABITS_PLUS_BASE_PLANS = {
    ANNUAL: 'annual',
    MONTHLY: 'monthly',
} as const;

/** The offer tag on the annual plan's free-trial offer. */
const HABITS_PLUS_TRIAL_OFFER_TAG = 'trial';

/**
 * The last day the Founder Pass (one-time lifetime unlock) is sold, as a calendar date.
 * Replaces "the first 5,000 accounts": a dated end is honest about when it goes away
 * and does not undercut the annual plan for ever.
 */
const HABITS_FOUNDER_PASS_END_DATE = '2027-01-31';

/**
 * The moment sales stop: the end of that day in US Pacific time (08:00 UTC the next
 * day), so no buyer in the Americas sees it end before their own January 31 is over.
 */
const HABITS_FOUNDER_PASS_ENDS_AT = '2027-02-01T08:00:00.000Z';

/**
 * Whether the Founder Pass may be offered right now. A purchase that completes after
 * this is still honoured by the server — the buyer paid — but no surface offers it.
 */
const isFounderPassOnSale = (now: number = Date.now()): boolean => now < new Date(HABITS_FOUNDER_PASS_ENDS_AT).getTime();

export {
    HABITS_PLUS_BASE_PLANS,
    HABITS_PLUS_TRIAL_OFFER_TAG,
    HABITS_FOUNDER_PASS_END_DATE,
    HABITS_FOUNDER_PASS_ENDS_AT,
    isFounderPassOnSale,
};
