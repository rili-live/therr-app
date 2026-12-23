import formatMessageTime from '../formatMessageTime';

describe('formatMessageTime', () => {
    it('formats in the local time zone, matching the server text shape', () => {
        const local = new Date(2026, 11, 9, 22, 32); // 10:32pm on Dec 9, local time
        expect(formatMessageTime(local.toISOString())).toEqual('12/9/26, 10:32pm');
    });

    it('formats midnight and noon on a 12-hour clock', () => {
        expect(formatMessageTime(new Date(2026, 0, 5, 0, 7))).toEqual('1/5/26, 12:07am');
        expect(formatMessageTime(new Date(2026, 0, 5, 12, 0).getTime())).toEqual('1/5/26, 12:00pm');
    });

    it('falls back to the server text when there is no usable timestamp', () => {
        expect(formatMessageTime(undefined, '12/10/26, 4:32am')).toEqual('12/10/26, 4:32am');
        expect(formatMessageTime(null, 'x')).toEqual('x');
        expect(formatMessageTime('12/10/26, 4:32am', '12/10/26, 4:32am')).toEqual('12/10/26, 4:32am');
        expect(formatMessageTime('')).toEqual('');
    });

    it('writes the date and time the way the reader\'s locale does (#3411)', () => {
        const evening = new Date(2026, 11, 9, 22, 32);
        const justPastMidnight = new Date(2026, 0, 5, 0, 7);

        expect(formatMessageTime(evening, '', 'en-us')).toEqual('12/9/26, 10:32pm');
        expect(formatMessageTime(evening, '', 'es')).toEqual('9/12/26, 22:32');
        expect(formatMessageTime(evening, '', 'fr-ca')).toEqual('2026-12-09, 22 h 32');
        expect(formatMessageTime(justPastMidnight, '', 'es')).toEqual('5/1/26, 0:07');
        expect(formatMessageTime(justPastMidnight, '', 'fr-ca')).toEqual('2026-01-05, 0 h 07');
    });

    it('reads an unknown locale as en-us', () => {
        expect(formatMessageTime(new Date(2026, 11, 9, 22, 32), '', 'de')).toEqual('12/9/26, 10:32pm');
    });

    it('keeps one ", " between date and time in every locale, which the web forum views split on', () => {
        ['en-us', 'es', 'fr-ca'].forEach((locale) => {
            expect(formatMessageTime(new Date(2026, 11, 9, 22, 32), '', locale).split(', ')).toHaveLength(2);
        });
    });
});
