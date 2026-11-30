import { it, describe, expect } from '@jest/globals';
import {
    clearPendingInvite,
    getSsoInviteFields,
    parseUsernameInviteUrl,
    PENDING_INVITE_CODE_KEY,
    PENDING_INVITE_TOKEN_KEY,
    resolveUsernameInviteAction,
    storePendingInvite,
} from '../../main/utilities/pendingInvite';

/**
 * The app's own `/invite/<username>` links (#3273) and the invite carried through SSO (#3259).
 */
const memoryStorage = (initial: Record<string, string> = {}) => {
    const values: Record<string, string> = { ...initial };
    return {
        values,
        getItem: async (key: string) => (key in values ? values[key] : null),
        setItem: async (key: string, value: string) => { values[key] = value; },
        removeItem: async (key: string) => { delete values[key]; },
    };
};

describe('pendingInvite', () => {
    describe('parseUsernameInviteUrl', () => {
        it('reads the inviter from the share link', () => {
            expect(parseUsernameInviteUrl('https://habits.therr.com/invite/alice')).toBe('alice');
            expect(parseUsernameInviteUrl('https://habits.therr.com/es/invite/Alice.B_1/')).toBe('alice.b_1');
            expect(parseUsernameInviteUrl('https://habits.therr.com/invite/alice?utm_source=share')).toBe('alice');
        });

        it('leaves magic links, the generic landing and other URLs alone', () => {
            expect(parseUsernameInviteUrl('https://habits.therr.com/invite/link')).toBe(null);
            expect(parseUsernameInviteUrl('https://habits.therr.com/invite/link/8f14e45f-ceea-4e7b-9a6b-0c6f3b2a1d11')).toBe(null);
            expect(parseUsernameInviteUrl('https://habits.therr.com/c/abc')).toBe(null);
            expect(parseUsernameInviteUrl(undefined)).toBe(null);
        });
    });

    describe('resolveUsernameInviteAction', () => {
        it('sends a signed-out user to Register with the code filled in', () => {
            expect(resolveUsernameInviteAction('alice', { isUserLoggedIn: false }))
                .toEqual({ kind: 'register', inviteCode: 'alice' });
        });

        it("sends a signed-in user to the inviter's profile", () => {
            expect(resolveUsernameInviteAction('alice', { isUserLoggedIn: true, ownUserName: 'bob' }))
                .toEqual({ kind: 'viewInviter', userName: 'alice' });
        });

        it('does not store a code for a signed-in user still finishing their profile', () => {
            // Their account exists; a stored code would ride a later SSO sign-up of another account.
            expect(resolveUsernameInviteAction('alice', { isUserLoggedIn: true, isProfileIncomplete: true, ownUserName: 'bob' }))
                .toEqual({ kind: 'ignore' });
        });

        it('ignores a user opening their own link', () => {
            expect(resolveUsernameInviteAction('alice', { isUserLoggedIn: true, ownUserName: 'Alice' }))
                .toEqual({ kind: 'ignore' });
        });
    });

    describe('carrying the invite through SSO', () => {
        it('forwards a stored code and token', async () => {
            const storage = memoryStorage();
            await storePendingInvite(storage, { inviteCode: 'alice', inviteToken: 'tok' });

            expect(await getSsoInviteFields(storage)).toEqual({ inviteCode: 'alice', inviteToken: 'tok' });
        });

        it('prefers what the screen has over what was stored', async () => {
            const storage = memoryStorage({ [PENDING_INVITE_CODE_KEY]: 'alice' });

            expect(await getSsoInviteFields(storage, { inviteCode: ' carol ' })).toEqual({ inviteCode: 'carol' });
        });

        it('adds nothing when there is no invite, so a plain login is unchanged', async () => {
            expect(await getSsoInviteFields(memoryStorage(), { inviteCode: '' })).toEqual({});
        });

        it('survives a storage that throws', async () => {
            const broken = {
                getItem: () => Promise.reject(new Error('io')),
                setItem: () => Promise.reject(new Error('io')),
                removeItem: () => Promise.reject(new Error('io')),
            };
            await expect(storePendingInvite(broken, { inviteCode: 'a' })).resolves.toBe(undefined);
            await expect(getSsoInviteFields(broken)).resolves.toEqual({});
            await expect(clearPendingInvite(broken)).resolves.toBe(undefined);
        });

        it('forgets the invite once cleared', async () => {
            const storage = memoryStorage({ [PENDING_INVITE_CODE_KEY]: 'a', [PENDING_INVITE_TOKEN_KEY]: 't' });
            await clearPendingInvite(storage);
            expect(storage.values).toEqual({});
        });
    });
});
