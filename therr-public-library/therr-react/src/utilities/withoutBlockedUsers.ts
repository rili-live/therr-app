/**
 * Leaves out what people the reader has blocked wrote in a group chat (#3856).
 *
 * Applied where the messages are shown and not where they are stored, so that blocking and unblocking
 * someone take effect on a chat that is already loaded. An item with no `fromUserId` stays: the reader's
 * own live messages have none, and neither does anything sent by an older websocket-service.
 *
 * Returns the same array when there is nothing to leave out, so a list does not redraw for it.
 */
const withoutBlockedUsers = <T extends { fromUserId?: string }>(messages: T[], blockedUserIds?: string[] | null): T[] => {
    if (!Array.isArray(blockedUserIds) || !blockedUserIds.length) {
        return messages;
    }

    const visible = messages.filter((message) => !message.fromUserId || !blockedUserIds.includes(message.fromUserId));

    return visible.length === messages.length ? messages : visible;
};

export default withoutBlockedUsers;
