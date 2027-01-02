import * as express from 'express';
import {
    createUser,
    getMe,
    getUser,
    getUserByPhoneNumber,
    getUserByUserName,
    getUsers,
    findUsers,
    searchUsers,
    searchUserPairings,
    updateUser,
    updatePhoneVerification,
    updateUserCoins,
    blockUser,
    unblockUser,
    getBlockedUsers,
    reportUser,
    updateUserPassword,
    deleteUser,
    createOneTimePassword,
    verifyUserAccount,
    resendVerification,
    requestSpace,
    approveSpaceRequest,
    updateLastKnownLocation,
    clearUserDeviceToken,
    contentReported,
    getUserPushDiagnostics,
    sendUserPushDiagnosticsTest,
} from '../handlers/users';
import getMentionSuggestions from '../handlers/mentionSuggestions';
import { getInviteByToken } from '../handlers/userConnections';

const router = express.Router();

// CREATE
router.post('/', createUser);

// READ
router.get('/me', getMe);
// PUBLIC: resolve a magic invite-link token to pre-fill signup data
router.get('/invites/:token', getInviteByToken);
// Push-delivery diagnostics (SUPER_ADMIN at the gateway).
// See docs/PUSH_NOTIFICATIONS_DEBUGGING.md.
router.get('/:id/push-diagnostics', getUserPushDiagnostics);
router.post('/:id/push-diagnostics/send-test', sendUserPushDiagnosticsTest);
// People to suggest after `@`. Has to stay above `/:id`.
router.get('/mention-suggestions', getMentionSuggestions);
// The people the caller has blocked. Above `/:id` too.
router.get('/blocked', getBlockedUsers);
router.get('/:id', getUser);
router.get('/', getUsers);
router.get('/by-phone/:phoneNumber', getUserByPhoneNumber);
router.get('/by-username/:userName', getUserByUserName);
router.post('/find', findUsers);
router.post('/search', searchUsers);
router.post('/search-pairings', searchUserPairings);

// UPDATE
router.put('/change-password', updateUserPassword);
router.put('/:id', updateUser);
router.put('/:id/location', updateLastKnownLocation);
router.put('/:id/verify-phone', updatePhoneVerification); // apply phone verified access level
router.put('/:id/block', blockUser);
router.put('/:id/unblock', unblockUser);
router.put('/:id/report', reportUser);
router.put('/:id/coins', updateUserCoins);

// DELETE
router.delete('/:id', deleteUser);

// Service-to-service only: clear a user's FCM device token after FCM reports it invalid
router.post('/internal/clear-device-token', clearUserDeviceToken);

// Service-to-service only: a message or post was reported. Records it and emails the admins
router.post('/internal/content-reported', contentReported);

// OTHER
router.post('/forgot-password', createOneTimePassword);
router.post('/verify/resend', resendVerification);
router.post('/verify/:token', verifyUserAccount);
router.post('/request-space', requestSpace);
router.post('/request-space/:spaceId', requestSpace);
router.post('/request-approve/:spaceId', approveSpaceRequest);

export default router;
