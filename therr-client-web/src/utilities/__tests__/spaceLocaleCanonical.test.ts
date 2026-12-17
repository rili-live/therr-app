/**
 * @jest-environment jsdom
 */
import { resolveSpaceCanonicalPath, spaceHasLocalizedContent } from '../spaceLocaleCanonical';

const SPACE_PATH = '/spaces/276ad30f-26f7-4797-bfd3-126177ffd961/lirios-restaurant-irving-tx';

// What getLocaleVars builds in server-client.tsx for each URL locale.
const localeVarsFor = (localePrefix: string) => ({
    canonicalPath: `${localePrefix}${SPACE_PATH}`,
    hreflangEn: SPACE_PATH,
});

describe('resolveSpaceCanonicalPath', () => {
    it('keeps the English space page self-canonical', () => {
        expect(resolveSpaceCanonicalPath('en-us', localeVarsFor(''))).toBe(SPACE_PATH);
    });

    it('treats a request with no URL locale as English', () => {
        expect(resolveSpaceCanonicalPath(undefined, localeVarsFor(''))).toBe(SPACE_PATH);
    });

    it('points the /es space page at the English URL', () => {
        // The page that started #3531: a Spanish URL serving English text, self-canonical.
        expect(resolveSpaceCanonicalPath('es', localeVarsFor('/es'))).toBe(SPACE_PATH);
    });

    it('points the /fr space page at the English URL', () => {
        expect(resolveSpaceCanonicalPath('fr-ca', localeVarsFor('/fr'))).toBe(SPACE_PATH);
    });
});

describe('spaceHasLocalizedContent', () => {
    it('is true only for English until space text is localized', () => {
        expect(spaceHasLocalizedContent('en-us')).toBe(true);
        expect(spaceHasLocalizedContent('es')).toBe(false);
        expect(spaceHasLocalizedContent('fr-ca')).toBe(false);
    });
});
