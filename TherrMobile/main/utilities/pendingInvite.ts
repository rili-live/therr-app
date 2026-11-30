/**
 * Invite links the app opens itself, and the invite a signed-out user carries into sign-up.
 *
 * Every Friends with Habits invite flow shares `habits.therr.com/invite/<username>`, and Android App
 * Links route that host into the app — but the deep-link handler only knew `invite/link/<uuid>`, so a
 * friend who already had the app landed on their dashboard with the inviter lost, and a signed-out
 * friend was not sent to Register with the code filled in (#3273). The code (and the magic-link
 * token) is also kept in AsyncStorage, so it survives a Google/Apple detour: the SSO call forwards it
 * and the server connects the two on first sign-up (#3259).
 *
 * Kept free of react-native imports so it stays unit-testable; storage is passed in.
 */

export const PENDING_INVITE_CODE_KEY = 'pendingInviteCode';
export const PENDING_INVITE_TOKEN_KEY = 'pendingInviteToken';

/** Path segments under /invite/ that are not usernames. */
const RESERVED_INVITE_SEGMENTS = new Set(['link']);

/**
 * The inviter's username from an `/invite/<username>` link, lowercased, or null for any other URL —
 * including `/invite/link` and `/invite/link/<uuid>`, which the magic-link branch handles.
 */
export const parseUsernameInviteUrl = (url?: string | null): string | null => {
    if (!url) {
        return null;
    }
    const match = url.match(/\/invite\/([a-z0-9_.-]+)\/?(?:[?#]|$)/i);
    const userName = match?.[1]?.toLowerCase();
    if (!userName || RESERVED_INVITE_SEGMENTS.has(userName)) {
        return null;
    }
    return userName;
};

export type UsernameInviteAction =
    | { kind: 'register'; inviteCode: string }
    | { kind: 'viewInviter'; userName: string }
    | { kind: 'ignore' };

/**
 * What an `/invite/<username>` link should do. Signed out: Register with the code filled in.
 * Signed in: the inviter's profile, where connecting or starting a pact is one tap. A user opening
 * their own link is sent nowhere, and so is one still finishing their profile: their account
 * already exists, so the code has nothing left to do, and storing it would let a later Google/Apple
 * sign-up of a different account on this device forward it.
 */
export const resolveUsernameInviteAction = (
    inviterUserName: string,
    { isUserLoggedIn, isProfileIncomplete = false, ownUserName }: {
        isUserLoggedIn: boolean;
        isProfileIncomplete?: boolean;
        ownUserName?: string | null;
    },
): UsernameInviteAction => {
    if (!isUserLoggedIn) {
        return { kind: 'register', inviteCode: inviterUserName };
    }
    if (isProfileIncomplete) {
        return { kind: 'ignore' };
    }
    if (ownUserName && ownUserName.toLowerCase() === inviterUserName.toLowerCase()) {
        return { kind: 'ignore' };
    }
    return { kind: 'viewInviter', userName: inviterUserName };
};

interface IInviteStorage {
    getItem: (key: string) => Promise<string | null>;
    setItem: (key: string, value: string) => Promise<void>;
    removeItem: (key: string) => Promise<void>;
}

/** Remember the invite through an SSO detour. Never throws. */
export const storePendingInvite = (storage: IInviteStorage, invite: { inviteCode?: string; inviteToken?: string }) => Promise.all([
    invite.inviteCode ? storage.setItem(PENDING_INVITE_CODE_KEY, invite.inviteCode) : Promise.resolve(),
    invite.inviteToken ? storage.setItem(PENDING_INVITE_TOKEN_KEY, invite.inviteToken) : Promise.resolve(),
]).then(() => undefined).catch(() => undefined);

/**
 * The invite fields to add to an SSO login body: what the screen has (a typed or prefilled code, a
 * route's token) wins over what was stored from a link. Empty fields are left out, so a login with
 * no invite sends exactly what it did before. Never throws.
 */
export const getSsoInviteFields = async (
    storage: IInviteStorage,
    fromScreen: { inviteCode?: string | null; inviteToken?: string | null } = {},
): Promise<{ inviteCode?: string; inviteToken?: string }> => {
    const [storedCode, storedToken] = await Promise.all([
        storage.getItem(PENDING_INVITE_CODE_KEY).catch(() => null),
        storage.getItem(PENDING_INVITE_TOKEN_KEY).catch(() => null),
    ]);
    const inviteCode = (fromScreen.inviteCode || '').trim() || storedCode || '';
    const inviteToken = (fromScreen.inviteToken || '').trim() || storedToken || '';
    return {
        ...(inviteCode ? { inviteCode } : {}),
        ...(inviteToken ? { inviteToken } : {}),
    };
};

/** Forget the stored invite once a session exists: it has done its job either way. Never throws. */
export const clearPendingInvite = (storage: IInviteStorage) => Promise.all([
    storage.removeItem(PENDING_INVITE_CODE_KEY),
    storage.removeItem(PENDING_INVITE_TOKEN_KEY),
]).then(() => undefined).catch(() => undefined);
