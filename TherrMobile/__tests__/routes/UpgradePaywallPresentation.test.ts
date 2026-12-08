import { it, describe, expect } from '@jest/globals';

import {
    getFounderUnavailableKey,
    getPaywallLimitSubtitleKey,
    getPaywallSubtitleKey,
    formatSeatCount,
    getFounderValueAnchorMonths,
    getSeatFillRatio,
} from '../../main/routes/Habits/paywallPresentation';

const oneTime = (micros: string, currency = 'USD') => ({
    oneTimePurchaseOfferDetails: { priceAmountMicros: micros, priceCurrencyCode: currency },
});

const monthly = (micros: string, currency = 'USD') => ({
    subscriptionOfferDetails: [{
        pricingPhases: { pricingPhaseList: [{ priceAmountMicros: micros, priceCurrencyCode: currency }] },
    }],
});

/**
 * The paywall's "founder costs less than N months of monthly" line is only
 * worth showing when it is true and stated in one currency. These pin the
 * cases where it must stay silent.
 */
describe('getFounderValueAnchorMonths', () => {
    it('rounds the ratio up, so the claim is never an understatement', () => {
        // 19.99 / 6.99 = 2.86 → "less than 3 months" is true; "2 months" would not be.
        expect(getFounderValueAnchorMonths(oneTime('19990000'), monthly('6990000'))).toBe(3);
    });

    it('never claims "less than N" when the founder unlock costs exactly N months', () => {
        // 20 / 5 = 4 months exactly — "less than 4 months" would be false on the paywall.
        expect(getFounderValueAnchorMonths(oneTime('20000000'), monthly('5000000'))).toBe(5);
        // 20.97 / 6.99 is exactly 3 but divides to a hair under it in floating point.
        expect(getFounderValueAnchorMonths(oneTime('20970000'), monthly('6990000'))).toBe(4);
    });

    it('stays silent when the two prices are in different currencies', () => {
        // We have no exchange rate, and a wrong number here is worse than none.
        expect(getFounderValueAnchorMonths(oneTime('19990000', 'USD'), monthly('6990000', 'EUR'))).toBeNull();
    });

    it('stays silent when either price is unknown', () => {
        expect(getFounderValueAnchorMonths(null, monthly('6990000'))).toBeNull();
        expect(getFounderValueAnchorMonths(oneTime('19990000'), null)).toBeNull();
        expect(getFounderValueAnchorMonths(undefined, undefined)).toBeNull();
    });

    it('stays silent when the founder unlock is cheaper than one month', () => {
        // Ceil would give 1 — "less than 1 month" is a claim nobody believes.
        expect(getFounderValueAnchorMonths(oneTime('4990000'), monthly('6990000'))).toBe(1);
        expect(getFounderValueAnchorMonths(oneTime('0'), monthly('6990000'))).toBeNull();
    });
});

describe('getSeatFillRatio', () => {
    it('is the claimed share of the total', () => {
        expect(getSeatFillRatio({ claimed: 2500, total: 5000 })).toBe(0.5);
    });

    it('is empty for an offer nobody has bought yet', () => {
        expect(getSeatFillRatio({ claimed: 0, total: 5000 })).toBe(0);
    });

    it('keeps a claimed seat visible rather than rounding it away', () => {
        // 18 / 5000 is 0.36% — invisible at any card width.
        expect(getSeatFillRatio({ claimed: 18, total: 5000 })).toBe(0.03);
    });

    it('never overflows the track', () => {
        expect(getSeatFillRatio({ claimed: 6000, total: 5000 })).toBe(1);
    });

    it('is empty for a malformed offer', () => {
        expect(getSeatFillRatio(null)).toBe(0);
        expect(getSeatFillRatio({ claimed: NaN, total: 5000 })).toBe(0);
        expect(getSeatFillRatio({ claimed: 10, total: 0 })).toBe(0);
        expect(getSeatFillRatio({ claimed: -3, total: 5000 })).toBe(0);
    });
});

describe('formatSeatCount', () => {
    it('groups thousands for the locale', () => {
        expect(formatSeatCount(4982, 'en-us')).toBe('4,982');
    });

    it('is empty for a missing count rather than "undefined"', () => {
        expect(formatSeatCount(undefined, 'en-us')).toBe('');
        expect(formatSeatCount(null, 'en-us')).toBe('');
        expect(formatSeatCount(NaN, 'en-us')).toBe('');
    });
});

/**
 * "Pay once. Plus for life." describes only the Founder Pass. A Plus subscriber
 * saw it on the paywall (2026-12-08) and was told they would never be billed again.
 */
describe('getPaywallSubtitleKey', () => {
    it('never tells a subscriber they paid once', () => {
        expect(getPaywallSubtitleKey({ ownsFounderPass: false, isEntitled: true, isFounderOffered: false }))
            .toBe('pages.upgrade.subtitlePlus');
    });

    it('keeps "Plus for life" for someone who bought the Founder Pass', () => {
        expect(getPaywallSubtitleKey({ ownsFounderPass: true, isEntitled: true, isFounderOffered: false }))
            .toBe('pages.upgrade.subtitle');
    });

    it('names both options to a free account while the Founder Pass is on offer', () => {
        expect(getPaywallSubtitleKey({ ownsFounderPass: false, isEntitled: false, isFounderOffered: true }))
            .toBe('pages.upgrade.subtitleChoice');
    });

    it('drops the founder promise once the pass is not on offer', () => {
        expect(getPaywallSubtitleKey({ ownsFounderPass: false, isEntitled: false, isFounderOffered: false }))
            .toBe('pages.upgrade.subtitlePlus');
    });
});

describe('getPaywallLimitSubtitleKey', () => {
    it('offers "Plus for life" at the cap only while the Founder Pass can be bought', () => {
        expect(getPaywallLimitSubtitleKey(true)).toBe('pages.upgrade.limitSubtitle');
        expect(getPaywallLimitSubtitleKey(false)).toBe('pages.upgrade.limitSubtitlePlus');
    });
});

describe('getFounderUnavailableKey', () => {
    const endsAt = '2027-02-01T08:00:00.000Z';

    it('says the offer ended, not that the seats ran out, once the end date has passed', () => {
        expect(getFounderUnavailableKey(endsAt, Date.parse(endsAt))).toBe('pages.upgrade.founderEnded');
    });

    it('says the seats ran out before the end date', () => {
        expect(getFounderUnavailableKey(endsAt, Date.parse(endsAt) - 1)).toBe('pages.upgrade.soldOut');
    });

    it('falls back to sold out when the server sent no end date', () => {
        expect(getFounderUnavailableKey(undefined, Date.now())).toBe('pages.upgrade.soldOut');
        expect(getFounderUnavailableKey(null)).toBe('pages.upgrade.soldOut');
    });
});
