/**
 * Whether someone in `userConnections.activeConnections` is online now. The list also holds people
 * whose connection has closed, with the status "away": they logged out, or left the app (#3690).
 */
export const isConnectionOnline = (activeConnection?: { status?: string }): boolean => (
    !!activeConnection && activeConnection.status !== 'away'
);

/** Everyone the user is connected to, people who are online first. */
export const sortConnectionsByPresence = (userConnections?: { activeConnections?: any[]; connections?: any[] }): any[] => {
    const present = (userConnections?.activeConnections || []).map(a => ({ ...a, isActive: isConnectionOnline(a) }));
    const others = (userConnections?.connections || [])
        .filter(c => !present.find(a => a.id === c.requestingUserId || a.id === c.acceptingUserId));

    return [
        ...present.filter(a => a.isActive),
        ...present.filter(a => !a.isActive),
        ...others,
    ];
};
