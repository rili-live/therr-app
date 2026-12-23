import * as express from 'express';
import activitiesRouter from './activitiesRouter';
import cityPulseRouter from './cityPulseRouter';
import eventsRouter from './eventsRouter';
import momentsRouter from './momentsRouter';
import spacesRouter from './spacesRouter';
import spaceMetricsRouter from './spaceMetricsRouter';
import spaceDisplayRequestsRouter from './spaceDisplayRequestsRouter';
import createMediaUrls from '../handlers/createMediaUrls';
import deleteTestAccountContent from '../handlers/deleteTestAccountContent';
import deleteUserData from '../handlers/deleteUserData';
import getReferencedMediaPaths from '../handlers/getReferencedMediaPaths';

const router = express.Router();

router.delete('/delete-user-data', deleteUserData);
router.delete('/test-account-content', deleteTestAccountContent);

router.post('/media/signed-urls', createMediaUrls);
router.post('/media/referenced-paths', getReferencedMediaPaths);

router.use('/activities', activitiesRouter);
router.use('/cities', cityPulseRouter);
router.use('/events', eventsRouter);
router.use('/moments', momentsRouter);
router.use('/spaces', spacesRouter);
router.use('/space-metrics', spaceMetricsRouter);
router.use('/space-display-requests', spaceDisplayRequestsRouter);

export default router;
