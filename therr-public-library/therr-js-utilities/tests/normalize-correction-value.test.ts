import { expect } from 'chai';
import normalizeCorrectionValue from '../src/normalize-correction-value';

// TS doesn't narrow this generic discriminated union through the `.ok` flag, so
// reach for the failure field explicitly (same workaround as SuggestEditModal).
const errorCodeOf = (result: ReturnType<typeof normalizeCorrectionValue>): string | null => (
    result.ok ? null : (result as { error: string }).error
);

describe('normalizeCorrectionValue', () => {
    describe('phoneNumber', () => {
        it('returns E.164 for a US number without country code (defaults to US)', () => {
            const result = normalizeCorrectionValue('phoneNumber', '(415) 555-1234');
            expect(result.ok).to.equal(true);
            if (result.ok) {
                expect(result.normalized.startsWith('+1')).to.equal(true);
            }
        });

        it('returns E.164 for a number with country code', () => {
            const result = normalizeCorrectionValue('phoneNumber', '+44 20 7946 0958');
            expect(result.ok).to.equal(true);
            if (result.ok) {
                expect(result.normalized).to.match(/^\+44/);
            }
        });

        it('two formats of the same US number normalize to the same value', () => {
            const a = normalizeCorrectionValue('phoneNumber', '415-555-1234');
            const b = normalizeCorrectionValue('phoneNumber', '(415) 555-1234');
            expect(a.ok && b.ok).to.equal(true);
            if (a.ok && b.ok) {
                expect(a.normalized).to.equal(b.normalized);
            }
        });

        it('rejects empty string', () => {
            const result = normalizeCorrectionValue('phoneNumber', '');
            expect(result.ok).to.equal(false);
        });

        it('rejects gibberish', () => {
            const result = normalizeCorrectionValue('phoneNumber', 'not-a-phone');
            expect(result.ok).to.equal(false);
        });

        it('rejects non-string input', () => {
            const result = normalizeCorrectionValue('phoneNumber', 12345);
            expect(result.ok).to.equal(false);
        });
    });

    describe('websiteUrl', () => {
        it('lowercases hostname', () => {
            const result = normalizeCorrectionValue('websiteUrl', 'HTTPS://Example.COM/path');
            expect(result.ok).to.equal(true);
            if (result.ok) {
                expect(result.normalized).to.equal('https://example.com/path');
            }
        });

        it('strips leading www.', () => {
            const result = normalizeCorrectionValue('websiteUrl', 'https://www.example.com/');
            expect(result.ok).to.equal(true);
            if (result.ok) {
                expect(result.normalized).to.equal('https://example.com');
            }
        });

        it('drops trailing slash from path', () => {
            const result = normalizeCorrectionValue('websiteUrl', 'https://example.com/about/');
            expect(result.ok).to.equal(true);
            if (result.ok) {
                expect(result.normalized).to.equal('https://example.com/about');
            }
        });

        it('drops query and fragment', () => {
            const result = normalizeCorrectionValue('websiteUrl', 'https://example.com/?utm=foo#bar');
            expect(result.ok).to.equal(true);
            if (result.ok) {
                expect(result.normalized).to.equal('https://example.com');
            }
        });

        it('drops default https port', () => {
            const result = normalizeCorrectionValue('websiteUrl', 'https://example.com:443/');
            expect(result.ok).to.equal(true);
            if (result.ok) {
                expect(result.normalized).to.equal('https://example.com');
            }
        });

        it('injects https when scheme is missing', () => {
            const result = normalizeCorrectionValue('websiteUrl', 'example.com');
            expect(result.ok).to.equal(true);
            if (result.ok) {
                expect(result.normalized).to.equal('https://example.com');
            }
        });

        it('two equivalent URLs match after normalization', () => {
            const a = normalizeCorrectionValue('websiteUrl', 'http://www.Example.com/');
            const b = normalizeCorrectionValue('websiteUrl', 'http://example.com');
            expect(a.ok && b.ok).to.equal(true);
            if (a.ok && b.ok) {
                expect(a.normalized).to.equal(b.normalized);
            }
        });

        it('keeps a non-default port', () => {
            const result = normalizeCorrectionValue('websiteUrl', 'http://example.com:8080/x');
            expect(result.ok).to.equal(true);
            if (result.ok) {
                expect(result.normalized).to.equal('http://example.com:8080/x');
            }
        });

        it('ignores a trailing FQDN dot', () => {
            const a = normalizeCorrectionValue('websiteUrl', 'https://example.com.');
            const b = normalizeCorrectionValue('websiteUrl', 'https://example.com');
            expect(a.ok && b.ok).to.equal(true);
            if (a.ok && b.ok) {
                expect(a.normalized).to.equal(b.normalized);
            }
        });

        it('punycodes an international hostname', () => {
            const result = normalizeCorrectionValue('websiteUrl', 'https://café.fr');
            expect(result.ok).to.equal(true);
            if (result.ok) {
                expect(result.normalized).to.equal('https://xn--caf-dma.fr');
            }
        });

        it('rejects a non-http scheme instead of prefixing https onto it', () => {
            // Regressions: `ftp://example.com` used to normalize to the nonsense
            // `https://ftp//example.com`, and `mailto:hello@example.com` quietly
            // became a claim that the business website is `https://example.com`.
            // `javascript:` was already rejected (invalid port) and is pinned here
            // so it stays that way. Disable is for the test data, not for code.
            // eslint-disable-next-line no-script-url
            ['ftp://example.com', 'mailto:hello@example.com', 'javascript:alert(1)'].forEach((value) => {
                const result = normalizeCorrectionValue('websiteUrl', value);
                expect(errorCodeOf(result), value).to.equal('INVALID_URL');
            });
        });

        it('rejects a hostname with no TLD', () => {
            // Regression: `notaurl` used to be accepted as `https://notaurl`.
            ['notaurl', 'https://localhost', 'https://localhost:3000', 'www.notaurl'].forEach((value) => {
                const result = normalizeCorrectionValue('websiteUrl', value);
                expect(errorCodeOf(result), value).to.equal('INVALID_URL');
            });
        });

        it('rejects bare IP addresses', () => {
            ['https://192.168.1.1', 'https://[::1]'].forEach((value) => {
                const result = normalizeCorrectionValue('websiteUrl', value);
                expect(result.ok, value).to.equal(false);
            });
        });

        it('rejects a host left as a bare TLD after www. is stripped', () => {
            // `www.com` used to canonicalize to the meaningless `https://com`.
            expect(errorCodeOf(normalizeCorrectionValue('websiteUrl', 'https://www.com'))).to.equal('INVALID_URL');
        });

        it('rejects empty string', () => {
            const result = normalizeCorrectionValue('websiteUrl', '');
            expect(result.ok).to.equal(false);
        });

        it('rejects non-string input', () => {
            const result = normalizeCorrectionValue('websiteUrl', { url: 'x' });
            expect(result.ok).to.equal(false);
        });
    });

    describe('openingHours', () => {
        const baseValue = {
            schema: ['Mon: 09:00-17:00', 'Tue: 09:00-17:00'],
            timezone: 'America/New_York',
        };

        it('accepts a well-formed value', () => {
            const result = normalizeCorrectionValue('openingHours', baseValue);
            expect(result.ok).to.equal(true);
        });

        it('produces stable output regardless of key insertion order', () => {
            const a = normalizeCorrectionValue('openingHours', {
                schema: baseValue.schema,
                timezone: baseValue.timezone,
            });
            const b = normalizeCorrectionValue('openingHours', {
                timezone: baseValue.timezone,
                schema: baseValue.schema,
            });
            expect(a.ok && b.ok).to.equal(true);
            if (a.ok && b.ok) {
                expect(a.normalized).to.equal(b.normalized);
            }
        });

        it('collapses whitespace in schema entries', () => {
            const a = normalizeCorrectionValue('openingHours', {
                schema: ['Mon:  09:00-17:00 '],
                timezone: 'America/New_York',
            });
            const b = normalizeCorrectionValue('openingHours', {
                schema: ['Mon: 09:00-17:00'],
                timezone: 'America/New_York',
            });
            expect(a.ok && b.ok).to.equal(true);
            if (a.ok && b.ok) {
                expect(a.normalized).to.equal(b.normalized);
            }
        });

        it('rejects missing schema', () => {
            const result = normalizeCorrectionValue('openingHours', { timezone: 'UTC' });
            expect(result.ok).to.equal(false);
        });

        it('rejects empty schema array', () => {
            const result = normalizeCorrectionValue('openingHours', { schema: [], timezone: 'UTC' });
            expect(result.ok).to.equal(false);
        });

        it('rejects missing timezone', () => {
            const result = normalizeCorrectionValue('openingHours', { schema: ['Mon: 09:00-17:00'] });
            expect(result.ok).to.equal(false);
        });

        it('rejects null input', () => {
            const result = normalizeCorrectionValue('openingHours', null);
            expect(result.ok).to.equal(false);
        });
    });

    describe('businessStatus', () => {
        ['open', 'closed', 'outdated'].forEach((status) => {
            it(`accepts ${status}`, () => {
                expect(normalizeCorrectionValue('businessStatus', status)).to.deep.equal({
                    ok: true, normalized: status, canonical: status,
                });
            });
        });

        it('rejects anything that is not a known status', () => {
            ['CLOSED', 'temporarily closed', '', null, true, { status: 'closed' }].forEach((value) => {
                expect(errorCodeOf(normalizeCorrectionValue('businessStatus', value))).to.equal('INVALID_STATUS');
            });
        });
    });

    describe('unsupported field', () => {
        it('returns an error for an unknown fieldName', () => {
            // @ts-expect-error intentional bad input
            const result = normalizeCorrectionValue('somethingElse', 'x');
            expect(result.ok).to.equal(false);
        });
    });
});
