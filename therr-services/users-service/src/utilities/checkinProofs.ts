import { Content } from 'therr-js-utilities/constants';
import { isOwnMediaPath } from './drops';

/**
 * Serialization for check-in proof media, and the ownership rule that guards it.
 *
 * Proof rows have been written since the check-in flow shipped and never read:
 * `ProofsStore.getByCheckinId` existed uncalled, no route exposed it, and the
 * only trace that ever reached a client was the `hasProof` boolean. The images
 * were uploaded to GCS, indexed in `habits.proofs`, and then unreachable.
 * `GET /habits/checkins/:id/proofs` is the read path; this module is the part
 * of it worth testing without standing up Express.
 */

export interface IProofRow {
    id: string;
    userId?: string;
    checkinId: string;
    mediaType: string;
    mediaPath: string;
    thumbnailPath?: string | null;
    createdAt: Date | string;
    capturedAt?: Date | string | null;
    verificationStatus?: string;
    isVisibleToPact?: boolean | null;
}

export interface ISerializedProof {
    id: string;
    checkinId: string;
    mediaType: string;
    /**
     * The path, plus the media *type* the maps-service media endpoint expects —
     * not `mediaType`, which is 'image' | 'video'.
     *
     * `getBucket` keys on `Content.mediaTypes.*` to decide which bucket a path
     * lives in, so a client handing it 'image' would silently fall through to
     * the default branch and resolve the URL against the PUBLIC bucket, where
     * the object does not exist. Emitting the resolved type here means the
     * client passes `medias` straight through to `MapsService.fetchMedia`
     * without knowing where proofs are stored.
     */
    path: string;
    type: string;
    thumbnailPath: string | null;
    createdAt: string;
    capturedAt: string | null;
    verificationStatus: string | null;
    /**
     * A ready-to-render URL, set only when the server can build one. A pact partner needs it:
     * maps-service `createMediaUrls` resolves someone else's private path only when a moment,
     * space or event references it, so a partner handing it a proof path gets nothing back.
     * The owner's client can ignore it and keep resolving through `fetchMedia`.
     */
    url?: string;
}

/**
 * Proofs are always private-bucket objects.
 *
 * Both mobile upload sites call `signImageUrl(false, …)` — Dashboard and
 * HabitDetail — and `habits.proofs` has no column recording which bucket a row
 * landed in, so this is derived rather than stored. If a public-bucket proof
 * path is ever introduced, that column has to come first: guessing here would
 * point the client at the wrong bucket, and the failure is a broken image with
 * no error anywhere.
 */
export const PROOF_MEDIA_TYPE = Content.mediaTypes.USER_IMAGE_PRIVATE;

const toIso = (value: Date | string | null | undefined): string | null => {
    if (!value) {
        return null;
    }

    return typeof value === 'string' ? value : value.toISOString();
};

/**
 * Is this user the check-in's owner?
 *
 * The owner-only rule. Sharing a check-in publicly (`shareCheckin`) uses it as is: only the
 * person who took a photo may publish it. Reading proofs goes through `resolveProofAccess`,
 * which also lets pact partners in, under the narrower rule there.
 */
export const canReadProofs = (
    checkin: { userId: string } | null | undefined,
    requesterUserId: string,
): { allowed: boolean; error?: 'notFound' | 'forbidden' } => {
    if (!checkin) {
        return { allowed: false, error: 'notFound' };
    }

    if (String(checkin.userId) !== String(requesterUserId)) {
        return { allowed: false, error: 'forbidden' };
    }

    return { allowed: true };
};

/** Pact membership statuses that may see a partner's shared proofs. */
const PROOF_READING_MEMBER_STATUSES = ['active', 'completed'];

export type ProofAccessScope = 'owner' | 'pact';

/**
 * May this user read this check-in's proofs, and as whom? (#3160)
 *
 * - The owner reads all of them.
 * - An `active` or `completed` member of the check-in's pact reads the ones
 *   `filterProofsForViewer` lets through. A pending invitee, a member who left or was removed,
 *   and anyone outside the pact get `forbidden`.
 *
 * `requesterMembership` is the requester's `habits.pact_members` row for `checkin.pactId`, or
 * nothing. A proof path is the access control for the image behind it: private media resolves
 * to a deterministic ImageKit URL, not a signed one, so revealing the path reveals the image.
 */
export const resolveProofAccess = (
    checkin: { userId: string; pactId?: string | null } | null | undefined,
    requesterUserId: string,
    requesterMembership?: { pactId?: string; userId?: string; status?: string } | null,
): { allowed: boolean; scope?: ProofAccessScope; error?: 'notFound' | 'forbidden' } => {
    const owner = canReadProofs(checkin, requesterUserId);
    if (owner.allowed) {
        return { allowed: true, scope: 'owner' };
    }
    if (owner.error === 'notFound' || !checkin) {
        return owner;
    }

    const isPactMember = !!checkin.pactId
        && !!requesterMembership
        && String(requesterMembership.pactId) === String(checkin.pactId)
        && String(requesterMembership.userId) === String(requesterUserId)
        && PROOF_READING_MEMBER_STATUSES.includes(String(requesterMembership.status));

    return isPactMember
        ? { allowed: true, scope: 'pact' }
        : { allowed: false, error: 'forbidden' };
};

/**
 * Which proofs this viewer may see.
 *
 * A partner sees a proof only when both hold:
 * - `isVisibleToPact`: the owner uploaded it from an app that told them their pact would see it.
 *   Photos uploaded before that (owner-only at the time) stay owner-only, and so does anything
 *   uploaded from an older app build, which never sends the flag.
 * - `verificationStatus === 'auto_verified'`: the content check ran and passed. Never
 *   `isSafeForWork` alone: a row sits at its insert default until the asynchronous check lands,
 *   and a vendor outage records `pending` (see `utilities/moderateProofs`).
 */
export const filterProofsForViewer = (rows: IProofRow[], scope: ProofAccessScope): IProofRow[] => {
    if (scope === 'owner') {
        return rows || [];
    }

    return (rows || []).filter((row) => row
        && row.isVisibleToPact === true
        && row.verificationStatus === 'auto_verified');
};

/**
 * Rows that cannot be rendered are dropped rather than returned empty-pathed.
 * A proof with no `mediaPath` is not a thing the schema allows (the column is
 * NOT NULL), but the client renders whatever it is handed, and one broken tile
 * in a day sheet reads as data loss.
 *
 * `url` is built only for a path under the row owner's own prefix, because rows written before
 * `createCheckin` checked that may hold any path.
 */
export const serializeProofs = (rows: IProofRow[], privateMediaBaseUrl?: string): ISerializedProof[] => (rows || [])
    .filter((row) => row && row.mediaPath)
    .map((row) => ({
        ...(privateMediaBaseUrl && !!row.userId && isOwnMediaPath(row.mediaPath, row.userId) ? { url: `${privateMediaBaseUrl}${row.mediaPath}` } : {}),
        id: row.id,
        checkinId: row.checkinId,
        mediaType: row.mediaType === 'video' ? 'video' : 'image',
        path: row.mediaPath,
        type: PROOF_MEDIA_TYPE,
        thumbnailPath: row.thumbnailPath || null,
        createdAt: toIso(row.createdAt) as string,
        capturedAt: toIso(row.capturedAt),
        verificationStatus: row.verificationStatus || null,
    }));
