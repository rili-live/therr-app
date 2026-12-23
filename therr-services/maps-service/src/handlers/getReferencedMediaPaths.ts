import handleHttpError from '../utilities/handleHttpError';
import Store from '../store';

export const MAX_PATHS_PER_REQUEST = 100;

// POST
/**
 * Internal-only (not proxied by the gateway). Which of these storage paths does a moment, space or event
 * still use? Asked by users-service when an account is deleted, which keeps every path returned
 * here and deletes the rest.
 *
 * The caller deletes what is absent from the answer, so a batch this handler cannot answer in
 * full is refused rather than answered in part.
 */
const getReferencedMediaPaths = (req, res) => {
    const paths = req.body?.paths;

    if (!Array.isArray(paths) || paths.length > MAX_PATHS_PER_REQUEST
        || paths.some((path) => typeof path !== 'string' || !path)) {
        return handleHttpError({
            res,
            message: `paths must be an array of at most ${MAX_PATHS_PER_REQUEST} non-empty strings`,
            statusCode: 400,
        });
    }

    return Store.contentMedia.getReferencedPathsForDeletion(paths)
        .then((referenced) => res.status(200).send({ paths: referenced }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:MEDIA_ROUTES:ERROR' }));
};

export default getReferencedMediaPaths;
