import * as express from 'express';
import {
    createDirectMessage,
    getDirectMessageReactions,
    searchDirectMessages,
    searchMyDirectMessages,
    setDirectMessageReaction,
} from '../handlers/directMessages';
import { reportDirectMessage } from '../handlers/messageReports';

const router = express.Router();

// CREATE
router.post('/', createDirectMessage);
router.post('/:directMessageId/report', reportDirectMessage);

// READ
router.get('/', searchDirectMessages);
router.get('/me', searchMyDirectMessages);
// Internal only (websocket-service's reaction relay, #3352); the gateway does not route it.
router.get('/:directMessageId/reactions', getDirectMessageReactions);

// UPDATE
router.put('/:directMessageId/reaction', setDirectMessageReaction);

export default router;
