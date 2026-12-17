/**
 * Whether a media URL can be used as a space page's `og:image` and JSON-LD `image`.
 *
 * Matched on the stored file's extension, because a space's media can also be a video.
 * `.webp` counts: the stored file is WebP, but ImageKit's `f-auto` (see `getUserContentUri`)
 * serves JPEG to link-preview crawlers. Leaving it out put the Therr logo on places that
 * have a photo, the Los Angeles County Museum of Art among them (#3531).
 */
const isShareableImageUri = (uri?: string | null): boolean => !!uri && /\.(jpe?g|png|webp)(\?|$)/i.test(uri);

export default isShareableImageUri;
