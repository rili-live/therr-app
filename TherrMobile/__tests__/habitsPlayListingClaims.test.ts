import { it, describe, expect } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import {
    BrandVariations,
    DEFAULT_HABITS_FREE_HABIT_LIMIT,
    DEFAULT_HABITS_REFERRAL_REWARD_ACTIVE_DAYS,
    DEFAULT_HABITS_REFERRAL_REWARD_FRIEND_COUNT,
    HABITS_FOUNDER_PASS_ENDS_AT,
    isFounderPassOnSale,
} from 'therr-js-utilities/constants';
import { CURRENT_BRAND_VARIATION } from '../main/config/brandConfig';

/**
 * No retired product claim can sit in the Friends with Habits Play listing (#3290).
 *
 * The listing is pasted into Play Console by hand from these files, so nothing else notices when
 * the product moves on and the copy does not. The other public surfaces are pinned the same way:
 * habits.therr.com and habits-llms.txt by therr-client-web's habitsLandingClaims.test.ts, and the
 * ads by scripts/google-ads/tests/test_claims.py. Keep the three lists in step.
 *
 * Release notes (changelogs/) are left out: they describe one past build and are never re-pasted.
 */
const LISTING_DIR = path.join(__dirname, '../fastlane/metadata/android');
const LISTING_LOCALES = ['en-US', 'es-419', 'fr-CA', 'hi-IN', 'ko-KR'];

// Google Play's limits, in characters.
const LISTING_FILES: Record<string, number> = {
    'title.txt': 30,
    'short_description.txt': 80,
    'full_description.txt': 4000,
};

// Every pattern runs on every locale, so English copy pasted into a translation is caught too.
const RETIRED_CLAIMS: Record<string, RegExp> = {
    'no subscription': /no subscription|sin suscripci[oó]n|(aucun|sans) abonnement|(बिना|कोई) सब्सक्रिप्शन|구독 ?(없|이 없)/i,
    'partner required': /partner (is )?required|requires an? (accountability )?partner|compañero obligatorio|partenaire obligatoire/i,
    'one active pact': /\b(1|one) active pact|\b(1|un) pacto activo|\b(1|un) pacte actif/i,
    // Only the paid unlock was ever called this. The referral reward is free, and says so in its own words.
    'free for life': /free[- ]for[- ]life|gratis de por vida|gratuite? à vie/i,
    '95% statistic': /\b95\s?%/,
    'verify your phone': /verify your phone|verifica tu tel[eé]fono|vérifie[rz]? (ton|votre) (téléphone|numéro)/i,
    'first 5,000 accounts': /5[,.\s]?000/,
    // A check-in is saved on the first tap; a photo or note is optional (#3587).
    'proof on every check-in': new RegExp([
        'check in with a photo', 'photo and note check-ins', 'on every check-in',
        'registros? con (una )?foto', 'en cada registro',
        'suivi avec (une )?photo', 'à chaque suivi',
        'नोट के साथ चेक-इन', 'नोट वाले चेक-इन',
        '메모로 (하는 )?인증', '사진으로 인증',
    ].join('|'), 'i'),
    // Play shows en-US copy worldwide, so a price typed in dollars is wrong for most readers.
    'typed-in dollar price': /\$\s?\d|\d\s?\$|\bUSD\b/,
};

const FOUNDER_PASS = /founder|fundador|fondateur|फ़ाउंडर|파운더/i;

const retiredClaimsIn = (text: string): string[] => Object.keys(RETIRED_CLAIMS)
    .filter((name) => RETIRED_CLAIMS[name].test(text));

const readListing = (locale: string, file: string) => fs.readFileSync(path.join(LISTING_DIR, locale, file), 'utf8').trim();

describe('retired-claim patterns', () => {
    it.each([
        ['Pay once. No subscription.', 'no subscription'],
        ['Un solo pago, sin suscripción', 'no subscription'],
        ['Un seul paiement, sans abonnement', 'no subscription'],
        ['An accountability partner is required', 'partner required'],
        ['Free accounts get 1 active pact', 'one active pact'],
        ['Free for life for early members', 'free for life'],
        ['95% more likely to succeed', '95% statistic'],
        ['Verify your phone before you install', 'verify your phone'],
        ['For the first 5,000 accounts', 'first 5,000 accounts'],
        ['Check in with a photo or a short note as proof', 'proof on every check-in'],
        ['Haz tu registro con una foto', 'proof on every check-in'],
        ['Fais ton suivi avec une photo', 'proof on every check-in'],
        ['$19.99 once', 'typed-in dollar price'],
        ['19,99 $ une fois', 'typed-in dollar price'],
    ])('%s → %s', (sample, claim) => {
        expect(retiredClaimsIn(sample)).toContain(claim);
    });

    it('leaves the claims that are still true alone', () => {
        expect(retiredClaimsIn('Friends with Habits Plus for life, with no payment. A pact is two people.')).toEqual([]);
    });
});

// On `general` these files hold the Therr listing, which none of this describes.
const describeHabits = CURRENT_BRAND_VARIATION === BrandVariations.HABITS ? describe : describe.skip;

describeHabits('Friends with Habits Play listing', () => {
    it('checks every locale that ships a listing', () => {
        const shipped = fs.readdirSync(LISTING_DIR)
            .filter((locale) => fs.existsSync(path.join(LISTING_DIR, locale, 'full_description.txt')))
            .sort();
        expect(shipped).toEqual(LISTING_LOCALES);
    });

    describe.each(LISTING_LOCALES)('%s', (locale) => {
        it.each(Object.keys(LISTING_FILES))('%s makes no retired claim and fits Play', (file) => {
            const text = readListing(locale, file);
            expect(retiredClaimsIn(text)).toEqual([]);
            expect(text.length).toBeGreaterThan(0);
            expect(Array.from(text).length).toBeLessThanOrEqual(LISTING_FILES[file]);
        });

        it('states the free tier and the referral reward as the server applies them', () => {
            const text = readListing(locale, 'full_description.txt');
            const limit = DEFAULT_HABITS_FREE_HABIT_LIMIT;
            const friends = DEFAULT_HABITS_REFERRAL_REWARD_FRIEND_COUNT;
            const days = DEFAULT_HABITS_REFERRAL_REWARD_ACTIVE_DAYS;
            const facts: Record<string, string[]> = {
                'en-US': [`up to ${limit} habits active`, `${friends} friends you invite`, `on ${days} different days`],
                'es-419': [`hasta ${limit} hábitos activos`, `${friends} amigos que invitaste`, `${days} días distintos`],
                'fr-CA': [`jusqu'à ${limit} habitudes actives`, `${friends} amis que tu as invités`, `${days} jours différents`],
                'hi-IN': [`${limit} तक आदतें सक्रिय`, `${friends} दोस्त`, `${days} अलग-अलग दिनों`],
                'ko-KR': [`최대 ${limit}개`, `친구 ${friends}명`, `서로 다른 ${days}일`],
            };
            facts[locale].forEach((fact) => expect(text).toContain(fact));
        });

        // This starts failing on its own when the sale ends, on purpose: from then on the listing
        // offers something nobody can buy. Take the Founder Pass section out of every
        // full_description.txt, then paste the listing into Play Console again.
        it(`offers the Founder Pass only until the sale ends (${HABITS_FOUNDER_PASS_ENDS_AT})`, () => {
            const offersPass = Object.keys(LISTING_FILES).some((file) => FOUNDER_PASS.test(readListing(locale, file)));
            expect(offersPass && !isFounderPassOnSale()).toBe(false);
        });
    });
});
