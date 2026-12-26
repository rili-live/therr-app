/**
 * Cleans a username while it is typed. A trailing period stays, or nobody could type `sam.smith`;
 * users-service refuses one that is still there on save.
 */
const sanitizeUserName = (userName: string) => {
    if (!userName) {
        return '';
    }

    return userName
        .replace(/[^\w.]/g, '')
        .replace(/__/, '.')
        .replace(/\.{2,}/g, '.')
        .replace(/^\./, '')
        .toLowerCase();
};

export {
    sanitizeUserName,
};
