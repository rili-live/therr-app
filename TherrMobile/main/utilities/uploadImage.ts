import RNFB from 'react-native-blob-util';
import { signImageUrl } from './content';

export interface IImageToUpload {
    path?: string;
    mime?: string;
    size?: number;
}

/**
 * Signs a write URL and PUTs the photo to it. Resolves with the sign response's data; `path` is
 * what a record stores. Rejects when the photo was not stored, so a caller never saves a path to a
 * file that doesn't exist.
 *
 * Use this for every photo upload, because two failures look like success:
 * - react-native-blob-util resolves on any HTTP response, a 403 for an expired signature included.
 * - Offline, the interceptor answers the signing request with an empty body instead of an error.
 *
 * @param filename path in the bucket, without the extension, which comes from the photo
 */
const uploadImage = (
    isPublic: boolean,
    filename: string,
    image: IImageToUpload,
): Promise<{ path: string, [key: string]: any }> => {
    // Anchored to the end: the folders of an Android path have dots of their own (com.therr.mobile)
    const fileExtension = image?.path?.match(/\.([a-z0-9]+)$/i)?.[1] || 'jpeg';

    return signImageUrl(isPublic, {
        action: 'write',
        filename: `${filename}.${fileExtension}`,
    }).then((response: any) => {
        const signedUrl = response?.data?.url && response.data.url[0];
        if (!signedUrl || !response.data.path) {
            return Promise.reject({ code: 'E_NO_SIGNED_URL' });
        }

        // TODO: Abstract and add nudity filter sightengine.com
        return RNFB.fetch(
            'PUT',
            signedUrl,
            {
                'Content-Type': image.mime || 'image/jpeg',
                'Content-Length': String(image.size || ''),
                'Content-Disposition': 'inline',
            },
            RNFB.wrap(`${image.path}`),
        ).then((uploadResponse: any) => {
            // The library reports the status before it resolves. Were it ever missing, a photo that was
            // stored must not be refused, so only a status that says no is a failure.
            const status = uploadResponse?.info?.()?.status;
            if (status && (status < 200 || status >= 300)) {
                return Promise.reject({ code: `HTTP_${status}`, status });
            }

            return response.data;
        });
    });
};

export default uploadImage;
