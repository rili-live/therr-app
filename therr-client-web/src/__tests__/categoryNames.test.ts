/**
 * @jest-environment jsdom
 */
import { Categories } from 'therr-js-utilities/constants';
import translator from '../services/translator';

// The names are looked up by slug at runtime, so a category added to CategorySlugMap without one would
// put the raw key path in the page title. The translator returns the key when it finds nothing.
describe('directory category names', () => {
    const slugs = Object.values(Categories.CategorySlugMap);

    it.each(['en-us', 'es', 'fr-ca'])('names every category in %s', (locale) => {
        const unnamed = slugs.filter((slug) => {
            const key = `pages.spaces.categoryNames.${slug}`;
            const name = translator(locale, key);
            return !name || name === key;
        });

        expect(unnamed).toEqual([]);
    });
});
