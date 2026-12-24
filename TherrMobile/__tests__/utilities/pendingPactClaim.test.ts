// Note: import explicitly to use the types shipped with jest.
import {
    it, describe, expect, jest,
} from '@jest/globals';
import {
    drainPendingPactClaim,
    isFirstJoinByClaim,
    PENDING_PACT_CLAIM_TOKEN_KEY,
    refreshAfterPactClaim,
    shouldDrainPendingPactClaim,
} from '../../main/utilities/pendingPactClaim';

/**
 * A /claim-pact/<token> link tapped by a user who is signed in but has not finished their
 * profile is stored rather than claimed. It used to be redeemed only on sign-in, which that user
 * had already passed, so the invite was silently lost (#3014, D7).
 */

const signedOut = { isAuthenticated: false, details: {} };
const midProfile = { isAuthenticated: true, details: { accessLevels: ['user.default', 'user.verified.email.missing.props'] } };
const complete = { isAuthenticated: true, details: { accessLevels: ['user.default', 'user.verified.email'] } };

const makeStorage = (initial: string | null) => {
    let value = initial;
    return {
        getItem: jest.fn((key: string) => Promise.resolve(key === PENDING_PACT_CLAIM_TOKEN_KEY ? value : null)),
        removeItem: jest.fn((key: string) => {
            if (key === PENDING_PACT_CLAIM_TOKEN_KEY) { value = null; }
            return Promise.resolve();
        }),
        peek: () => value,
    };
};

describe('shouldDrainPendingPactClaim', () => {
    it('drains on sign-in, with or without a complete profile', () => {
        expect(shouldDrainPendingPactClaim(signedOut, complete)).toBe(true);
        expect(shouldDrainPendingPactClaim(signedOut, midProfile)).toBe(true);
        expect(shouldDrainPendingPactClaim(undefined, complete)).toBe(true);
    });

    it('drains when a signed-in user finishes their profile', () => {
        expect(shouldDrainPendingPactClaim(midProfile, complete)).toBe(true);
    });

    it('does not drain on unrelated updates or when signed out', () => {
        expect(shouldDrainPendingPactClaim(complete, complete)).toBe(false);
        expect(shouldDrainPendingPactClaim(midProfile, midProfile)).toBe(false);
        expect(shouldDrainPendingPactClaim(complete, signedOut)).toBe(false);
        expect(shouldDrainPendingPactClaim(signedOut, signedOut)).toBe(false);
    });
});

describe('drainPendingPactClaim', () => {
    it('claims a stored token once and forgets it', async () => {
        const storage = makeStorage('claim-token');
        const claim = jest.fn((_token: string) => Promise.resolve({}));

        await expect(drainPendingPactClaim(storage, claim)).resolves.toBe(true);
        expect(claim).toHaveBeenCalledWith('claim-token');
        expect(storage.peek()).toBeNull();

        await expect(drainPendingPactClaim(storage, claim)).resolves.toBe(false);
        expect(claim).toHaveBeenCalledTimes(1);
    });

    it('does nothing when no token is stored', async () => {
        const storage = makeStorage(null);
        const claim = jest.fn((_token: string) => Promise.resolve({}));

        await expect(drainPendingPactClaim(storage, claim)).resolves.toBe(false);
        expect(claim).not.toHaveBeenCalled();
    });

    it('forgets a rejected token and never rejects', async () => {
        const storage = makeStorage('expired-token');
        const claim = jest.fn((_token: string) => Promise.reject(new Error('410')));

        await expect(drainPendingPactClaim(storage, claim)).resolves.toBe(false);
        expect(storage.peek()).toBeNull();
    });

    it('survives a storage read failure', async () => {
        const storage = makeStorage('claim-token');
        storage.getItem.mockImplementationOnce(() => Promise.reject(new Error('disk')));
        const claim = jest.fn((_token: string) => Promise.resolve({}));

        await expect(drainPendingPactClaim(storage, claim)).resolves.toBe(false);
        expect(claim).not.toHaveBeenCalled();
    });
});

describe('refreshAfterPactClaim', () => {
    it('loads every list, and one failing does not stop the others or reject', async () => {
        const goals = jest.fn(() => Promise.resolve([]));
        const pacts = jest.fn(() => Promise.reject(new Error('offline')));
        const habits = jest.fn(() => Promise.resolve([]));

        await expect(refreshAfterPactClaim([goals, pacts, habits])).resolves.toBeUndefined();
        expect(goals).toHaveBeenCalledTimes(1);
        expect(habits).toHaveBeenCalledTimes(1);
    });
});

describe('isFirstJoinByClaim', () => {
    it('counts a join once, however often the link is opened again', () => {
        const pact = { id: 'joined', creatorUserId: 'maya' };
        expect(isFirstJoinByClaim(pact, 'me')).toBe(true);
        expect(isFirstJoinByClaim(pact, 'me')).toBe(false);
    });

    it('does not count the creator opening their own link, or an empty answer', () => {
        expect(isFirstJoinByClaim({ id: 'own', creatorUserId: 'me' }, 'me')).toBe(false);
        expect(isFirstJoinByClaim(undefined, 'me')).toBe(false);
    });
});
