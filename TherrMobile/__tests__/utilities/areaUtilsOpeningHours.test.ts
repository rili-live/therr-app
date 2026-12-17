import { addAddressParams, to24HourTime, toOpeningHoursRange } from '../../main/utilities/areaUtils';

jest.mock('react-native-uuid', () => ({ v4: () => 'uuid' }));

// Google Places writes a narrow no-break space (U+202F) before AM/PM and thin spaces (U+2009)
// around the en dash in a range.
const NNBSP = '\u202F';
const RANGE_SEP = '\u2009–\u2009';

describe('to24HourTime', () => {
    it('saves 12 AM as midnight and 12 PM as noon (#3537)', () => {
        expect(to24HourTime(`12:00${NNBSP}AM`)).toBe('00:00');
        expect(to24HourTime(`12:30${NNBSP}PM`)).toBe('12:30');
    });

    it('converts ordinary morning and evening times', () => {
        expect(to24HourTime(`9:00${NNBSP}AM`)).toBe('09:00');
        expect(to24HourTime(`10:30${NNBSP}PM`)).toBe('22:30');
        expect(to24HourTime('11:59 PM')).toBe('23:59');
    });

    it('uses the fallback meridiem when the time has none, and leaves unparseable text alone', () => {
        expect(to24HourTime('5:00', 'PM')).toBe('17:00');
        expect(to24HourTime('5:00')).toBe('5:00');
        expect(to24HourTime(' Closed ')).toBe('Closed');
    });
});

describe('toOpeningHoursRange', () => {
    it('closes at 00:00, not 12:00, for a midnight close', () => {
        expect(toOpeningHoursRange(`10:30${NNBSP}AM`, `12:00${NNBSP}AM`)).toBe('10:30-00:00');
    });

    it('applies a shared meridiem to the start time', () => {
        expect(toOpeningHoursRange('5:00', `10:00${NNBSP}PM`)).toBe('17:00-22:00');
    });
});

describe('addAddressParams opening hours', () => {
    it('builds the schema from Google weekday text', () => {
        const area = addAddressParams({}, {
            addressOpeningHours: [
                `Monday: 11:00${NNBSP}AM${RANGE_SEP}12:00${NNBSP}AM`,
                `Tuesday: 11:00${NNBSP}AM${RANGE_SEP}12:00${NNBSP}AM`,
                `Wednesday: 12:00${NNBSP}PM${RANGE_SEP}12:30${NNBSP}PM`,
                'Thursday: Closed',
            ],
        });
        expect(area.openingHours.schema).toEqual(['Mo,Tu 11:00-00:00', 'We 12:00-12:30']);
    });
});
