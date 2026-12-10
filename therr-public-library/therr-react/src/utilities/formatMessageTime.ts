/**
 * Formats a message timestamp in the reader's own time zone, as `M/D/YY, h:mma` (e.g. `12/9/26, 10:32pm`).
 *
 * The servers also send this text, but they format it in their own zone (UTC), so it showed the wrong
 * hour and often the wrong day (#3411). Clients format the raw timestamp here instead, and fall back
 * to the server's text when there is no usable timestamp (an older server, or a malformed value).
 *
 * The shape matches the server text on purpose: web forum views split it on `', '`.
 */
const formatMessageTime = (timestamp?: string | number | Date | null, fallback = ''): string => {
    if (timestamp === undefined || timestamp === null || timestamp === '') {
        return fallback;
    }
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) {
        return fallback;
    }

    const hours24 = date.getHours();
    const hours12 = hours24 % 12 || 12;
    const minutes = `${date.getMinutes()}`.padStart(2, '0');
    const year = `${date.getFullYear() % 100}`.padStart(2, '0');

    return `${date.getMonth() + 1}/${date.getDate()}/${year}, ${hours12}:${minutes}${hours24 < 12 ? 'am' : 'pm'}`;
};

export default formatMessageTime;
