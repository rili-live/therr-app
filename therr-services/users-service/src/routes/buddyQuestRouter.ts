import * as express from 'express';
import { completeBuddyQuest } from '../handlers/buddyQuest';

const router = express.Router();

// UPDATE — a won game of Buddy Quest; pays one bonus point per local day. See handlers/buddyQuest.ts.
router.post('/me/completed', completeBuddyQuest);

export default router;
