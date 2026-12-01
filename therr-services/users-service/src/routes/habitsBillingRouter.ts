import * as express from 'express';
import handlePlayBillingNotification from '../handlers/habitsBilling';

const router = express.Router();

// Google Play Real-Time Developer Notifications, pushed by Pub/Sub. Authenticated
// by the push's OIDC token inside the handler, not by a Therr session.
router.post('/rtdn', handlePlayBillingNotification);

export default router;
