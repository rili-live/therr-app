import {
    getAnalytics, logEvent, setUserId, setUserProperties,
} from '@react-native-firebase/analytics';
import { hasHabitsPremiumEntitlement } from 'therr-js-utilities/constants';

/**
 * The one way this app records an analytics event.
 *
 * WHY IT IS A HELPER RATHER THAN A CALL
 * Every call site wants the same two things and neither is the default:
 *
 *   1. **Failure is swallowed, synchronous and asynchronous alike.** `logEvent`
 *      rejects when the SDK has not finished initializing, when the device has
 *      no Play services, and when the user has opted out of collection. It also
 *      *throws*, before it ever returns a promise, on a name it considers
 *      reserved or malformed — and `getAnalytics()` throws outright when the
 *      default Firebase app has not been created yet, which on Android is a
 *      cold-start race rather than a configuration error. A `.catch()` alone
 *      only covers the rejecting half; the throwing half would escape into
 *      whatever called this. That matters because the call sites are a
 *      check-in's `.then()`, a purchase's success path, and the paywall's
 *      `componentDidMount`: an escape there does not lose an event, it fails a
 *      check-in the server already recorded, or blanks the one screen the app
 *      earns money on. None of those is an error the user caused or could act
 *      on. Measurement never gets to break the thing it measures.
 *   2. **Undefined params are dropped.** Nearly every event here carries
 *      `userId`, read off a user record that a background or push-driven path
 *      may not have loaded yet. Firebase records `undefined` as the string
 *      "undefined" rather than omitting the key, which quietly turns a missing
 *      value into a populated wrong one — and a funnel grouped on it then
 *      reports a cohort that does not exist.
 *   3. **Booleans are sent as strings.** Firebase's own typed event-parameter
 *      interfaces constrain a custom param to `string | number`
 *      (`EventParams[key]` in `@react-native-firebase/analytics`), and the
 *      Android bridge hands a JS boolean to `FirebaseAnalytics.logEvent` as
 *      `Bundle.putBoolean`, which is outside the set the SDK accepts. Nothing
 *      rejects: the library's own docs note that parameter limits are applied
 *      "during cloud processing" and that "the errors will not be seen as
 *      Promise rejections", so an unsupported param is dropped somewhere
 *      between the device and the report. `hasProof` and `isRecovery` would
 *      simply never arrive, and their absence is indistinguishable in GA4 from
 *      an event nobody fired. Coercing here keeps every call site writing the
 *      boolean it means.
 *
 * Written out at each call site these are easy to get subtly different, and
 * the difference is invisible until a report is already wrong.
 */
export const logAppEvent = (name: string, params: Record<string, any> = {}): void => {
    try {
        const defined = Object.keys(params).reduce((acc: Record<string, any>, key) => {
            const value = params[key];
            if (value !== undefined && value !== null) {
                // See note 3 above. Only booleans are rewritten — a number stays a
                // number, because GA4 can only aggregate (sum, average) a param it
                // received as one, and `value` on the purchase event is the whole
                // reason that event carries a value at all.
                acc[key] = typeof value === 'boolean' ? String(value) : value;
            }
            return acc;
        }, {});

        logEvent(getAnalytics(), name, defined).catch((err) => console.log(err));
    } catch (err) {
        // Deliberately the same treatment as a rejection: log it and return.
        // See the note above on why a throw here must not reach the caller.
        console.log(err);
    }
};

/**
 * The ISO week a timestamp falls in, as `2026-W48`, or undefined for a missing or invalid date.
 * Used for `signup_week`, so GA4 cohorts line up with the server's weekly engaged-users series
 * (scripts/retention-report § 7), which is also by ISO week.
 */
export const toIsoWeek = (value?: string | Date | null): string | undefined => {
    if (!value) {
        return undefined;
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return undefined;
    }
    const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const weekday = day.getUTCDay() || 7;
    day.setUTCDate(day.getUTCDate() + 4 - weekday);
    const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
    const week = Math.ceil(((day.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
    return `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
};

/**
 * The user properties GA4 segments by (#3272). Values are strings or null — GA4 user properties are
 * strings, and null clears one — and a property this caller does not know is left out entirely, so
 * Layout (which knows the account) and the Habits dashboard (which knows the pacts) can each set
 * their half without erasing the other's.
 */
export const buildAnalyticsUserProperties = ({
    accessLevels,
    createdAt,
    hasActivePact,
}: {
    accessLevels?: string[] | null;
    createdAt?: string | Date | null;
    hasActivePact?: boolean;
}): Record<string, string | null> => ({
    ...(accessLevels !== undefined ? { is_entitled: String(hasHabitsPremiumEntitlement(accessLevels || [])) } : {}),
    ...(createdAt !== undefined ? { signup_week: toIsoWeek(createdAt) || null } : {}),
    ...(hasActivePact !== undefined ? { has_active_pact: String(hasActivePact) } : {}),
});

/**
 * Tie this install's events to the signed-in account (#3272). Without a user id GA4 counts
 * installs, not people, so one person on two phones read as two engaged users and a reinstall as a
 * new one. Failure is swallowed for the same reasons as `logAppEvent`.
 */
export const setAnalyticsUser = (userId: string | null | undefined, properties: Record<string, string | null> = {}): void => {
    try {
        const analytics = getAnalytics();
        setUserId(analytics, userId ? String(userId) : null).catch((err) => console.log(err));
        if (Object.keys(properties).length) {
            setUserProperties(analytics, properties).catch((err) => console.log(err));
        }
    } catch (err) {
        console.log(err);
    }
};

/** Set user properties alone, leaving the user id as it is. */
export const setAnalyticsUserProperties = (properties: Record<string, string | null>): void => {
    if (!Object.keys(properties).length) {
        return;
    }
    try {
        setUserProperties(getAnalytics(), properties).catch((err) => console.log(err));
    } catch (err) {
        console.log(err);
    }
};

/**
 * Whether a check-in response is the day's first completion of that habit, as opposed to a re-save
 * (a note or photo added to a check-in already made). The service answers a first completion with
 * its freeze accounting (`graceDaysConsumed`, always a number on that path) and a re-save without it
 * (users-service `habitCheckins.ts`). Used so an event is logged once per check-in, not per save.
 */
export const isFirstCompletionResponse = (checkin: any): boolean => (
    checkin?.status === 'completed' && typeof checkin?.graceDaysConsumed === 'number'
);

export default logAppEvent;
