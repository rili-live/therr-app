import { FilePaths } from 'therr-js-utilities/constants';
import uploadImage from './uploadImage';

export interface ISelectedProofImage {
    path: string;
    mime: string;
    size: number;
}

export interface IUploadedProofMedia {
    path: string;
    type: 'image';
    fileSizeBytes?: number;
}

/**
 * Upload a check-in proof photo to the private bucket and return the stored path in the shape
 * `POST /habits/checkins` expects under `proofMedias`.
 *
 * Extracted from the Dashboard and HabitDetail screens, which carried byte-identical copies,
 * so the check-in detail screen is the only caller of each entry point rather than a third
 * copy. The path is private — promoting a proof to a public post is a separate, moderated
 * copy (see the users-service SHARE handler).
 *
 * Rejects when storage did not keep the photo, so a check-in is never saved with a broken one.
 */
const uploadCheckinProofImage = (
    habitGoalId: string,
    image: ISelectedProofImage,
): Promise<IUploadedProofMedia> => uploadImage(
    false,
    `${FilePaths.CONTENT}/habits_proof_${habitGoalId}_${Date.now()}`,
    image,
).then(({ path }) => ({
    path,
    type: 'image' as const,
    fileSizeBytes: image.size,
}));

export default uploadCheckinProofImage;
