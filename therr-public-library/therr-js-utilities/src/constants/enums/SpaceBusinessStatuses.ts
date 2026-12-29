/**
 * What visitors have agreed about a space (`main.spaces."businessStatus"`), set through
 * "suggest an edit". NULL means nobody has reported anything, which reads the same as OPEN.
 */
enum SpaceBusinessStatuses {
    // Also the way back: it clears a CLOSED or OUTDATED notice that was wrong
    OPEN = 'open',
    // Permanently closed, not closed for the day
    CLOSED = 'closed',
    // The listing no longer describes what is there: moved, renamed or replaced
    OUTDATED = 'outdated',
}

export default SpaceBusinessStatuses;
