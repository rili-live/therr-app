import { NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    getInstallAcquisition,
    parseInstallInviteUrl,
    parseInstallReferrer,
    takeInstallChallengeToken,
    takeInstallInviteUrl,
} from '../../main/utilities/installReferrer';
import { parseUsernameInviteUrl } from '../../main/utilities/pendingInvite';

/**
 * The Play Install Referrer is the only channel that carries a Google Ads
 * campaign across the Play Store hop into a paid install. Everything downstream
 * of it — whether the app_install arm can be judged on anything but a raw
 * install count — depends on this parsing being right, and none of it is
 * observable without shipping to a real device and buying a real click. So the
 * rules are pure and tested here.
 */

const ATTRIBUTED = 'utm_source=google&utm_medium=cpc'
    + '&utm_campaign=fwh-app-us-installs-2026q3&gclid=abc123';
const PLAY_ORGANIC = 'utm_source=google-play&utm_medium=organic';

describe('parseInstallReferrer', () => {
    describe('a paid install', () => {
        it('extracts the campaign under the field names main."userAcquisition" expects', () => {
            expect(parseInstallReferrer(ATTRIBUTED)).toMatchObject({
                utmSource: 'google',
                utmMedium: 'cpc',
                utmCampaign: 'fwh-app-us-installs-2026q3',
                surface: 'mobile',
            });
        });

        it('keeps the raw referrer alongside the parsed fields', () => {
            // The column exists and the string carries params we do not model
            // yet (gclid). Discarding it would throw away the only copy.
            expect(parseInstallReferrer(ATTRIBUTED)?.referrer).toBe(ATTRIBUTED);
        });

        it('decodes percent-encoding and plus-as-space', () => {
            const parsed = parseInstallReferrer(
                'utm_source=google&utm_medium=cpc&utm_term=accountability+partner+app'
                + '&utm_content=rsa%20one',
            );

            expect(parsed?.utmTerm).toBe('accountability partner app');
            expect(parsed?.utmContent).toBe('rsa one');
        });
    });

    describe('an organic install', () => {
        it('records Play\'s organic value as google-play / organic, with no campaign (#3384)', () => {
            // Dropping it made "organic install" indistinguishable from "attribution never
            // captured". No utmCampaign, so per-campaign reads still never count it.
            const parsed = parseInstallReferrer(PLAY_ORGANIC);

            expect(parsed).toMatchObject({ utmSource: 'google-play', utmMedium: 'organic', surface: 'mobile' });
            expect(parsed?.utmCampaign).toBeUndefined();
        });

        it('keeps the real fields and drops a not-set one', () => {
            const parsed = parseInstallReferrer('utm_source=google&utm_medium=cpc&utm_campaign=(not%20set)');

            expect(parsed).toMatchObject({ utmSource: 'google', utmMedium: 'cpc' });
            expect(parsed?.utmCampaign).toBeUndefined();
        });

        it.each([
            ['nothing at all', undefined],
            ['null', null],
            ['an empty string', ''],
            ['whitespace', '   '],
            ['Play\'s literal not-set', 'not set'],
            ['Play\'s encoded not-set', 'not%20set'],
            ['a parenthesized not-set', '(not set)'],
            ['a referrer whose every parameter is not-set', 'utm_source=(not%20set)&utm_medium=(not%20set)'],
            ['the same, decoded', 'utm_source=(not set)&utm_medium=(not set)'],
        ])('returns null for %s', (_label, value) => {
            expect(parseInstallReferrer(value)).toBeNull();
        });
    });

    describe('an unrecognised referrer', () => {
        it('is kept as evidence rather than discarded', () => {
            // Not a campaign, but still a fact about where installs come from,
            // and the column is there.
            const parsed = parseInstallReferrer('some_partner_id=42');

            expect(parsed).toMatchObject({ surface: 'mobile', referrer: 'some_partner_id=42' });
            expect(parsed?.utmCampaign).toBeUndefined();
        });
    });

    describe('caps, which the server also enforces', () => {
        it('truncates a utm value to 255 characters', () => {
            const parsed = parseInstallReferrer(`utm_source=google&utm_campaign=${'c'.repeat(400)}`);

            expect(parsed?.utmCampaign).toHaveLength(255);
        });

        it('truncates the raw referrer to 1024 characters', () => {
            const parsed = parseInstallReferrer(`utm_source=google&utm_content=${'x'.repeat(2000)}`);

            expect(parsed?.referrer?.length).toBeLessThanOrEqual(1024);
        });

        it('reads a campaign that sits past the raw referrer cap', () => {
            // The cap applies to what is *kept*, not to what is parsed. Cutting
            // the string first and parsing the remainder would read
            // `utm_campaign` half-way through and record a campaign name that
            // never existed — worse than recording none, because it looks real.
            const parsed = parseInstallReferrer(
                `utm_source=google&utm_content=${'x'.repeat(2000)}`
                + '&utm_campaign=fwh-app-us-installs-2026q3',
            );

            expect(parsed?.utmCampaign).toBe('fwh-app-us-installs-2026q3');
            expect(parsed?.referrer?.length).toBeLessThanOrEqual(1024);
        });

        it('never emits a field the sanitizer does not know', () => {
            // sanitizeUserAcquisition drops unknown keys silently, so a stray
            // field is not an error — it is a value that stops being recorded.
            const parsed = parseInstallReferrer(ATTRIBUTED) as Record<string, unknown>;

            expect(Object.keys(parsed).sort()).toEqual(
                ['referrer', 'surface', 'utmCampaign', 'utmMedium', 'utmSource'],
            );
        });
    });
});

describe('getInstallAcquisition', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
        (NativeModules as any).InstallReferrer = {
            getInstallReferrer: jest.fn().mockResolvedValue({ referrer: ATTRIBUTED }),
        };
        Platform.OS = 'android';
    });

    it('reads the referrer and returns the campaign', async () => {
        await expect(getInstallAcquisition()).resolves.toMatchObject({
            utmCampaign: 'fwh-app-us-installs-2026q3',
        });
    });

    it('reads Play at most once, then serves the cache', async () => {
        // A user can reach registration more than once — a sign-out, a failed
        // first attempt — and each read is a service binding.
        await getInstallAcquisition();
        await getInstallAcquisition();

        expect((NativeModules as any).InstallReferrer.getInstallReferrer).toHaveBeenCalledTimes(1);
    });

    it('does not re-read after a launch that found nothing', async () => {
        // The read flag is stored separately from the value, so "read it and
        // there was nothing" stays distinguishable from "never read it".
        (NativeModules as any).InstallReferrer.getInstallReferrer
            .mockResolvedValue({ referrer: 'not set' });

        await expect(getInstallAcquisition()).resolves.toBeNull();
        await expect(getInstallAcquisition()).resolves.toBeNull();

        expect((NativeModules as any).InstallReferrer.getInstallReferrer).toHaveBeenCalledTimes(1);
    });

    describe('every failure is quiet, because none is actionable', () => {
        it('resolves null on iOS without touching the module', async () => {
            Platform.OS = 'ios';

            await expect(getInstallAcquisition()).resolves.toBeNull();
            expect((NativeModules as any).InstallReferrer.getInstallReferrer).not.toHaveBeenCalled();
        });

        it('resolves null when the native module is absent', async () => {
            delete (NativeModules as any).InstallReferrer;

            await expect(getInstallAcquisition()).resolves.toBeNull();
        });

        it('resolves null when the native call rejects', async () => {
            (NativeModules as any).InstallReferrer.getInstallReferrer
                .mockRejectedValue(new Error('Play services unavailable'));

            await expect(getInstallAcquisition()).resolves.toBeNull();
        });

        it('resolves null when the module resolves null', async () => {
            (NativeModules as any).InstallReferrer.getInstallReferrer.mockResolvedValue(null);

            await expect(getInstallAcquisition()).resolves.toBeNull();
        });

        it('resolves null when storage throws', async () => {
            jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('storage full'));

            await expect(getInstallAcquisition()).resolves.toBeNull();
        });

        it('gives up when Play binds and never calls the listener back', async () => {
            // The failure this guards is not a rejection, it is silence.
            // InstallReferrerClient reports outcomes through a listener that is
            // not guaranteed to fire, and this promise is awaited on the
            // registration submit path with the button already disabled — so an
            // unbounded wait is a sign-up that can only be escaped by killing
            // the app.
            jest.useFakeTimers();

            try {
                (NativeModules as any).InstallReferrer.getInstallReferrer
                    .mockReturnValue(new Promise(() => undefined));

                const pending = getInstallAcquisition();

                await jest.advanceTimersByTimeAsync(5000);

                await expect(pending).resolves.toBeNull();
            } finally {
                jest.useRealTimers();
            }
        });

        it('does not cache "nothing there" after a read that timed out', async () => {
            // A slow device must get another attempt. Caching the timeout would
            // make one bad launch discard a paid install's attribution forever.
            jest.useFakeTimers();

            try {
                (NativeModules as any).InstallReferrer.getInstallReferrer
                    .mockReturnValueOnce(new Promise(() => undefined));

                const pending = getInstallAcquisition();
                await jest.advanceTimersByTimeAsync(5000);
                await pending;

                jest.useRealTimers();

                (NativeModules as any).InstallReferrer.getInstallReferrer
                    .mockResolvedValue({ referrer: ATTRIBUTED });

                await expect(getInstallAcquisition()).resolves.toMatchObject({
                    utmCampaign: 'fwh-app-us-installs-2026q3',
                });
            } finally {
                jest.useRealTimers();
            }
        });

        it('does not mark the referrer read before the value it vouches for is stored', async () => {
            // The flag is what makes this read happen once ever. Written first,
            // a process killed between the two writes leaves "already read,
            // nothing there" — attribution lost with no way back.
            const writes: string[] = [];
            // Already a jest mock, so mockRestore() would leave it storing nothing for later tests.
            const storeItem = (AsyncStorage.setItem as jest.Mock).getMockImplementation();
            jest.spyOn(AsyncStorage, 'setItem').mockImplementation((key: string) => {
                writes.push(key);
                return Promise.resolve();
            });

            try {
                await getInstallAcquisition();

                expect(writes).toEqual(['therrInstallReferrer', 'therrInstallReferrerRead']);
            } finally {
                (AsyncStorage.setItem as jest.Mock).mockImplementation(storeItem);
            }
        });
    });
});

// "Get the app" on habits.therr.com/c/<token> (#2988): Play is the only thing that can say which
// challenge a fresh install came from.
describe('takeInstallChallengeToken', () => {
    const TOKEN = 'AbCdEf123456';
    const setReferrer = (referrer: string) => {
        (NativeModules as any).InstallReferrer = { getInstallReferrer: jest.fn().mockResolvedValue({ referrer }) };
    };

    beforeEach(async () => {
        await AsyncStorage.clear();
        Platform.OS = 'android';
        setReferrer(`challenge=${TOKEN}&utm_source=habits.therr.com&utm_medium=referral&utm_campaign=web-challenge`);
    });

    it('hands the challenge over once, so a later launch never re-opens it', async () => {
        await expect(takeInstallChallengeToken()).resolves.toBe(TOKEN);
        await expect(takeInstallChallengeToken()).resolves.toBeNull();
    });

    it('still works after sign-up has already read the referrer, and leaves the campaign intact', async () => {
        await expect(getInstallAcquisition()).resolves.toMatchObject({ utmCampaign: 'web-challenge' });
        await expect(takeInstallChallengeToken()).resolves.toBe(TOKEN);
    });

    it('is null for an install with no challenge', async () => {
        setReferrer(ATTRIBUTED);
        await expect(takeInstallChallengeToken()).resolves.toBeNull();
    });

    it('asks again on the next launch when Play did not answer', async () => {
        (NativeModules as any).InstallReferrer.getInstallReferrer.mockRejectedValueOnce(new Error('unavailable'));

        await expect(takeInstallChallengeToken()).resolves.toBeNull();
        await expect(takeInstallChallengeToken()).resolves.toBe(TOKEN);
    });

    it('does nothing on iOS, which has no install referrer', async () => {
        Platform.OS = 'ios';
        await expect(takeInstallChallengeToken()).resolves.toBeNull();
    });
});

// The Play button on habits.therr.com/invite/<user> (#3009). Before this, a friend who installed from
// an invite signed up with no connection to the person who asked them.
describe('the invite an install came from', () => {
    const TOKEN = '2b1f6a52-6f8e-4d3c-9a43-5d6c0b8b7e11';
    const CAMPAIGN = 'utm_source=habits.therr.com&utm_medium=referral&utm_campaign=web-invite';
    const setReferrer = (referrer: string) => {
        (NativeModules as any).InstallReferrer = { getInstallReferrer: jest.fn().mockResolvedValue({ referrer }) };
    };

    beforeEach(async () => {
        await AsyncStorage.clear();
        Platform.OS = 'android';
        setReferrer(`invite=maya&${CAMPAIGN}`);
    });

    it.each([
        ['invite=maya', 'https://habits.therr.com/invite/maya'],
        [`invite_token=${TOKEN}`, `https://habits.therr.com/invite/link/${TOKEN}`],
        [`pact=${TOKEN}`, `https://habits.therr.com/claim-pact/${TOKEN}`],
    ])('rebuilds the link the friend sent from %s', (param, expected) => {
        expect(parseInstallInviteUrl(`${param}&${CAMPAIGN}`)).toBe(expected);
    });

    it('rebuilds a username link the app\'s own link handler reads back', () => {
        expect(parseUsernameInviteUrl(parseInstallInviteUrl('invite=Maya.R-1'))).toBe('maya.r-1');
    });

    it.each([
        [ATTRIBUTED],
        [PLAY_ORGANIC],
        ['invite=..%2Fc%2FAbCdEf123456'],
        ['invite=maya%3Fnext%3Devil'],
        ['invite_token=not-a-token'],
        ['pact=not-a-token'],
        [''],
        [null],
    ])('is null for %s', (referrer) => {
        expect(parseInstallInviteUrl(referrer)).toBeNull();
    });

    it('hands the link over once', async () => {
        await expect(takeInstallInviteUrl()).resolves.toBe('https://habits.therr.com/invite/maya');
        await expect(takeInstallInviteUrl()).resolves.toBeNull();
    });

    it('asks again on the next launch when Play did not answer', async () => {
        (NativeModules as any).InstallReferrer.getInstallReferrer.mockRejectedValueOnce(new Error('unavailable'));

        await expect(takeInstallInviteUrl()).resolves.toBeNull();
        await expect(takeInstallInviteUrl()).resolves.toBe('https://habits.therr.com/invite/maya');
    });

    it('does nothing on iOS, which has no install referrer', async () => {
        Platform.OS = 'ios';
        await expect(takeInstallInviteUrl()).resolves.toBeNull();
    });

    it('keeps redeemable tokens out of the acquisition record, and the campaign in it', async () => {
        setReferrer(`invite_token=${TOKEN}&pact=${TOKEN}&${CAMPAIGN}`);
        const acquisition = await getInstallAcquisition();

        expect(acquisition).toMatchObject({ utmCampaign: 'web-invite', referrer: CAMPAIGN });
        expect(JSON.stringify(acquisition)).not.toContain(TOKEN);
        await expect(takeInstallInviteUrl()).resolves.toBe(`https://habits.therr.com/invite/link/${TOKEN}`);
    });
});
