import uuid from 'react-native-uuid';

const getImagePreviewPath = (imageURI) => {
    if (!imageURI) {
        return '';
    }
    let fullImagePath = imageURI.replace('file:///', '').replace('file:/', '');
    fullImagePath = `file:///${fullImagePath}`;

    return `${fullImagePath}?cachebust=${uuid.v4()}`;
};

const MERIDIEM_TIME_RE = /^(\d{1,2}):(\d{2})\s*([AP]M)?$/i;

// Converts a Google Places time such as "9:30 PM" to "21:30". 12 AM is midnight (00:xx) and
// 12 PM is noon (12:xx). Google puts a narrow no-break space (U+202F) before the meridiem, so
// any whitespace is accepted. `fallbackMeridiem` covers ranges such as "5:00 – 10:00 PM", where
// Google writes the meridiem only once. A time that doesn't parse is returned trimmed.
const to24HourTime = (time: string, fallbackMeridiem?: string): string => {
    const match = time.trim().match(MERIDIEM_TIME_RE);
    const meridiem = (match?.[3] || fallbackMeridiem || '').toUpperCase();
    if (!match || !meridiem) {
        return time.trim();
    }
    const hour = Number(match[1]) % 12 + (meridiem === 'PM' ? 12 : 0);
    return `${String(hour).padStart(2, '0')}:${match[2]}`;
};

const toOpeningHoursRange = (start: string, end: string): string => {
    const endMeridiem = end.trim().match(MERIDIEM_TIME_RE)?.[3];
    return `${to24HourTime(start, endMeridiem)}-${to24HourTime(end)}`;
};

const addAddressParams = (area, unsanitizedAddress) => {
    const modifiedArea = {
        ...area,
    };
    if (unsanitizedAddress.addressReadable) {
        modifiedArea.addressReadable = unsanitizedAddress.addressReadable;
        if (unsanitizedAddress.addressReadable.endsWith('USA')) {
            const split = unsanitizedAddress.addressReadable.split(', ');
            const stateNZip = split[split.length - 2];
            const state = stateNZip.split(' ')[0];
            const zip = stateNZip.split(' ')[1];
            modifiedArea.postalCode = zip;
            modifiedArea.addressStreetAddress = split[0];
            modifiedArea.addressRegion = state;
            modifiedArea.addressLocality = split[split.length - 3];
        }
    }
    if (unsanitizedAddress.addressWebsite) {
        modifiedArea.websiteUrl = unsanitizedAddress.addressWebsite;
    }
    if (unsanitizedAddress.addressIntlPhone) {
        modifiedArea.phoneNumber = unsanitizedAddress.addressIntlPhone;
    }
    if (unsanitizedAddress.addressOpeningHours) {
        const mapped = {};
        unsanitizedAddress.addressOpeningHours.forEach((day) => {
            const split = day.split(': ');
            if (split[1] !== 'Closed') {
                const timeEntry = split[1] === 'Open 24 hours' ? '00:00 AM – 11:59 PM' : split[1];
                if (!mapped[timeEntry]) {
                    mapped[timeEntry] = split[0].substring(0,2);
                } else {
                    mapped[timeEntry] = [mapped[timeEntry], split[0].substring(0,2)].join(',');
                }
            }
        });
        const schema: string[] = [];
        for (const [key, value] of Object.entries(mapped)) {
            const keyLeft = key.split(' – ')[0];
            const keyRight = key.split(' – ')[1];
            if (keyLeft == null || keyRight == null) {
                console.log(key);
            }
            schema.push(`${value} ${toOpeningHoursRange(keyLeft, keyRight)}`);
        }
        modifiedArea.openingHours = {
            schema,
            timezone: 'UTC',
            isConfirmed: true,
        };
    }
    if (unsanitizedAddress.addressRating) {
        modifiedArea.thirdPartyRatings = unsanitizedAddress.addressRating;
    }
    if (unsanitizedAddress.addressNotificationMsg) {
        modifiedArea.addressNotificationMsg = unsanitizedAddress.addressNotificationMsg;
    }

    return modifiedArea;
};

export {
    getImagePreviewPath,
    addAddressParams,
    to24HourTime,
    toOpeningHoursRange,
};
