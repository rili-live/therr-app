import formatDate, { formatRelativeOrAbsolute } from '../../main/utilities/formatDate';
import translator from '../../main/utilities/translator';

const translateTo = (locale: string) => (key: string, params?: any) => translator(locale, key, params);

describe('formatDate', () => {
    // 9 December, so a swapped day and month shows up in the result.
    const evening = new Date(2026, 11, 9, 22, 5);

    it.each([
        ['en-us', 'Dec 9, 2026', '12/9/2026', '10:05 PM'],
        ['es', '9 dic 2026', '9/12/2026', '22:05'],
        ['fr-ca', '9 déc. 2026', '2026-12-09', '22 h 05'],
    ])('writes a date and a time the way %s does', (locale, date, numericDate, time) => {
        expect(formatDate(evening, translateTo(locale))).toEqual({ date, time });
        expect(formatDate(evening, translateTo(locale), 'short')).toEqual({ date: numericDate, time });
    });

    it.each([
        ['en-us', '12:00 AM', '12:00 PM'],
        ['es', '0:00', '12:00'],
        ['fr-ca', '0 h 00', '12 h 00'],
    ])('tells midnight from noon in %s', (locale, midnight, noon) => {
        expect(formatDate(new Date(2026, 0, 5, 0, 0), translateTo(locale)).time).toBe(midnight);
        expect(formatDate(new Date(2026, 0, 5, 12, 0), translateTo(locale)).time).toBe(noon);
    });

    it.each(['en-us', 'es', 'fr-ca'])('has a name for every month in %s', (locale) => {
        const dates = Array.from({ length: 12 }, (_, month) => formatDate(new Date(2026, month, 15), translateTo(locale)).date);

        expect(new Set(dates).size).toBe(12);
        dates.forEach((date) => expect(date).not.toMatch(/dateTime|[{}]/));
    });

    it('is empty for a missing or unreadable date', () => {
        [undefined, null, '', 'not-a-date'].forEach((value) => {
            expect(formatDate(value, translateTo('es'))).toEqual({ date: '', time: '' });
        });
    });
});

describe('formatRelativeOrAbsolute', () => {
    it('names the month in the reader\'s language once an entry is over a week old', () => {
        const old = new Date(2024, 6, 20, 12);

        expect(formatRelativeOrAbsolute(old, translateTo('en-us'))).toBe('Jul 20, 2024');
        expect(formatRelativeOrAbsolute(old, translateTo('es'))).toBe('20 jul 2024');
        expect(formatRelativeOrAbsolute(old, translateTo('fr-ca'))).toBe('20 juill. 2024');
    });
});
