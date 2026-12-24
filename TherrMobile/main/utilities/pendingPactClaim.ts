import { isUserEmailVerified } from './authUtils';

/**
 * A /claim-pact/<token> link opened before the app could redeem it: signed out, or signed in
 * with a profile still missing its username (EMAIL_VERIFIED_MISSING_PROPERTIES). Layout stores
 * the token under this key and redeems it once the user can use the pact. See #3014 (D7).
 */
export const PENDING_PACT_CLAIM_TOKEN_KEY = 'pendingPactClaimToken';

interface IKeyValueStorage {
    getItem: (key: string) => Promise<string | null>;
    removeItem: (key: string) => Promise<void>;
}

/**
 * True on the update where a stored pact claim should be redeemed:
 * - the user has just signed in (the original drain point), or
 * - an already signed-in user has just finished their profile and gained EMAIL_VERIFIED.
 *
 * The second case is the one that used to be missed. A user part-way through CreateProfile is
 * already authenticated, so a claim link tapped then was stored and never redeemed.
 */
export const shouldDrainPendingPactClaim = (prevUser: any, user: any): boolean => {
    // `isAuthenticated` rather than access levels for the sign-in edge: it is what Layout has
    // always keyed sign-in on, and access levels can outlive a sign-out in the store.
    if (!user?.isAuthenticated) {
        return false;
    }
    if (!prevUser?.isAuthenticated) {
        return true;
    }

    return !isUserEmailVerified(prevUser) && isUserEmailVerified(user);
};

const joinedPactIds = new Set<string>();

/**
 * Whether a successful claim is this user joining the pact, for counting `habit_pact_accept`. The
 * server also answers 200 to the creator opening their own link, and to a member opening theirs
 * again, so the creator is left out and each pact counts once per app run.
 */
export const isFirstJoinByClaim = (pact: { id?: string; creatorUserId?: string } | undefined, currentUserId?: string): boolean => {
    if (!pact?.id || !currentUserId || pact.creatorUserId === currentUserId || joinedPactIds.has(pact.id)) {
        return false;
    }
    joinedPactIds.add(pact.id);
    return true;
};

/**
 * Redeems the stored claim token, if any, and forgets it whatever the outcome, so a token the
 * server rejects (expired, already used) is not retried on every later sign-in.
 *
 * Resolves true only when a claim was accepted, so the caller can refresh the user's pacts.
 * Never rejects: a failed claim must not break sign-in or profile completion.
 */
export const drainPendingPactClaim = (
    storage: IKeyValueStorage,
    claim: (token: string) => Promise<unknown>,
): Promise<boolean> => storage.getItem(PENDING_PACT_CLAIM_TOKEN_KEY)
    .then((token) => {
        if (!token) {
            return false;
        }

        return claim(token)
            .then(() => true)
            .finally(() => storage.removeItem(PENDING_PACT_CLAIM_TOKEN_KEY).catch(() => undefined));
    })
    .catch((err) => {
        console.log('PACT_CLAIM_DRAIN_ERROR', err?.message);
        return storage.removeItem(PENDING_PACT_CLAIM_TOKEN_KEY)
            .catch(() => undefined)
            .then(() => false);
    });

/**
 * Loads everything the dashboard draws a joined pact from. The active pacts alone lift the
 * onboarding gate but leave the list saying "No habits yet", because its rows come from the goals.
 *
 * Never rejects: each list that fails to load keeps what it had until the next refresh.
 */
export const refreshAfterPactClaim = (loaders: Array<() => Promise<unknown>>): Promise<void> => Promise.all(
    loaders.map((load) => load().catch((err) => {
        console.log('PACT_CLAIM_REFRESH_ERROR', err?.message);
    })),
).then(() => undefined);
