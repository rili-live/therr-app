/**
 * @jest-environment jsdom
 */
import getThoughtMediaUri, { getThoughtMedia } from '../getThoughtMediaUri';

jest.mock('../getUserContentUri', () => ({
    __esModule: true,
    default: (media: any) => `https://public.example.com/${media.path}`,
}));

const PRIVATE = { path: 'author-1/content/goal.jpg', type: 'user-image-private' };
const PUBLIC = { path: 'author-1/content/post.jpg', type: 'user-image-public' };

describe('getThoughtMediaUri', () => {
    it('builds the URL of a public image from its path', () => {
        expect(getThoughtMediaUri({ media: [PUBLIC] })).toBe(`https://public.example.com/${PUBLIC.path}`);
    });

    it('never points a private image at the public endpoint', () => {
        expect(getThoughtMediaUri({ media: [PRIVATE] })).toBeNull();
        expect(getThoughtMediaUri({ media: [PRIVATE] }, 400, 400, {})).toBeNull();
    });

    it('uses the URL the server returned for a private image', () => {
        expect(getThoughtMediaUri({ media: [PRIVATE] }, 400, 400, { [PRIVATE.path]: 'https://signed' })).toBe('https://signed');
    });

    it('returns nothing for a thought without a renderable image', () => {
        expect(getThoughtMediaUri(null)).toBeNull();
        expect(getThoughtMediaUri({ media: {} })).toBeNull();
        expect(getThoughtMedia({ medias: [{ path: 'a/b.mp4', type: 'video' }] })).toBeUndefined();
    });
});
