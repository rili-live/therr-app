import * as express from 'express';
import {
    getUserHabits,
    getSoloEligibility,
    createUserHabit,
    archiveUserHabit,
    restoreUserHabit,
    continueSoloHabit,
    pauseUserHabit,
    resumeUserHabit,
    updateUserHabitNotificationPreferences,
    markSoloGraceInviteShared,
} from '../handlers/userHabits';

const router = express.Router();

// READ
// Literal before any `:id` sibling — Express matches in registration order, and
// the gateway asserts the same ordering at boot.
router.get('/eligibility', getSoloEligibility);
router.get('/', getUserHabits);

// CREATE
router.post('/', createUserHabit);

// UPDATE
router.put('/:id/archive', archiveUserHabit);
router.put('/:id/restore', restoreUserHabit);
// "Stop waiting on the invite — keep this habit alone." Distinct from restore:
// it also abandons the outstanding pact and enforces the solo-unlock gate.
router.put('/:id/continue-solo', continueSoloHabit);
// Pause / resume. A paused habit asks nothing of the user — no streak loss, no freezes, no
// reminders — until they resume or check in. See utilities/habitPause.ts.
router.put('/:id/pause', pauseUserHabit);
router.put('/:id/resume', resumeUserHabit);
// Per-habit notification switches. A partial body — only the categories present
// are written.
router.put('/:id/notification-preferences', updateUserHabitNotificationPreferences);
// The user shared their invite link from this solo-grace habit; counts as one invite for the
// grace (#3267).
router.post('/:id/invite-shared', markSoloGraceInviteShared);

export default router;
