// Keys of `dateTime.monthsShort` in the dictionaries.
const MONTH_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const pad2 = (value: number) => `${value}`.padStart(2, '0');

type IVariation = 'default' | 'short';

const millisecondsPerYear = 1000 * 60 * 60 * 24 * 365;
const millisecondsPerDay = 1000 * 60 * 60 * 24;
const millisecondsPerHour = 1000 * 60 * 60;

const millisecondsPerMinute = 1000 * 60;

/**
 * Compact "how fresh is this" label for the map preview cards, where minute-level
 * granularity is the point — "12m" reads as happening now in a way "< 1h" does not.
 * Returns undefined past the caller's freshness window so the badge simply hides.
 */
export const compactTimeSince = (
    pastDate: Date,
    translate: (key: string, params?: any) => string,
    maxAgeMs = millisecondsPerHour * 2,
): string | undefined => {
    const differenceInMilliseconds = Date.now() - pastDate.getTime();

    if (Number.isNaN(differenceInMilliseconds) || differenceInMilliseconds < 0 || differenceInMilliseconds > maxAgeMs) {
        return undefined;
    }

    const minutesSince = Math.floor(differenceInMilliseconds / millisecondsPerMinute);
    if (minutesSince < 1) {
        return translate('dateTime.justNow');
    }

    if (minutesSince < 60) {
        return translate('dateTime.minutesSinceDate', { count: minutesSince });
    }

    return translate('dateTime.hoursSinceDate', {
        count: Math.floor(differenceInMilliseconds / millisecondsPerHour),
    });
};

export const hoursDaysOrYearsSince = (pastDate: Date, translate: (key: string, params?: any ) => string) => {
    const today = new Date();

    // Calculate the difference in milliseconds
    const differenceInMilliseconds = today.getTime() - pastDate.getTime();

    // Convert milliseconds to days
    const daysSinceDate = Math.floor(differenceInMilliseconds / millisecondsPerDay);
    if (daysSinceDate < 1) {
        const hoursSinceDate = Math.floor(differenceInMilliseconds / millisecondsPerHour);
        if (hoursSinceDate < 1) {
            return  translate('dateTime.lessThanHours');
        }
        return  translate('dateTime.hoursSinceDate', {
            count: hoursSinceDate,
        });
    } else if (daysSinceDate >= 365) {
        const yearsSinceDate = Math.floor(differenceInMilliseconds / millisecondsPerYear);
        return  translate('dateTime.yearsSinceDate', {
            count: yearsSinceDate,
        });
    }

    return translate('dateTime.daysSinceDate', {
        count: daysSinceDate,
    });
};

/**
 * A date and a clock time as the reader's locale writes them. `default` names the month
 * ("Jul 20, 2026", "20 jul 2026"); `short` is all digits ("7/20/2026", "20/7/2026", "2026-07-20").
 *
 * The order, the separators and the 12- or 24-hour clock live in the dictionary (`dateTime.*`), not here.
 * `toLocaleDateString` is avoided because its output depends on the ICU data Hermes was built with.
 */
const formatDate = (
    unformattedDate,
    translate: Function,
    variation: IVariation = 'default',
): {
    date: string;
    time: string;
} => {
    if (!unformattedDate) {
        return {
            date: '',
            time: '',
        };
    }
    const date = new Date(unformattedDate);
    if (Number.isNaN(date.getTime())) {
        return {
            date: '',
            time: '',
        };
    }

    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const day = date.getDate();
    const hours = date.getHours();

    return {
        date: variation === 'short'
            ? translate('dateTime.numericDate', {
                year, month, day, paddedMonth: pad2(month), paddedDay: pad2(day),
            })
            : translate('dateTime.shortDate', {
                year, day, month: translate(`dateTime.monthsShort.${MONTH_KEYS[date.getMonth()]}`),
            }),
        time: translate('dateTime.clockTime', {
            hour12: hours % 12 || 12,
            hour24: hours,
            minute: pad2(date.getMinutes()),
            amPm: hours >= 12 ? 'PM' : 'AM',
        }),
    };
};

const RELATIVE_CUTOFF_MS = millisecondsPerDay * 7;

/**
 * Timestamp formatting for feed-style lists (notifications, activity).
 *
 * Recent entries read as an age ("3h", "2d") because that is what the reader is
 * actually asking — "did this just happen?". Past a week the age stops being
 * meaningful and an absolute date ("Jul 20, 2026") is easier to place. Reuses
 * the `dateTime.*` dictionary entries.
 */
export const formatRelativeOrAbsolute = (
    unformattedDate,
    translate: (key: string, params?: any) => string,
): string => {
    if (!unformattedDate) {
        return '';
    }

    const date = new Date(unformattedDate);

    if (Number.isNaN(date.getTime())) {
        return '';
    }

    const ageMs = Date.now() - date.getTime();

    // Future-dated (clock skew) entries fall through to the absolute format
    // rather than rendering a nonsensical negative age.
    if (ageMs < 0 || ageMs >= RELATIVE_CUTOFF_MS) {
        return formatDate(date, translate).date;
    }

    return hoursDaysOrYearsSince(date, translate);
};

export default formatDate;
