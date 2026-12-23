import { ErrorCodes } from 'therr-js-utilities/constants';
import { getDistanceInMeters, getReadableDistance } from 'therr-js-utilities/location';
import { getApiErrorMessage } from '../../utilities/apiErrorMessage';

/**
 * Small, pure display helpers shared by the Drops screens (docs/DROPS.md).
 */

const METERS_PER_MILE = 1609.344;

export const getDropUserName = (dropUser?: { userName?: string } | null): string => dropUser?.userName || '';

/**
 * `openedOn` is a bare day (YYYY-MM-DD) by design — the server never tells the sender the time.
 * Format it as a calendar date without letting the device's timezone shift it a day.
 */
export const formatDropDay = (day: string, locale = 'en-us'): string => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '');
    if (!match) {
        return day || '';
    }
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    try {
        return date.toLocaleDateString(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' });
    } catch {
        return day;
    }
};

/** Distance from the user to a drop, or null when either point is unknown. */
export const getDistanceToDropMeters = (
    from: { latitude?: number; longitude?: number } | null | undefined,
    drop: { latitude: number; longitude: number },
): number | null => {
    if (!from || from.latitude == null || from.longitude == null) {
        return null;
    }
    const meters = getDistanceInMeters(Number(from.latitude), Number(from.longitude), Number(drop.latitude), Number(drop.longitude));
    return Number.isFinite(meters) ? meters : null;
};

export const formatDropDistance = (meters: number): string => getReadableDistance(meters / METERS_PER_MILE);

/** The codes users-service `handlers/drops.ts` answers with, each beside a translated message. */
const DROP_REFUSAL_CODES: string[] = [
    ErrorCodes.ACCESS_DENIED,
    ErrorCodes.BAD_REQUEST,
    ErrorCodes.NOT_FOUND,
    ErrorCodes.NOT_PERMITTED,
    'expired',
    'tooFar',
];

/**
 * The server's reason for refusing a drop, or '' when the screen should use its own copy.
 * Only the drops handlers translate their messages. The gateway's rate limiter answers in
 * English whatever the locale, with no code of its own, so an unrecognized code is withheld.
 */
export const getDropErrorMessage = (error: any): string => (
    DROP_REFUSAL_CODES.includes(error?.errorCode) ? getApiErrorMessage(error) : ''
);
