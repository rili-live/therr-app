const pad2 = (value: number) => `${value}`.padStart(2, '0');

/**
 * Formats a message timestamp in the reader's own time zone, the way their locale writes it:
 * `12/9/26, 10:32pm` (en-us), `9/12/26, 22:32` (es), `2026-12-09, 22 h 32` (fr-ca). The order matters:
 * a Spanish reader takes `12/9/26` for 12 September. An unknown or missing locale reads as en-us.
 *
 * The servers also send this text, but they format it in their own zone (UTC), so it showed the wrong
 * hour and often the wrong day (#3411). Clients format the raw timestamp here instead, and fall back
 * to the server's text when there is no usable timestamp (an older server, or a malformed value).
 *
 * Every locale puts exactly one `', '` between date and time, like the server text: web forum views
 * split on it. Written by hand rather than with `toLocaleString`, whose output depends on the ICU data
 * Hermes was built with.
 */
const formatMessageTime = (timestamp?: string | number | Date | null, fallback = '', locale = 'en-us'): string => {
    if (timestamp === undefined || timestamp === null || timestamp === '') {
        return fallback;
    }
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) {
        return fallback;
    }

    const hours24 = date.getHours();
    const minutes = pad2(date.getMinutes());
    const day = date.getDate();
    const month = date.getMonth() + 1;
    const year = pad2(date.getFullYear() % 100);
    const language = `${locale}`.toLowerCase().split('-')[0];

    if (language === 'es') {
        return `${day}/${month}/${year}, ${hours24}:${minutes}`;
    }
    if (language === 'fr') {
        return `${date.getFullYear()}-${pad2(month)}-${pad2(day)}, ${hours24} h ${minutes}`;
    }
    return `${month}/${day}/${year}, ${hours24 % 12 || 12}:${minutes}${hours24 < 12 ? 'am' : 'pm'}`;
};

export default formatMessageTime;
