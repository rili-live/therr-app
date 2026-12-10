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
});
