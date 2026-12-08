import * as express from 'express';
import {
    createDirectMessage,
    getDirectMessageReactions,
    searchDirectMessages,
    searchMyDirectMessages,
    setDirectMessageReaction,
} from '../handlers/directMessages';

const router = express.Router();

// CREATE
router.post('/', createDirectMessage);

// READ
router.get('/', searchDirectMessages);
router.get('/me', searchMyDirectMessages);
// Internal only (websocket-service's reaction relay, #3352); the gateway does not route it.
router.get('/:directMessageId/reactions', getDirectMessageReactions);

// UPDATE
router.put('/:directMessageId/reaction', setDirectMessageReaction);

export default router;
