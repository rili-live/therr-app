import * as express from 'express';
import {
    createPact,
    bulkInvitePact,
    getPact,
    getUserPacts,
    getActivePacts,
    getPendingInvites,
    nudgePact,
    acceptPact,
    claimPactInvite,
    createPactLinkSeat,
    declinePact,
    abandonPact,
    completePact,
    renewPact,
    addPactMembers,
    removePactMember,
    handOverPact,
    continueSoloPact,
    setPactPledge,
    clearPactPledge,
    honourPactPledge,
    deletePact,
} from '../handlers/pacts';
import {
    getOpenPacts,
    setPactOpen,
    requestToJoinPact,
    cancelJoinRequest,
    getPactJoinRequests,
    approveJoinRequest,
    declineJoinRequest,
} from '../handlers/pactJoinRequests';
import {
    findPactBuddy,
    getMyBuddyRequests,
    cancelBuddyRequest,
} from '../handlers/pactBuddies';
import runDailyHabitsDigest from '../handlers/habitsDigest';

const router = express.Router();

// INTERNAL — not registered in the API gateway, so unreachable from the
// public internet. Triggered once daily by an internal cron (see
// docs/WORK_IN_PROGRESS.md § Manual Operational Follow-ups).
router.post('/digest/run-daily', runDailyHabitsDigest);

// READ
router.get('/active', getActivePacts);
router.get('/invites', getPendingInvites);
// Before '/:id', which would otherwise read "open" as a pact id.
router.get('/open', getOpenPacts);
// PACT BUDDIES (see handlers/pactBuddies.ts). Also before '/:id'.
router.get('/buddies', getMyBuddyRequests);
router.get('/:id', getPact);
router.get('/', getUserPacts);

// CREATE
router.post('/', createPact);
router.post('/bulk-invite', bulkInvitePact);
router.post('/claim', claimPactInvite);
router.post('/buddies', findPactBuddy);

// UPDATE
router.put('/:id/nudge', nudgePact);
router.put('/:id/accept', acceptPact);
router.put('/:id/decline', declinePact);
router.put('/:id/abandon', abandonPact);
router.put('/:id/complete', completePact);
router.put('/:id/renew', renewPact);
router.put('/:id/continue-solo', continueSoloPact);

// PLEDGE (the caller's own, per member)
router.put('/:id/pledge', setPactPledge);
router.delete('/:id/pledge', clearPactPledge);
router.put('/:id/pledge/honour', honourPactPledge);

// OPEN PACTS (opt-in; see handlers/pactJoinRequests.ts)
router.put('/:id/open', setPactOpen);
router.get('/:id/join-requests', getPactJoinRequests);
router.post('/:id/join-requests', requestToJoinPact);
router.delete('/:id/join-requests/mine', cancelJoinRequest);
router.put('/:id/join-requests/:requestId/approve', approveJoinRequest);
router.put('/:id/join-requests/:requestId/decline', declineJoinRequest);

router.delete('/buddies/:requestId', cancelBuddyRequest);

// MEMBERS
router.post('/:id/members', addPactMembers);
router.post('/:id/link-seat', createPactLinkSeat);
router.delete('/:id/members/:userId', removePactMember);
router.put('/:id/host', handOverPact);

// DELETE
router.delete('/:id', deletePact);

export default router;
