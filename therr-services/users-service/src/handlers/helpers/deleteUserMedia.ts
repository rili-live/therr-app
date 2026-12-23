import { internalRestRequest, InternalConfigHeaders } from 'therr-js-utilities/internal-rest-request';
import logSpan from 'therr-js-utilities/log-or-update-span';
import globalConfig from '../../../../../global-config';
import { storage } from '../../api/aws';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The referenced-paths endpoints refuse a larger batch rather than answer it in part. */
const REFERENCE_CHECK_BATCH_SIZE = 100;
const DELETE_BATCH_SIZE = 25;

export interface IDeleteUserMediaResult {
    deleted: number;
    kept: number;
    failed: number;
}

/**
 * The storage prefix holding everything a user uploaded, or null when the id is not a UUID.
 *
 * An empty prefix matches the whole bucket, and a partial id matches other people's folders, so
 * anything but a full UUID followed by the separator must never reach storage.
 */
export const getUserMediaPrefix = (userId: unknown): string | null => (
    typeof userId === 'string' && UUID_PATTERN.test(userId) ? `${userId}/` : null
);

const toBatches = <T>(items: T[], size: number): T[][] => {
    const batches: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
        batches.push(items.slice(i, i + size));
    }
    return batches;
};

/**
 * The id is in the message, not only in `traceArgs`: this runs after the response is sent, so the
 * request's span has usually ended and drops its attributes. The printed line is what survives.
 */
const logFailure = (message: string, userId: unknown, err: any, traceArgs: Record<string, any> = {}) => logSpan({
    level: 'error',
    messageOrigin: 'API_SERVER',
    messages: [`${message} (deleted user: ${userId})`],
    traceArgs: {
        'error.message': err?.message,
        'error.origin': 'deleteUserMedia',
        'user.deletedId': userId,
        ...traceArgs,
    },
});

/**
 * The paths that content outliving the account still shows: spaces (maps-service) and groups
 * (messages-service). Throws unless every service answers for every path.
 */
const getPathsInUse = async (headers: InternalConfigHeaders, paths: string[]): Promise<Set<string>> => {
    const config = globalConfig[process.env.NODE_ENV];
    const urls = [config.baseMapsServiceRoute, config.baseMessagesServiceRoute]
        .map((baseRoute) => `${baseRoute}/media/referenced-paths`);
    const inUse = new Set<string>();

    // One batch at a time: an account with thousands of files must not flood either service.
    // eslint-disable-next-line no-restricted-syntax
    for (const batch of toBatches(paths, REFERENCE_CHECK_BATCH_SIZE)) {
        // eslint-disable-next-line no-await-in-loop
        const responses = await Promise.all(urls.map((url) => internalRestRequest({ headers }, {
            method: 'post',
            url,
            data: { paths: batch },
        })));

        responses.forEach((response, index) => {
            if (!Array.isArray(response?.data?.paths)) {
                throw new Error(`Unexpected response from ${urls[index]}`);
            }
            response.data.paths.forEach((path: string) => inUse.add(path));
        });
    }

    return inUse;
};

/**
 * Deletes what a deleted account uploaded, from the public and the private bucket.
 *
 * Every upload is named `<userId>/...`, so listing that prefix finds all of it. Spaces and groups
 * outlive the account (they move to the super admin), and spaces also carry photos added by people
 * who never owned them, so a file any surviving row still uses is kept. Decided on #3603.
 *
 * Must run after `requestToDeleteUserData`: until the person's own moments and events are gone,
 * their photos still count as in use. If one of those deletes failed, its photos are kept.
 *
 * Never rejects. When it cannot tell which files are in use it deletes none, and every failure is
 * logged with the user id, since the row in main.users is gone and nothing can be re-derived.
 */
const deleteUserMedia = async (headers: InternalConfigHeaders): Promise<IDeleteUserMediaResult> => {
    const userId = headers['x-userid'];
    const result: IDeleteUserMediaResult = { deleted: 0, kept: 0, failed: 0 };
    const prefix = getUserMediaPrefix(userId);

    if (!prefix) {
        logFailure('Refused to delete user media: the user id is not a UUID', userId, undefined);
        return result;
    }

    try {
        const bucketNames = [process.env.BUCKET_PUBLIC_USER_DATA, process.env.BUCKET_PRIVATE_USER_DATA];
        const listings = await Promise.allSettled(bucketNames.map(async (bucketName) => {
            if (!bucketName) {
                throw new Error('Bucket name is not configured');
            }
            const [files] = await storage.bucket(bucketName).getFiles({ prefix });
            // The prefix already limits the listing. Checked again because the next step deletes.
            return files.filter((file) => file.name.startsWith(prefix));
        }));

        const files = listings.flatMap((listing, index) => {
            if (listing.status === 'fulfilled') {
                return listing.value;
            }
            logFailure('Failed to list user media', userId, listing.reason, {
                'storage.bucket': bucketNames[index] || (index === 0 ? 'public (unset)' : 'private (unset)'),
            });
            return [];
        });

        if (!files.length) {
            return result;
        }

        const pathsInUse = await getPathsInUse(headers, [...new Set(files.map((file) => file.name))]);
        const unusedFiles = files.filter((file) => !pathsInUse.has(file.name));
        result.kept = files.length - unusedFiles.length;

        const errors: any[] = [];
        // eslint-disable-next-line no-restricted-syntax
        for (const batch of toBatches(unusedFiles, DELETE_BATCH_SIZE)) {
            // eslint-disable-next-line no-await-in-loop
            const outcomes = await Promise.allSettled(batch.map((file) => file.delete({ ignoreNotFound: true })));
            const batchErrors = outcomes.flatMap((outcome) => (outcome.status === 'rejected' ? [outcome.reason] : []));
            errors.push(...batchErrors);
            result.failed += batchErrors.length;
            result.deleted += outcomes.length - batchErrors.length;
        }

        // One line for the batch: a missing permission or a bucket retention policy fails every file.
        if (result.failed) {
            logFailure('Failed to delete user media', userId, errors[0], {
                'media.failedCount': result.failed,
                'media.deletedCount': result.deleted,
                'media.keptCount': result.kept,
            });
        }
    } catch (err) {
        logFailure('Failed to delete user media', userId, err, {
            'media.deletedCount': result.deleted,
        });
    }

    return result;
};

export default deleteUserMedia;
