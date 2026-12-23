import { NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Play Install Referrer -> the `userAcquisition` record the API already accepts.
 *
 * THE GAP THIS CLOSES
 * A Google App campaign sends the user to the Play Store. They never load a
 * page we control, so nothing sets a UTM in a browser and
 * `main."userAcquisition"` records nothing for a paid install — the account is
 * indistinguishable from an organic one, and every claim about what bought
 * users do is inference. The Play Install Referrer API is the one channel that
 * carries the campaign across that hop.
 *
 * The server half already exists and needs no change:
 * `sanitizeUserAcquisition` (users-service/store/UserAcquisitionStore.ts) drops
 * unknown keys and truncates to column width, and the registration handler
 * writes it fire-and-forget after the account exists.
 *
 * SHAPE PARITY
 * The object built here is `IUserAcquisition` from
 * therr-react/utilities/attribution.ts, minus the fields that only mean
 * something in a browser. It is constructed by hand rather than imported
 * because that module reaches for `window` and `sessionStorage` at call time.
 * Field names and caps are mirrored, and a test asserts they stay mirrored.
 *
 * EVERYTHING HERE IS ADVISORY
 * No Play services, an old Play Store, an organic install, a sideloaded debug
 * build, or storage failing all produce "no attribution", which is a normal and
 * correct answer. Nothing in this file may reject, and nothing may delay a
 * registration.
 */

/** Mirrors MAX_UTM_LENGTH in therr-react/utilities/attribution.ts. */
const MAX_UTM_LENGTH = 255;
/** Mirrors MAX_REFERRER_LENGTH. */
const MAX_REFERRER_LENGTH = 1024;

/**
 * Read once, ever. The referrer stays available from Play for the life of the
 * install, but a user can reach registration more than once (sign out, a failed
 * first attempt), and re-reading is a needless service binding each time. The
 * flag is separate from the value so "read it and there was nothing" is
 * distinguishable from "never read it".
 */
const STORAGE_KEY = 'therrInstallReferrer';
const STORAGE_READ_FLAG = 'therrInstallReferrerRead';
/** Set once the challenge in the referrer has been handed over, so a later launch never re-opens it. */
const STORAGE_CHALLENGE_TAKEN_FLAG = 'therrInstallReferrerChallengeTaken';
/** The invite link rebuilt from the referrer, until takeInstallInviteUrl hands it over. */
const STORAGE_INVITE_URL_KEY = 'therrInstallReferrerInviteUrl';

/**
 * How long to wait on Play before treating the read as a failure.
 *
 * `InstallReferrerClient` reports its outcomes through a listener, and the
 * listener is not guaranteed to fire: the binding can be accepted by a Play
 * Store that then never answers. The native side resolves the promise on every
 * outcome it is *told* about, but silence is not an outcome, and this promise is
 * awaited on the registration submit path with the button already disabled — an
 * unbounded wait there is a sign-up that never completes and cannot be retried
 * without killing the app.
 *
 * Timing out rejects rather than resolving null on purpose: the outer catch then
 * returns null without writing the read flag, so a device that was merely slow
 * gets another attempt instead of being cached as "no attribution" forever.
 */
const NATIVE_READ_TIMEOUT_MS = 3000;

const readWithTimeout = (read: Promise<any>): Promise<any> => new Promise((resolve, reject) => {
    const timer = setTimeout(
        () => reject(new Error('installReferrerTimeout')),
        NATIVE_READ_TIMEOUT_MS,
    );

    read.then(
        (value) => {
            clearTimeout(timer);
            resolve(value);
        },
        (error) => {
            clearTimeout(timer);
            reject(error);
        },
    );
});

export interface IMobileUserAcquisition {
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    utmContent?: string;
    utmTerm?: string;
    referrer?: string;
    surface: 'mobile';
}

const UTM_KEYS: [keyof IMobileUserAcquisition, string][] = [
    ['utmSource', 'utm_source'],
    ['utmMedium', 'utm_medium'],
    ['utmCampaign', 'utm_campaign'],
    ['utmContent', 'utm_content'],
    ['utmTerm', 'utm_term'],
];

/** GA4/Play's "no value" placeholder, raw, unparenthesized or still URL-encoded. */
const NOT_SET_RE = /^\(?not( |%20|\+)set\)?$/i;

const HABITS_ORIGIN = 'https://habits.therr.com';
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const INVITE_USER_NAME_RE = /^[a-z0-9._-]{1,64}$/i;

/**
 * Parameters that let whoever holds them redeem an invite. They are kept out of the acquisition
 * record, which is sent to the server and stored as marketing data.
 */
const INVITE_SECRET_PARAM_RE = /^(invite_token|pact)=/;

const withoutInviteSecrets = (raw: string): string => raw
    .split('&')
    .filter((pair) => !INVITE_SECRET_PARAM_RE.test(pair))
    .join('&');

/**
 * The invite link this install came from, rebuilt from the referrer, or null.
 *
 * habits.therr.com's invite pages put the invite in their store link (therr-client-web
 * `views/partials/habitsAttribution.hbs`), because the link itself is gone once the friend is in the
 * Play Store. Handing back a link rather than its parts means Layout's link handler decides what an
 * invite does, once, however it arrived. Anyone can write a store link, so each value has to have
 * the shape the site mints.
 */
export const parseInstallInviteUrl = (referrer?: string | null): string | null => {
    const params = new URLSearchParams(typeof referrer === 'string' ? referrer.trim() : '');
    const inviteToken = params.get('invite_token') || '';
    const pactToken = params.get('pact') || '';
    const userName = params.get('invite') || '';

    if (UUID_V4_RE.test(inviteToken)) return `${HABITS_ORIGIN}/invite/link/${inviteToken}`;
    if (UUID_V4_RE.test(pactToken)) return `${HABITS_ORIGIN}/claim-pact/${pactToken}`;
    if (INVITE_USER_NAME_RE.test(userName)) return `${HABITS_ORIGIN}/invite/${userName}`;

    return null;
};

const truncate = (value: string | null | undefined, max: number): string | undefined => {
    if (!value) return undefined;
    const trimmed = String(value).trim();
    return trimmed ? trimmed.slice(0, max) : undefined;
};

/**
 * Turn Play's referrer string into an acquisition record, or null.
 *
 * The string is `application/x-www-form-urlencoded`, e.g.
 *   utm_source=google-play&utm_medium=organic
 *   utm_source=google&utm_medium=cpc&utm_campaign=fwh-app-us-installs-2026q3
 *
 * An organic install — `utm_source=google-play&utm_medium=organic`, Play's own
 * value for someone who browsed the store — IS recorded, as `google-play /
 * organic` with no campaign (#3384). It used to be dropped, which made "organic
 * install" look exactly like "attribution was never captured" in
 * `main."userAcquisition"`. It carries no `utmCampaign`, so the per-campaign
 * reads (which filter on that column) still never see it.
 *
 * "Nothing" is still null: an empty string, Play's bare `not set` / `not%20set`,
 * and a referrer whose every parameter is a `(not set)` placeholder.
 *
 * Exported and pure so the parsing rules are testable without an emulator,
 * which is the only way they get tested at all.
 */
export const parseInstallReferrer = (referrer?: string | null): IMobileUserAcquisition | null => {
    const raw = typeof referrer === 'string' ? referrer.trim() : '';

    if (!raw || NOT_SET_RE.test(raw)) return null;

    const acquisition: IMobileUserAcquisition = { surface: 'mobile' };
    // Parsed at full length, and only what is *kept* is capped below. Truncating
    // first would cut a parameter in half whenever the referrer ran past the
    // column width — and a half-read `utm_campaign` is not a shorter campaign
    // name, it is a campaign name that never existed, which is worse than
    // recording nothing.
    //
    // URLSearchParams handles the + -> space and percent decoding that a manual
    // split does not, and is available in React Native's runtime.
    const params = new URLSearchParams(raw);

    // `utm_source=(not%20set)&utm_medium=(not%20set)` says nothing at all; storing it
    // made rows look attributed that were not (#3384).
    const values = Array.from(params.values()).map((value) => value.trim());
    if (values.length && values.every((value) => NOT_SET_RE.test(value))) {
        return null;
    }

    UTM_KEYS.forEach(([field, param]) => {
        const value = truncate(params.get(param), MAX_UTM_LENGTH);
        if (value && !NOT_SET_RE.test(value)) {
            (acquisition as any)[field] = value;
        }
    });

    // Kept whether or not a campaign was found. An unrecognised referrer is
    // still evidence about where installs come from, and the column exists.
    acquisition.referrer = truncate(withoutInviteSecrets(raw), MAX_REFERRER_LENGTH);

    return acquisition;
};

/**
 * The install referrer for this device, read from Play at most once.
 *
 * Android only: iOS has no equivalent and the module is not registered there.
 * Resolves null on every failure path — see the module docstring.
 */
export const getInstallAcquisition = async (): Promise<IMobileUserAcquisition | null> => {
    if (Platform.OS !== 'android') return null;

    try {
        const alreadyRead = await AsyncStorage.getItem(STORAGE_READ_FLAG);

        if (alreadyRead) {
            const cached = await AsyncStorage.getItem(STORAGE_KEY);
            return cached ? JSON.parse(cached) : null;
        }

        const pendingRead = NativeModules.InstallReferrer?.getInstallReferrer?.();
        const result = pendingRead ? await readWithTimeout(Promise.resolve(pendingRead)) : null;
        const acquisition = parseInstallReferrer(result?.referrer);
        const inviteUrl = parseInstallInviteUrl(result?.referrer);

        // Value first, flag second. The flag is what makes this read happen once
        // ever, so writing it before the value it vouches for means a process
        // killed between the two lands on "already read, nothing there" and
        // discards a paid install's attribution permanently. In this order the
        // same kill leaves the flag unset and the next launch simply reads Play
        // again, which is the cheap half of the pair.
        if (acquisition) {
            await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(acquisition));
        }
        if (inviteUrl) {
            await AsyncStorage.setItem(STORAGE_INVITE_URL_KEY, inviteUrl);
        }
        await AsyncStorage.setItem(STORAGE_READ_FLAG, 'true');

        return acquisition;
    } catch {
        // A missing module, a disabled Play Store, storage refusing to write.
        // None of them is a reason to fail whatever asked for this.
        return null;
    }
};

/**
 * The join-by-link challenge this install came from, handed over at most once.
 *
 * "Get the app" on habits.therr.com/c/<token> puts `challenge=<token>` in the store link's
 * referrer (therr-client-web `views/partials/habitsAttribution.hbs`), because the link itself
 * is gone once the visitor is in the Play Store. Returned raw: the caller checks its shape, since
 * anyone can put anything in a store link.
 */
export const takeInstallChallengeToken = async (): Promise<string | null> => {
    if (Platform.OS !== 'android') return null;

    try {
        if (await AsyncStorage.getItem(STORAGE_CHALLENGE_TAKEN_FLAG)) return null;

        const acquisition = await getInstallAcquisition();

        // Play did not answer this time. Leave the token unclaimed so the next launch asks again.
        if (!await AsyncStorage.getItem(STORAGE_READ_FLAG)) return null;

        await AsyncStorage.setItem(STORAGE_CHALLENGE_TAKEN_FLAG, 'true');

        return new URLSearchParams(acquisition?.referrer || '').get('challenge');
    } catch {
        return null;
    }
};

/**
 * The friend's invite link this install came from, handed over at most once: on a later launch the
 * user may be signing in to some other account.
 */
export const takeInstallInviteUrl = async (): Promise<string | null> => {
    if (Platform.OS !== 'android') return null;

    try {
        await getInstallAcquisition();

        const inviteUrl = await AsyncStorage.getItem(STORAGE_INVITE_URL_KEY);
        if (inviteUrl) {
            await AsyncStorage.removeItem(STORAGE_INVITE_URL_KEY);
        }

        return inviteUrl;
    } catch {
        return null;
    }
};
