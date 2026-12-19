import * as express from 'express';
import {
    getSubscriptionSettings,
    createFeedback,
    createSubscriber,
    createIosInterestClick,
    updateSubscriptions,
} from '../handlers/subscribers';

const router = express.Router();

// READ
router.get('/preferences', getSubscriptionSettings);

// CREATE
router.post('/signup', createSubscriber);

router.post('/ios-interest', createIosInterestClick);

router.post('/send-feedback', createFeedback);

router.post('/unsubscribe', updateSubscriptions);

export default router;
