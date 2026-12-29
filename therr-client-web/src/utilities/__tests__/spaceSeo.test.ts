/**
 * @jest-environment jsdom
 */
import {
    SPACE_META_DESCRIPTION_MAX_LENGTH,
    buildSpaceMetaDescription,
    getPublishableHours,
    isPlaceholderSpaceMessage,
    pruneEmptyJsonLdFields,
    truncateOnWordBoundary,
} from '../spaceSeo';

// Shapes taken from the live pages cited in #3530
const lululemon = {
    notificationMsg: 'Lululemon',
    message: 'Lululemon',
    category: 'categories.storefront/shop',
    addressReadable: '123 Main St, Naperville, IL 60540, USA',
    addressStreetAddress: '123 Main St',
    addressLocality: 'Naperville',
    addressRegion: 'IL',
};

const wagonWheel = {
    notificationMsg: 'Wagon Wheel Lounge',
    message: '212 S Main St, Northville',
    category: 'categories.bar/drinks',
    addressReadable: '212 S Main St, Northville, MI 48167, USA',
    addressStreetAddress: '212 S Main St',
    addressLocality: 'Northville',
    addressRegion: 'MI',
    openingHours: { schema: ['Mo-Su 11:00-02:00'] },
};

const hilyard = {
    notificationMsg: 'Hilyard St Market',
    message: '',
    category: 'categories.storefront/shop',
    addressLocality: 'Eugene',
    addressRegion: 'OR',
};

describe('isPlaceholderSpaceMessage', () => {
    it('treats an empty message, the name again, or the address as no description', () => {
        expect(isPlaceholderSpaceMessage(lululemon)).toBe(true);
        expect(isPlaceholderSpaceMessage(wagonWheel)).toBe(true);
        expect(isPlaceholderSpaceMessage(hilyard)).toBe(true);
        expect(isPlaceholderSpaceMessage({ ...lululemon, message: '  LULULEMON ' })).toBe(true);
        expect(isPlaceholderSpaceMessage({ ...lululemon, message: '123 Main St, Naperville, IL 60540, USA' })).toBe(true);
    });

    it('keeps a message that says something', () => {
        expect(isPlaceholderSpaceMessage({
            ...lululemon,
            message: 'Technical athletic apparel for yoga, running and training, with free hemming.',
        })).toBe(false);
        expect(isPlaceholderSpaceMessage({
            ...wagonWheel,
            message: '212 S Main St has been home to the Wagon Wheel since 1950, serving burgers and live music every weekend.',
        })).toBe(false);
    });
});

describe('buildSpaceMetaDescription', () => {
    it('builds a sentence with category and location when the message is a placeholder', () => {
        expect(buildSpaceMetaDescription(lululemon, 'Lululemon', 'en-us'))
            .toBe('Lululemon is a shop at 123 Main St, Naperville, IL. See photos, reviews and directions on Therr.');
        expect(buildSpaceMetaDescription(wagonWheel, 'Wagon Wheel Lounge', 'en-us'))
            .toBe('Wagon Wheel Lounge is a bar at 212 S Main St, Northville, MI. See hours, photos and directions on Therr.');
        expect(buildSpaceMetaDescription(hilyard, 'Hilyard St Market', 'en-us'))
            .toBe('Hilyard St Market is a shop in Eugene, OR. See photos, reviews and directions on Therr.');
    });

    it('uses translated fixed text on /es and /fr pages', () => {
        expect(buildSpaceMetaDescription(wagonWheel, 'Wagon Wheel Lounge', 'es'))
            .toBe('Wagon Wheel Lounge es un bar en 212 S Main St, Northville, MI. Consulta el horario, fotos y cómo llegar en Therr.');
        expect(buildSpaceMetaDescription(lululemon, 'Lululemon', 'fr-ca'))
            .toBe('Lululemon est une boutique au 123 Main St, Naperville, IL. Photos, avis et itinéraire sur Therr.');
    });

    it('leaves the category out when it does not read as a noun', () => {
        expect(buildSpaceMetaDescription({ ...hilyard, category: 'categories.uncategorized' }, 'Hilyard St Market', 'en-us'))
            .toBe('Hilyard St Market is in Eugene, OR. See photos, reviews and directions on Therr.');
        expect(buildSpaceMetaDescription({ notificationMsg: 'Somewhere' }, 'Somewhere', 'en-us'))
            .toBe('Somewhere. See photos, reviews and directions on Therr.');
    });

    it('keeps a real message, prefixed with the name unless it already starts with it', () => {
        const message = 'Technical athletic apparel for yoga and running.';
        expect(buildSpaceMetaDescription({ ...lululemon, message }, 'Lululemon', 'en-us'))
            .toBe(`Lululemon - ${message}`);
        expect(buildSpaceMetaDescription({ ...lululemon, message: `Lululemon sells ${message}` }, 'Lululemon', 'en-us'))
            .toBe(`Lululemon sells ${message}`);
    });

    it('never exceeds the limit and never ends mid-word', () => {
        const longMessage = `${'Family-run Mexican restaurant serving tacos, enchiladas and margaritas. '.repeat(6)}\\nIt's an open patio.`;
        const description = buildSpaceMetaDescription({ ...lululemon, message: longMessage }, 'Lirios Restaurant', 'es');

        expect(description.length).toBeLessThanOrEqual(SPACE_META_DESCRIPTION_MAX_LENGTH);
        expect(description.endsWith('…')).toBe(true);
        const lastWord = description.slice(0, -1).split(' ').pop();
        expect(longMessage).toMatch(new RegExp(`\\b${lastWord}\\b`));
        expect(description).not.toContain('\\n');
    });
});

describe('truncateOnWordBoundary', () => {
    it('returns short text unchanged and collapses whitespace', () => {
        expect(truncateOnWordBoundary('  A  short\ndescription ')).toBe('A short description');
    });

    it('cuts on the last whole word and drops trailing punctuation', () => {
        expect(truncateOnWordBoundary('alpha beta, gamma delta', 18)).toBe('alpha beta, gamma…');
        expect(truncateOnWordBoundary('alpha beta, gamma delta', 16)).toBe('alpha beta…');
    });
});

describe('pruneEmptyJsonLdFields', () => {
    it('drops empty strings, empty arrays, nulls and nodes with only a @type', () => {
        expect(pruneEmptyJsonLdFields({
            '@type': 'Store',
            name: 'Lululemon',
            telephone: '',
            url: '',
            servesCuisine: '',
            image: undefined,
            priceRange: undefined,
            openingHours: [],
            review: [],
            address: {
                '@type': 'PostalAddress',
                streetAddress: '123 Main St',
                postalCode: '',
            },
            aggregateRating: { '@type': 'AggregateRating', ratingValue: null },
        })).toEqual({
            '@type': 'Store',
            name: 'Lululemon',
            address: {
                '@type': 'PostalAddress',
                streetAddress: '123 Main St',
            },
        });
    });

    it('keeps numbers, including zero, and non-empty arrays', () => {
        expect(pruneEmptyJsonLdFields({ ratingValue: 0, openingHours: ['Mo-Fr 09:00-17:00', ''] }))
            .toEqual({ ratingValue: 0, openingHours: ['Mo-Fr 09:00-17:00'] });
    });
});

describe('getPublishableHours', () => {
    it('publishes hours unless visitors report the space as permanently closed', () => {
        expect(getPublishableHours(wagonWheel)).toEqual(['Mo-Su 11:00-02:00']);
        expect(getPublishableHours({ ...wagonWheel, businessStatus: 'outdated' })).toEqual(['Mo-Su 11:00-02:00']);
        expect(getPublishableHours({ ...wagonWheel, businessStatus: 'closed' })).toEqual([]);
        expect(getPublishableHours(hilyard)).toEqual([]);
    });

    it('does not promise hours in the description of a closed space', () => {
        expect(buildSpaceMetaDescription({ ...wagonWheel, businessStatus: 'closed' }, wagonWheel.notificationMsg, 'en-us'))
            .not.toBe(buildSpaceMetaDescription(wagonWheel, wagonWheel.notificationMsg, 'en-us'));
    });
});
