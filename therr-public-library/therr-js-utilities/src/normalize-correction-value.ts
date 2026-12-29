import { parsePhoneNumber } from 'awesome-phonenumber';
import SpaceBusinessStatuses from './constants/enums/SpaceBusinessStatuses';

export type SpaceCorrectionFieldName = 'phoneNumber' | 'websiteUrl' | 'openingHours' | 'businessStatus';

export interface IOpeningHoursValue {
    schema: string[];
    timezone: string;
}

export interface INormalizeOk<T> {
    ok: true;
    normalized: string;
    canonical: T;
}

export interface INormalizeError {
    ok: false;
    error: string;
}

export type NormalizeResult<T> = INormalizeOk<T> | INormalizeError;

// Recursive stable stringify: sorts object keys at every depth. Array order is
// preserved (semantically meaningful for openingHours.schema which is ordered
// by day-of-week).
const stableStringify = (value: unknown): string => {
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map(stableStringify).join(',')}]`;
    }
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
};

// Matches an explicit URL scheme. The negative lookahead keeps `example.com:8080`
// classified as a bare host with a port rather than an `example.com:` scheme, and
// dots are excluded from the scheme charset (legal per RFC 3986 but unused in
// practice) so `example.com:abc` isn't read as a scheme either.
const URL_SCHEME_REGEX = /^([a-zA-Z][a-zA-Z0-9+-]*):(?!\d)/;

// The last hostname label has to look like a TLD. `URL` lowercases and punycodes
// international hostnames before we see them, so `xn--` forms must pass too.
const TLD_REGEX = /^([a-z]{2,}|xn--[a-z0-9-]+)$/;

const normalizeWebsiteUrl = (raw: string): NormalizeResult<string> => {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: false, error: 'EMPTY_URL' };

    // Only prepend a scheme when there is none. Testing for `https?://` alone
    // meant any other scheme got one glued on the front, and `ftp://example.com`
    // canonicalized to the nonsense `https://ftp//example.com`.
    const schemeMatch = trimmed.match(URL_SCHEME_REGEX);
    if (schemeMatch && !/^https?$/i.test(schemeMatch[1])) {
        return { ok: false, error: 'INVALID_URL' };
    }
    const withScheme = schemeMatch ? trimmed : `https://${trimmed}`;

    let url: URL;
    try {
        url = new URL(withScheme);
    } catch {
        return { ok: false, error: 'INVALID_URL' };
    }

    if (!url.hostname) return { ok: false, error: 'INVALID_URL' };

    // Trailing dots are a legal FQDN form; drop them so `example.com.` buckets
    // with `example.com` rather than failing the label checks below.
    let host = url.hostname.toLowerCase().replace(/\.+$/, '');
    // Unconditional, so `www.notaurl` and `notaurl` reach the TLD check below as
    // the same host rather than one passing and the other failing.
    if (host.startsWith('www.')) host = host.slice(4);

    // A hostname with no TLD is not a business website: `notaurl` used to sail
    // through as `https://notaurl`. This also rejects bare IPs and IPv6 literals.
    const labels = host.split('.');
    if (labels.length < 2
        || labels.some((label) => !label)
        || !TLD_REGEX.test(labels[labels.length - 1])) {
        return { ok: false, error: 'INVALID_URL' };
    }

    // Drop default ports
    let port = url.port;
    if ((url.protocol === 'https:' && port === '443') || (url.protocol === 'http:' && port === '80')) {
        port = '';
    }

    let pathname = url.pathname || '/';
    if (pathname.length > 1 && pathname.endsWith('/')) {
        pathname = pathname.replace(/\/+$/, '');
    }

    const protocol = url.protocol.replace(':', '');
    const hostPort = port ? `${host}:${port}` : host;
    const canonical = `${protocol}://${hostPort}${pathname === '/' ? '' : pathname}`;

    return { ok: true, normalized: canonical, canonical };
};

const normalizePhone = (raw: string): NormalizeResult<string> => {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: false, error: 'EMPTY_PHONE' };
    // Parse directly so we can grab E.164. The shared normalize-phone-number
    // helper returns US-local format ('1 (415) 555-1234') for numbers without
    // a country-code prefix, which is not what corrections want — we need a
    // canonical form (+14155551234) for equality bucketing.
    const regionCode = trimmed.includes('+') ? undefined : 'US';
    let pn;
    try {
        pn = parsePhoneNumber(trimmed, regionCode ? { regionCode } : undefined);
    } catch {
        return { ok: false, error: 'INVALID_PHONE' };
    }
    if (!pn?.valid || !pn.number?.e164) {
        return { ok: false, error: 'INVALID_PHONE' };
    }
    return { ok: true, normalized: pn.number.e164, canonical: pn.number.e164 };
};

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

const normalizeOpeningHours = (raw: unknown): NormalizeResult<IOpeningHoursValue> => {
    if (!raw || typeof raw !== 'object') return { ok: false, error: 'INVALID_HOURS_SHAPE' };
    const obj = raw as Record<string, unknown>;
    if (!isStringArray(obj.schema) || obj.schema.length === 0) {
        return { ok: false, error: 'INVALID_HOURS_SCHEMA' };
    }
    if (typeof obj.timezone !== 'string' || !obj.timezone.trim()) {
        return { ok: false, error: 'INVALID_HOURS_TIMEZONE' };
    }
    const canonical: IOpeningHoursValue = {
        schema: obj.schema.map((s) => s.trim().replace(/\s+/g, ' ')),
        timezone: obj.timezone.trim(),
    };
    return { ok: true, normalized: stableStringify(canonical), canonical };
};

const normalizeBusinessStatus = (raw: unknown): NormalizeResult<string> => {
    const status = Object.values(SpaceBusinessStatuses).find((value) => value === raw);
    return status
        ? { ok: true, normalized: status, canonical: status }
        : { ok: false, error: 'INVALID_STATUS' };
};

export default function normalizeCorrectionValue(
    fieldName: SpaceCorrectionFieldName,
    value: unknown,
): NormalizeResult<unknown> {
    switch (fieldName) {
        case 'phoneNumber':
            if (typeof value !== 'string') return { ok: false, error: 'PHONE_NOT_STRING' };
            return normalizePhone(value);
        case 'websiteUrl':
            if (typeof value !== 'string') return { ok: false, error: 'URL_NOT_STRING' };
            return normalizeWebsiteUrl(value);
        case 'openingHours':
            return normalizeOpeningHours(value);
        case 'businessStatus':
            return normalizeBusinessStatus(value);
        default:
            return { ok: false, error: 'UNSUPPORTED_FIELD' };
    }
}
