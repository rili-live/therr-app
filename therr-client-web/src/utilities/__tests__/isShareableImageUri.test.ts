/**
 * @jest-environment jsdom
 */
import isShareableImageUri from '../isShareableImageUri';

const TRANSFORM = '?tr=h-600,w-600,f-auto,q-85,c-at_least';

describe('isShareableImageUri', () => {
    it.each(['jpg', 'jpeg', 'png', 'webp', 'JPG'])('accepts a .%s photo with ImageKit transforms', (extension) => {
        expect(isShareableImageUri(`https://ik.imagekit.io/x/space.${extension}${TRANSFORM}`)).toBe(true);
    });

    it('accepts a URL with no query string', () => {
        expect(isShareableImageUri('https://ik.imagekit.io/x/space.webp')).toBe(true);
    });

    it('rejects a video', () => {
        expect(isShareableImageUri(`https://ik.imagekit.io/x/space.mp4${TRANSFORM}`)).toBe(false);
    });

    it('rejects a missing URL', () => {
        expect(isShareableImageUri(undefined)).toBe(false);
        expect(isShareableImageUri('')).toBe(false);
    });
});
