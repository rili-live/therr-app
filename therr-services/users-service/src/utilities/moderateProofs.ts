import logSpan from 'therr-js-utilities/log-or-update-span';
import { checkMediaSafety } from '../handlers/helpers';
import Store from '../store';
import { PROOF_MEDIA_TYPE } from './checkinProofs';

/**
 * Run the same content check the moments upload path runs, over check-in proofs.
 *
 * Deliberately **not** awaited by the check-in handler, and deliberately not able
 * to fail it. Two reasons, and they point the same way:
 *
 * - The check-in is the product's core loop and its whole design commits on the
 *   first tap (§ 2.6.1); making it wait on a third-party HTTP call, or fail when
 *   Sightengine is down, would undo that for a check no user is waiting on.
 * - An unmoderated proof is visible to exactly one person: the user who
 *   uploaded it. Pact partners see a proof only once it is `auto_verified`
 *   (`filterProofsForViewer`), and sharing publicly needs the same. The result
 *   matters when a proof is seen by someone else, which makes this a
 *   prerequisite for that rather than a gate on check-in itself.
 *
 * This reads `checkMediaSafety`, not the yes/no `checkIsMediaSafeForWork`, which
 * fails **closed** and answers false for media nobody could check. That is right for
 * a share gate and wrong for a permanent record, so an `unchecked` proof keeps its
 * insert default, `pending` — still unverified, still not shareable — rather than
 * `flagged`, which would accuse a user of posting something unsafe because a vendor
 * had an outage. `checkMediaSafety` has already logged why. Nothing checks it again.
 */
const moderateProofs = (proofs: { id: string; mediaPath: string }[]): Promise<void> => {
    if (!proofs?.length) {
        return Promise.resolve();
    }

    return Promise.all(proofs.map((proof) => checkMediaSafety([{
        type: PROOF_MEDIA_TYPE,
        path: proof.mediaPath,
    }])
        .then((safety) => {
            if (safety === 'unchecked') {
                return undefined;
            }

            const isSafeForWork = safety === 'safe';

            return Store.proofs.setModerationResult(proof.id, {
                isSafeForWork,
                verificationStatus: isSafeForWork ? 'auto_verified' : 'flagged',
                moderationFlags: { provider: 'sightengine', isSafeForWork, checkedAt: new Date().toISOString() },
            });
        })
        .catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['proof moderation failed'],
                traceArgs: {
                    'error.message': err?.message,
                    'proof.id': proof.id,
                },
            });
        }))).then(() => undefined);
};

export default moderateProofs;
