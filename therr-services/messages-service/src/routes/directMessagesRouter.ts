import * as express from 'express';
import {
    createDirectMessage,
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

// UPDATE
router.put('/:directMessageId/reaction', setDirectMessageReaction);

export default router;
