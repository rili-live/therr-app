import { isTestAccount } from 'therr-js-utilities/http';
import handleHttpError from '../utilities/handleHttpError';
import Store from '../store';

// DELETE
/**
 * Internal-only (not proxied by the gateway). Called by users-service's test account cleanup
 * worker for each store-review / QA account (AccessLevels.TEST_ACCOUNT): deletes its reactions
 * (likes, ratings, bookmarks, views) last touched before `createdBefore`, so they stop counting on
 * real users' content.
 *
 * Refuses unless the forwarded access levels mark the user as a test account, so a
 * mis-addressed call can never reach a real user's reactions.
 */
const deleteTestAccountContent = (req, res) => {
    const userId = req.headers['x-userid'];
    const createdBefore = new Date(req.body?.createdBefore);

    if (!userId || !isTestAccount(req.headers)) {
        return handleHttpError({ res, message: 'Forbidden', statusCode: 403 });
    }

    if (Number.isNaN(createdBefore.getTime())) {
        return handleHttpError({ res, message: 'createdBefore must be a date', statusCode: 400 });
    }

    return Promise.all([
        Store.momentReactions.deleteTestAccountContent(userId, createdBefore),
        Store.spaceReactions.deleteTestAccountContent(userId, createdBefore),
        Store.eventReactions.deleteTestAccountContent(userId, createdBefore),
        Store.thoughtReactions.deleteTestAccountContent(userId, createdBefore),
    ])
        .then(([momentReactions, spaceReactions, eventReactions, thoughtReactions]) => res.status(202).send({
            momentReactions: { deleted: momentReactions },
            spaceReactions: { deleted: spaceReactions },
            eventReactions: { deleted: eventReactions },
            thoughtReactions: { deleted: thoughtReactions },
        }))
        .catch((err) => handleHttpError({ err, res, message: 'SQL:TEST_ACCOUNT_CONTENT:ERROR' }));
};

export default deleteTestAccountContent;
