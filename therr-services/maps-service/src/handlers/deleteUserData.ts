import handleHttpError from '../utilities/handleHttpError';
import Store from '../store';
import { SUPER_ADMIN_ID } from '../constants';

// DELETE
/**
 * When a user is deleted, this endpoint is requested to delete all user related data.
 *
 * Moments and events are deleted. Spaces are reassigned to the super admin instead, because a
 * space is a shared place that carries other people's moments. Uploaded files are not touched
 * here: users-service removes them afterwards, and keeps the ones a surviving row still uses.
 */
const deleteUserData = (req, res) => {
    const userId = req.headers['x-userid'];

    if (!userId) {
        return handleHttpError({ res, message: 'Unauthorized', statusCode: 401 });
    }

    // TODO: RSERV-52 | Consider archiving only, and delete/archive associated reactions from reactions-service
    // We must delete moments first since they may be associated to a space and have NO cascade on delete (this is intentional)
    return Store.moments.delete(userId)
        .then((moments) => Store.events.delete(userId)
            .then((events) => Store.spaces.reassign(userId, SUPER_ADMIN_ID)
                .then((spaces) => res.status(202).send({ moments, events, spaces }))))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:MOMENTS_ROUTES:ERROR' }));
};

export default deleteUserData;
