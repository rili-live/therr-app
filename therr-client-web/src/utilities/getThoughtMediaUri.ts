import { Content } from 'therr-js-utilities/constants';
import getUserContentUri from './getUserContentUri';

/**
 * The attached image a thought should show, if it has one.
 *
 * Reads `media` (normalized to an array by `ThoughtsStore` on every read path) and falls
 * back to the raw `medias` column shape. Only the first image is used — the composer
 * attaches one.
 */
export const getThoughtMedia = (thought: any): { path: string; type: string } | undefined => {
    const medias = thought?.media || thought?.medias;

    if (!Array.isArray(medias)) {
        return undefined;
    }

    return medias.find((m) => m?.path
        && (m?.type === Content.mediaTypes.USER_IMAGE_PUBLIC || m?.type === Content.mediaTypes.USER_IMAGE_PRIVATE));
};

/**
 * The display URL for a thought's image.
 *
 * A public image has a URL built from its path. A private one only has the URL the server
 * returned for it, looked up in `privateMediaUrls` (`state.content.media`); until that arrives
 * this returns null rather than a URL that would load as a broken image. Components should use
 * `useThoughtMediaUri`, which also requests the URL.
 */
const getThoughtMediaUri = (
    thought: any,
    height?: number,
    width?: number,
    privateMediaUrls?: Record<string, string>,
): string | null => {
    const media = getThoughtMedia(thought);

    if (!media) {
        return null;
    }

    return media.type === Content.mediaTypes.USER_IMAGE_PRIVATE
        ? privateMediaUrls?.[media.path] || null
        : getUserContentUri(media, height, width);
};

export default getThoughtMediaUri;
