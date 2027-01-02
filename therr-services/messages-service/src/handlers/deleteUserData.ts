import handleHttpError from '../utilities/handleHttpError';
import Store from '../store';
import { SUPER_ADMIN_ID } from '../constants';

// DELETE
/**
 * When a user is deleted, this endpoint is requested to delete all user related data.
 *
 * Direct messages (and the reactions on them), the reactions the user left on other people's
 * direct messages, the user's own forum messages, their group read state and the group reports
 * they filed are removed outright. Forums they created are reassigned to the super admin instead,
 * so the other members' conversations survive — the same trade-off maps-service makes for spaces.
 *
 * Forum messages are deleted before the forums are reassigned so that a failure part-way
 * leaves orphaned ownership rather than orphaned message content; a retry is safe either
 * way, since both operations are idempotent once the rows are gone.
 */
const deleteUserData = (req, res) => {
    const userId = req.headers['x-userid'];

    if (!userId) {
        return handleHttpError({ res, message: 'Unauthorized', statusCode: 401 });
    }

    return Store.directMessages.deleteByUserId(userId)
        .then((directMessages) => Store.forumMessages.deleteByUserId(userId)
            .then((forumMessages) => Store.forums.reassignByAuthorId(userId, SUPER_ADMIN_ID)
                .then((forums) => Promise.all([
                    Store.forumReadStates.deleteByUserId(userId),
                    Store.forumReports.deleteByUserId(userId),
                    Store.directMessageReactions.deleteByUserId(userId),
                    Store.messageReports.deleteByUserId(userId),
                ]).then(([forumReadStates, forumReports, directMessageReactions, messageReports]) => res.status(202).send({
                    directMessages,
                    directMessageReactions,
                    forumMessages,
                    forums,
                    forumReadStates,
                    forumReports,
                    messageReports,
                })))))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:MESSAGES_ROUTES:ERROR' }));
};

export default deleteUserData;
