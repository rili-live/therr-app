import { SpaceBusinessStatuses } from 'therr-js-utilities/constants';
import translator from '../services/translator';

/**
 * Head metadata for public space pages (/spaces/:spaceId/:spaceSlug), kept out of
 * server-client.tsx so it can be tested (#3530).
 *
 * The meta description is the snippet Google shows under the page title. It used to be
 * `name + ' - ' + message`, and imported places often have no real message, so the
 * snippet read "Lululemon - Lululemon" or was a bare street address.
 */

// Google cuts descriptions at roughly 155-160 characters.
export const SPACE_META_DESCRIPTION_MAX_LENGTH = 155;

// Space categories that read naturally as "X is <a restaurant>". Others are left out of
// the sentence rather than described with their UI label ("Shop/ Storefront").
const CATEGORY_NOUN_KEYS: { [category: string]: string } = {
    'categories.restaurant/food': 'restaurant',
    'categories.food': 'food',
    'categories.menu': 'restaurant',
    'categories.bar/drinks': 'bar',
    'categories.drinks': 'drinks',
    'categories.nightLife': 'nightLife',
    'categories.hotels/lodging': 'hotel',
    'categories.fitness/sports': 'fitness',
    'categories.fitness': 'fitness',
    'categories.sports': 'fitness',
    'categories.storefront/shop': 'shop',
    'categories.storefront': 'shop',
    'categories.museum/academia': 'museum',
    'categories.event/space': 'eventVenue',
    'categories.nature/parks': 'park',
    'categories.nature': 'park',
    'categories.marketplace/festival': 'marketplace',
    'categories.artwork/expression': 'art',
    'categories.art': 'art',
    'categories.music/concerts': 'music',
    'categories.music': 'music',
    'categories.travel': 'travel',
};

const KEY_PREFIX = 'pages.viewSpace.metaDescription';

const normalizeForComparison = (text?: string): string => (text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

const cleanWhitespace = (text: string): string => text
    // Imported messages carry literal "\n" / "\r" sequences as well as real line breaks
    .replace(/\\[nr]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Shortens text to at most `maxLength` characters, ending on a whole word followed by an
 * ellipsis, rather than mid-word.
 */
export const truncateOnWordBoundary = (text: string, maxLength = SPACE_META_DESCRIPTION_MAX_LENGTH): string => {
    const cleaned = cleanWhitespace(text);
    if (cleaned.length <= maxLength) {
        return cleaned;
    }

    // Leave room for the ellipsis
    const hardCut = cleaned.slice(0, maxLength - 1);
    const endsOnWholeWord = cleaned.charAt(hardCut.length) === ' ';
    const lastSpace = hardCut.lastIndexOf(' ');
    const wordCut = endsOnWholeWord || lastSpace <= 0 ? hardCut : hardCut.slice(0, lastSpace);

    return `${wordCut.replace(/[\s,;:.\-–—]+$/, '')}…`;
};

/**
 * True when a space's message says nothing beyond its name and address, which is how
 * imported places usually arrive: empty, the name again, or the street address.
 */
export const isPlaceholderSpaceMessage = (space: any): boolean => {
    const message = normalizeForComparison(cleanWhitespace(space?.message || ''));
    if (!message) {
        return true;
    }

    const name = normalizeForComparison(space?.notificationMsg);
    if (name && message === name) {
        return true;
    }

    const addressReadable = normalizeForComparison(space?.addressReadable);
    const street = normalizeForComparison(space?.addressStreetAddress);
    if (street && message.startsWith(street) && message.length <= street.length + 40) {
        return true;
    }

    return !!addressReadable && (addressReadable.startsWith(message) || message === addressReadable);
};

/**
 * The hours worth publishing to search engines: none for a space visitors report as
 * permanently closed, so its structured data can't contradict the notice on the page.
 */
export const getPublishableHours = (space: any): string[] => (
    space?.businessStatus === SpaceBusinessStatuses.CLOSED ? [] : (space?.openingHours?.schema || [])
);

const buildLocationPhrase = (space: any): { location: string; preposition: 'at' | 'in' | '' } => {
    const street = (space?.addressStreetAddress || '').trim();
    const locality = (space?.addressLocality || '').trim();
    const region = (space?.addressRegion || '').trim();

    if (street) {
        const streetIncludesLocality = !!locality && street.toLowerCase().includes(locality.toLowerCase());
        const parts = streetIncludesLocality ? [street] : [street, locality, region];
        return { location: parts.filter(Boolean).join(', '), preposition: 'at' };
    }

    const cityParts = [locality, region].filter(Boolean);
    if (cityParts.length) {
        return { location: cityParts.join(', '), preposition: 'in' };
    }

    return { location: '', preposition: '' };
};

/**
 * Builds the sentence used when the space has no real description of its own, for example:
 * "Lululemon is a shop at 123 Main St, Naperville, IL. See photos, reviews and directions on Therr."
 */
export const buildSpaceFactsDescription = (space: any, name: string, locale: string): string => {
    const nounKey = CATEGORY_NOUN_KEYS[space?.category];
    const category = nounKey ? translator(locale, `${KEY_PREFIX}.categoryNouns.${nounKey}`) : '';
    const { location, preposition } = buildLocationPhrase(space);

    let leadKey = 'nameOnly';
    if (category && preposition === 'at') {
        leadKey = 'categoryAt';
    } else if (category && preposition === 'in') {
        leadKey = 'categoryIn';
    } else if (category) {
        leadKey = 'category';
    } else if (preposition === 'at') {
        leadKey = 'at';
    } else if (preposition === 'in') {
        leadKey = 'in';
    }

    const lead = translator(locale, `${KEY_PREFIX}.lead.${leadKey}`, { name, category, location });
    const hasHours = getPublishableHours(space).length > 0;
    const tail = translator(locale, `${KEY_PREFIX}.${hasHours ? 'tailWithHours' : 'tail'}`);

    return `${lead} ${tail}`;
};

/**
 * The meta and og:description for a space page: its own message when it has a real one,
 * otherwise a sentence built from its category, address and hours. Never longer than
 * SPACE_META_DESCRIPTION_MAX_LENGTH and never cut mid-word.
 */
export const buildSpaceMetaDescription = (space: any, name: string, locale: string): string => {
    if (isPlaceholderSpaceMessage(space)) {
        return truncateOnWordBoundary(buildSpaceFactsDescription(space, name, locale));
    }

    const message = cleanWhitespace(space.message);
    const alreadyNamed = normalizeForComparison(message).startsWith(normalizeForComparison(name));
    return truncateOnWordBoundary(alreadyNamed || !name ? message : `${name} - ${message}`);
};

const isEmptyValue = (value: any): boolean => {
    if (value === undefined || value === null) return true;
    if (typeof value === 'string') return value.trim() === '';
    if (Array.isArray(value)) return value.length === 0;
    if (typeof value === 'object') {
        // A schema.org node that has nothing but its @type says nothing
        return Object.keys(value).filter((key) => key !== '@type').length === 0;
    }
    return false;
};

/**
 * Removes empty strings, null/undefined, empty arrays and empty schema.org nodes from a
 * JSON-LD object, recursively. Google's structured-data checks flag `"telephone": ""` and
 * friends as invalid values, so a field we do not know is left out instead.
 */
export const pruneEmptyJsonLdFields = (value: any): any => {
    if (Array.isArray(value)) {
        return value
            .map((item) => pruneEmptyJsonLdFields(item))
            .filter((item) => !isEmptyValue(item));
    }

    if (value && typeof value === 'object') {
        return Object.keys(value).reduce((acc: any, key) => {
            const pruned = pruneEmptyJsonLdFields(value[key]);
            if (!isEmptyValue(pruned)) {
                acc[key] = pruned;
            }
            return acc;
        }, {});
    }

    return value;
};
