import * as express from 'express';
import {
    createForumMessage,
    searchForumMessages,
} from '../handlers/forumMessages';
import { reportForumMessage } from '../handlers/messageReports';

const router = express.Router();

// CREATE
router.post('/', createForumMessage);
router.post('/:forumMessageId/report', reportForumMessage);

// READ
router.get('/:forumId', searchForumMessages);

export default router;
