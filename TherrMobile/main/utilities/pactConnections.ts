/**
 * The people a user can pick when inviting into a pact (the create-pact wizard's "Friends"
 * section, and Add members on an existing pact).
 *
 * `state.userConnections` holds two different lists, and only one of them is "my friends":
 *
 * - `connections` — the user's connection records, loaded by `UserConnectionsActions.search`.
 *   Each carries both users in `users`. This is the complete list.
 * - `activeConnections` — only the connections who are online *right now*, pushed by the
 *   websocket service at login (`ACTIVE_CONNECTIONS_LOADED`) as bare user objects.
 *
 * The pickers used to read `activeConnections || connections`. An empty array is truthy, so that
 * never fell back: a user whose friends were all offline saw "You don't have any connections to
 * add yet", and nothing on either screen ever loaded `connections` in the first place. Read both,
 * complete list first.
 */

export interface IPactConnectionPartner {
    id: string;
    firstName?: string;
    lastName?: string;
    userName?: string;
    media?: any;
}

// Comfortably above any real friend list today; the server pages, so this is one request.
export const PACT_CONNECTIONS_PAGE_SIZE = 100;

/**
 * The other user in a connection record (which carries both), or the entry itself when it is
 * already a bare user, as `activeConnections` entries are.
 */
export const resolveConnectionPartner = (connection: any, currentUserId: string): IPactConnectionPartner => {
    if (Array.isArray(connection?.users)) {
        return connection.users.find((u: any) => u?.id && u.id !== currentUserId) || {} as IPactConnectionPartner;
    }
    return connection || {};
};

/**
 * Every connected user, de-duplicated, excluding the current user and anyone in `excludeIds`.
 * Order: the complete list as the server ranked it (interactionCount desc), then anyone online
 * who is not in it yet (a connection made after the last fetch).
 */
export const getPactConnectionPartners = (
    userConnections: any,
    currentUserId: string,
    excludeIds: Set<string> = new Set(),
): IPactConnectionPartner[] => {
    const records = Array.isArray(userConnections?.connections) ? userConnections.connections : [];
    const online = Array.isArray(userConnections?.activeConnections) ? userConnections.activeConnections : [];

    const seen = new Set<string>();
    const partners: IPactConnectionPartner[] = [];
    [...records, ...online].forEach((entry: any) => {
        // A broken or not-yet-accepted connection can arrive over the socket
        // (USER_CONNECTION_UPDATED); it is not someone the user can invite as a friend.
        if (entry?.users && (entry.isConnectionBroken || (entry.requestStatus && entry.requestStatus !== 'complete'))) {
            return;
        }
        const partner = resolveConnectionPartner(entry, currentUserId);
        const id = partner?.id ? String(partner.id) : '';
        if (!id || id === String(currentUserId) || seen.has(id) || excludeIds.has(id)) {
            return;
        }
        seen.add(id);
        partners.push(partner);
    });
    return partners;
};

/**
 * The query `UserConnectionsActions.search` needs to load the current user's complete
 * connection list — the same one the Invite screen sends.
 */
export const buildPactConnectionsQuery = (currentUserId: string) => ({
    filterBy: 'acceptingUserId',
    query: currentUserId,
    itemsPerPage: PACT_CONNECTIONS_PAGE_SIZE,
    pageNumber: 1,
    orderBy: 'interactionCount',
    order: 'desc',
    shouldCheckReverse: true,
    withMedia: true,
});

/**
 * The people from the user's phone contacts who are already on the app, as partner rows for the
 * pact wizard (#3014 C7). Contacts used to be asked for as an onboarding stage, before the user
 * had a reason to share them; the partner step is where that reason appears.
 *
 * Drops the current user, anyone in `excludeIds` (already listed as a friend), entries with no
 * id, and duplicates: a contact saved with both a phone number and an email can match twice.
 */
export const getContactMatchPartners = (
    matchedUsers: any[] | null | undefined,
    currentUserId: string,
    excludeIds: Set<string> = new Set(),
): IPactConnectionPartner[] => {
    const seen = new Set<string>();
    const partners: IPactConnectionPartner[] = [];
    (Array.isArray(matchedUsers) ? matchedUsers : []).forEach((match: any) => {
        const id = match?.id ? String(match.id) : '';
        if (!id || id === String(currentUserId) || seen.has(id) || excludeIds.has(id)) {
            return;
        }
        seen.add(id);
        partners.push({
            id,
            firstName: match.firstName,
            lastName: match.lastName,
            userName: match.userName,
        });
    });
    return partners;
};
