import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * One policy every upsell surface consults (#3276) — "Duolingo-style, never
 * bothersome". Optimise for trust, not ARPU: ask after a win, never in the way.
 *
 *   - Never on the check-in tap itself (`isCheckinTap`): an ask may follow a
 *     completed check-in, never precede or interrupt one.
 *   - Never during the user's first 3 check-in days — the habit is not formed yet.
 *     The one exception is `capacity` at the actual wall (`isAtWall`): that is not a
 *     pitch but the explanation of why they cannot add a habit.
 *   - At most one upsell impression per app session.
 *   - At most one *interstitial* (an ask placed on a win screen: milestone, recap,
 *     freeze spent, first check-in after a reset) per 7 days.
 *   - After 3 dismissals, quiet for 30 days. Dismissals then reset.
 *
 * `canShowUpsell` is pure; the state lives in AsyncStorage (per device, which is
 * the right scope for "do not nag this person on this phone") and in a module
 * variable for the per-session cap.
 *
 * Never paywalling a friend accepting a pact is enforced by not giving that path a
 * moment here at all.
 */

export type UpsellMoment =
    | 'milestone'
    | 'freeze-spent'
    | 'streak-reset'
    | 'weekly-recap'
    | 'capacity';

export const INTERSTITIAL_MOMENTS: UpsellMoment[] = ['milestone', 'freeze-spent', 'streak-reset', 'weekly-recap'];

export const UPSELL_MIN_CHECKIN_DAYS = 3;
export const INTERSTITIAL_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
export const DISMISSALS_BEFORE_QUIET = 3;
export const QUIET_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;

export const UPSELL_STATE_STORAGE_KEY = 'habitsUpsellPolicyState';

/**
 * Same key `habitCheckinMoments.recordCheckinDay` writes. Not imported from there:
 * that module pulls in the permissions orchestrator (a native module), and every
 * screen that consults this policy would then need it mocked in tests.
 */
export const CHECKIN_DAYS_STORAGE_KEY = 'habitCheckinDaysState';

export interface IUpsellState {
    lastInterstitialAt: number | null;
    dismissCount: number;
    quietUntil: number | null;
}

export const EMPTY_UPSELL_STATE: IUpsellState = {
    lastInterstitialAt: null,
    dismissCount: 0,
    quietUntil: null,
};

export interface IUpsellContext {
    moment: UpsellMoment;
    now: number;
    checkinDayCount: number;
    /** An impression has already been shown this app session. */
    hasShownThisSession: boolean;
    /** Rendering in response to the check-in tap itself. */
    isCheckinTap?: boolean;
    /** `capacity` only: the user is at the limit, not merely near it. */
    isAtWall?: boolean;
}

export type UpsellDecision = { show: true } | { show: false; reason: string };

export const canShowUpsell = (state: IUpsellState, context: IUpsellContext): UpsellDecision => {
    const { moment, now } = context;

    if (context.isCheckinTap) {
        return { show: false, reason: 'checkin-tap' };
    }
    if (state.quietUntil && now < state.quietUntil) {
        return { show: false, reason: 'quiet-period' };
    }
    if (context.checkinDayCount < UPSELL_MIN_CHECKIN_DAYS && !(moment === 'capacity' && context.isAtWall)) {
        return { show: false, reason: 'too-early' };
    }
    if (context.hasShownThisSession) {
        return { show: false, reason: 'session-cap' };
    }
    if (INTERSTITIAL_MOMENTS.includes(moment)
        && state.lastInterstitialAt
        && now - state.lastInterstitialAt < INTERSTITIAL_INTERVAL_MS) {
        return { show: false, reason: 'interstitial-cap' };
    }
    return { show: true };
};

export const applyImpression = (state: IUpsellState, moment: UpsellMoment, now: number): IUpsellState => (
    INTERSTITIAL_MOMENTS.includes(moment) ? { ...state, lastInterstitialAt: now } : state
);

export const applyDismissal = (state: IUpsellState, now: number): IUpsellState => {
    const dismissCount = state.dismissCount + 1;
    if (dismissCount >= DISMISSALS_BEFORE_QUIET) {
        return { ...state, dismissCount: 0, quietUntil: now + QUIET_PERIOD_MS };
    }
    return { ...state, dismissCount };
};

// ---- Storage and session (thin, best effort) ----

let sessionImpressionShown = false;
/** Moments granted this session: a surface that remounts keeps its slot. */
const grantedThisSession = new Set<UpsellMoment>();

const isValidState = (parsed: any): parsed is IUpsellState => !!parsed
    && typeof parsed.dismissCount === 'number';

export const loadUpsellState = async (): Promise<IUpsellState> => {
    try {
        const raw = await AsyncStorage.getItem(UPSELL_STATE_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return isValidState(parsed) ? { ...EMPTY_UPSELL_STATE, ...parsed } : EMPTY_UPSELL_STATE;
    } catch {
        return EMPTY_UPSELL_STATE;
    }
};

const saveUpsellState = async (state: IUpsellState) => {
    try {
        await AsyncStorage.setItem(UPSELL_STATE_STORAGE_KEY, JSON.stringify(state));
    } catch {
        // Best effort: a lost write costs one extra ask at most.
    }
};

const loadCheckinDayCount = async (): Promise<number> => {
    try {
        const raw = await AsyncStorage.getItem(CHECKIN_DAYS_STORAGE_KEY);
        const count = raw ? Number(JSON.parse(raw)?.dayCount) : 0;
        return Number.isFinite(count) ? count : 0;
    } catch {
        return 0;
    }
};

/**
 * Ask the policy, and — when it says yes — claim the impression (session cap and
 * interstitial stamp) in the same step, so two surfaces mounting together cannot
 * both show.
 */
export const requestUpsellSlot = async (
    moment: UpsellMoment,
    options: { isAtWall?: boolean; isCheckinTap?: boolean; now?: number } = {},
): Promise<boolean> => {
    const now = options.now ?? Date.now();
    if (grantedThisSession.has(moment)) {
        return true;
    }
    if (sessionImpressionShown) {
        return false;
    }
    const [state, checkinDayCount] = await Promise.all([loadUpsellState(), loadCheckinDayCount()]);
    const decision = canShowUpsell(state, {
        moment,
        now,
        checkinDayCount,
        hasShownThisSession: sessionImpressionShown,
        isAtWall: options.isAtWall,
        isCheckinTap: options.isCheckinTap,
    });
    if (!decision.show) {
        return false;
    }
    sessionImpressionShown = true;
    grantedThisSession.add(moment);
    await saveUpsellState(applyImpression(state, moment, now));
    return true;
};

export const recordUpsellDismissal = async (moment: UpsellMoment, now: number = Date.now()): Promise<void> => {
    grantedThisSession.delete(moment);
    const state = await loadUpsellState();
    await saveUpsellState(applyDismissal(state, now));
};

/** Test seam. */
export const resetUpsellSessionForTests = () => {
    sessionImpressionShown = false;
    grantedThisSession.clear();
};
