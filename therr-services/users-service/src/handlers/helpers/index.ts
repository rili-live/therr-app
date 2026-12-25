import axios from 'axios';
import client from 'https';
import path from 'path';
import logSpan from 'therr-js-utilities/log-or-update-span';
import handleHttpError from '../../utilities/handleHttpError';
import { storage } from '../../api/aws';
import getBucket from '../../utilities/getBucket';

// TODO: Improve
const getStorageFilepath = (filename, {
    requestId,
    userId,
}) => {
    const parsedFileName = path.parse(filename);
    const directory = parsedFileName.dir ? `${parsedFileName.dir}/` : '';

    return `${userId}/${directory}${parsedFileName.name}_${requestId}${parsedFileName.ext}`;
};

const fetchSignedUrl = ({
    userId,
    requestId,
}, {
    action,
    filename,
    bucket,
}) => {
    const options: any = {
        version: 'v4',
        action,
        expires: Date.now() + 10 * 60 * 1000, // 10 minutes
    };

    const filePath = getStorageFilepath(filename, {
        requestId,
        userId,
    });

    return storage
        .bucket(bucket)
        .file(filePath)
        .getSignedUrl(options)
        .then((url) => [url, filePath]);
};

const getSignedUrlResponse = (req, res, bucket) => {
    const requestId = req.headers['x-requestid'];
    const userId = req.headers['x-userid'];

    const {
        action,
        filename,
    } = req.query;

    fetchSignedUrl({
        userId,
        requestId,
    }, {
        action,
        filename,
        bucket,
    })
        .then(([url, filePath]) => res.status(201).send({
            url,
            path: `${filePath}`,
        }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:MOMENTS_ROUTES:ERROR' }));
};

/**
 * - `safe` / `unsafe`: the content check ran and answered.
 * - `unchecked`: it could not run or gave no verdict (signing failed, no bucket, vendor outage).
 *   Never treat it as safe, and never record it against the person who uploaded the media.
 */
export type MediaSafety = 'safe' | 'unsafe' | 'unchecked';

const checkMediaSafety = (media: { type: string, path: string }[]): Promise<MediaSafety> => {
    const startTime = Date.now();
    // TODO: Fine tune and test with various types of content
    if (media?.length) {
        const bucket = getBucket(media[0].type);
        const imageExpireTime = Date.now() + 60 * 5 * 1000; // 5 minutes
        if (bucket) {
            const signingPromises: Promise<any>[] = [];
            media.forEach((item) => signingPromises.push(
                storage
                    .bucket(bucket)
                    .file(item.path)
                    .getSignedUrl({
                        version: 'v4',
                        action: 'read',
                        expires: imageExpireTime,
                    }),
            ));

            return Promise.all(signingPromises).then((responses) => {
                const urls = responses.map((response) => response[0]);
                const sightenginePromises: Promise<any>[] = [];
                urls.forEach((url) => sightenginePromises.push(
                    axios.get('https://api.sightengine.com/1.0/check-workflow.json', {
                        params: {
                            url,
                            // models: 'nudity,wad,offensive,gore',
                            workflow: 'wfl_c7JoaqX7OFJtnjIpuS3P3',
                            api_user: process.env.SIGHTENGINE_API_KEY || '',
                            api_secret: process.env.SIGHTENGINE_API_SECRET || '',
                        },
                    }),
                ));

                return Promise.all(sightenginePromises).then((sightEnginResponses) => {
                    const actions = sightEnginResponses.map((response) => response?.data?.summary?.action);
                    let safety: MediaSafety = 'safe';
                    if (actions.some((action) => action && action !== 'accept')) {
                        safety = 'unsafe';
                    } else if (actions.some((action) => !action)) {
                        safety = 'unchecked';
                    }
                    logSpan({
                        level: 'info',
                        messageOrigin: 'API_SERVER',
                        messages: ['sightengine metrics'],
                        traceArgs: {
                            'sightengine.durationMs': Date.now() - startTime,
                            'sightengine.safety': safety,
                        },
                    });
                    // After the metrics log: both write to the same span, and the last one wins.
                    if (safety === 'unchecked') {
                        const unanswered = sightEnginResponses.find((response) => !response?.data?.summary?.action);
                        logSpan({
                            level: 'error',
                            messageOrigin: 'API_SERVER',
                            messages: ['sightengine gave no verdict'],
                            traceArgs: {
                                'sightengine.status': unanswered?.data?.status,
                                'error.message': unanswered?.data?.error?.message,
                            },
                        });
                    }
                    return safety;
                });
            }).catch((err) => {
                // TODO: Send email to admin
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['sightengine error'],
                    traceArgs: {
                        'error.message': err?.message,
                        'error.response': err?.response?.data,
                    },
                });

                return 'unchecked' as MediaSafety;
            });
        }

        // Media to moderate, but no bucket to sign it from — `getBucket` returns the
        // BUCKET_PUBLIC_USER_DATA / BUCKET_PRIVATE_USER_DATA env var, so this is an
        // unset or misspelled variable, not a content decision. Returning true here
        // silently auto-approved every image: no signed URL, no Sightengine call, no
        // log line, although the callers (utilities/moderateProofs and the check-in public
        // share in handlers/habitCheckins) rely on it failing closed. `unchecked` is never
        // treated as safe, and the log says why.
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Cannot moderate media: no bucket resolved for media type; failing closed'],
            traceArgs: {
                'media.type': media[0].type,
                'media.count': media.length,
            },
        });

        return Promise.resolve('unchecked');
    }

    // No media supplied — nothing to moderate, so nothing to reject.
    return Promise.resolve('safe');
};

/** The yes/no gate for publishing media. Fails closed: media that could not be checked is refused. */
const checkIsMediaSafeForWork = (media: { type: string, path: string }[]): Promise<boolean> => checkMediaSafety(media)
    .then((safety) => safety === 'safe');

const streamUploadFile = (fileUrl, filename, {
    requestId,
    userId,
}): Promise<string> => {
    const storageBucket = storage.bucket(process.env.BUCKET_PUBLIC_USER_DATA || '');
    const storageFilePath = getStorageFilepath(filename, {
        requestId,
        userId,
    });
    const storageFile = storageBucket.file(storageFilePath);

    return new Promise((resolve, reject) => {
        const request = client.get(fileUrl, (res) => {
            if (res.statusCode === 200) {
                res.pipe(storageFile.createWriteStream())
                    .on('error', (err) => {
                        reject(err);
                    })
                    .on('finish', () => resolve(storageFilePath));
            } else {
                // Consume response data to free up memory
                res.resume();
                return reject(new Error(`Request to get image failed with a status code: ${res.statusCode}`));
            }
        });

        request.on('error', (err) => reject(new Error(`Error while trying to get image: ${err}`)));
    });
};

export {
    fetchSignedUrl,
    checkIsMediaSafeForWork,
    checkMediaSafety,
    getSignedUrlResponse,
    streamUploadFile,
};
