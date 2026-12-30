import React from 'react';
import {
    AppState, AppStateStatus, BackHandler, Platform, View, Text, Pressable,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { BrandVariations, FeatureFlags, HABITS_FREE_HABIT_LIMIT, hasHabitsPremiumEntitlement } from 'therr-js-utilities/constants';
import { HabitActions } from 'therr-react/redux/actions';
import { HabitCheckinsService, UsersService } from 'therr-react/services';
import { getLeaderboardLeagues } from 'therr-js-utilities/config';
import {
    HabitsActionTypes, IUserState, IHabitsState, IHabitGoal, IHabitCheckin, IStreak, IPact, IPactNudgeResult, IUserHabit,
} from 'therr-react/types';
import { FlatList, RefreshControl } from 'react-native-gesture-handler';
import Toast from 'react-native-toast-message';
import AsyncStorage from '@react-native-async-storage/async-storage';
import MainButtonMenu from '../../components/ButtonMenu/MainButtonMenu';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import TherrIcon from '../../components/TherrIcon';
import UsersActions from '../../redux/actions/UsersActions';
import translator from '../../utilities/translator';
import getDeviceTimeZone from '../../utilities/deviceTimeZone';
import permissions from '../../utilities/permissionsOrchestrator';
import isPactInviteAwaitingResponse from '../../utilities/pactInviteState';
import { buildStyles } from '../../styles';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { buildStyles as buildHabitStyles } from '../../styles/habits';
import { buildStyles as buildConfirmModalStyles } from '../../styles/modal/confirmModal';
import { buildStyles as buildButtonsStyles } from '../../styles/buttons';
import BaseStatusBar from '../../components/BaseStatusBar';
import ConfirmModal from '../../components/Modals/ConfirmModal';
import {
    DoneHabitRow, HabitCard, HabitsListLoader, HabitsLoadFailed, NewPactButton, PactCard, PactRow, SentInviteCard, UpgradeNudgeCard, UpsellGate,
} from '../../components/Habits';
import { ensurePurchaseRecovery } from '../../utilities/purchaseRecovery';
import { getHabitCapacityNudge, isUpgradePurchasable, readHabitCapacity } from '../../utilities/upgradeNudge';
import {
    clearPendingStreakRepair, getRepairHoursLeft, IPendingStreakRepair, isNothingToRepairError, loadPendingStreakRepair,
    readStreakBroken, rememberStreakBroken, requestStreakRepair, savePendingStreakRepair,
} from '../../utilities/streakRepair';
import { getFreezeConsumed, getStreakSavedByFreeze } from '../../utilities/streakFreezes';
import { getApiErrorMessage, readApiError } from '../../utilities/apiErrorMessage';
import { getHabitCapPaywallParams } from '../../utilities/habitCapPaywall';
import {
    getSoloGraceCountdownDays,
    readSoloGraceEnded,
    soloGraceCountdownKey,
    readSoloGraceLockOnCheckin,
    shouldPromptInviteAfterCheckin,
} from '../../utilities/soloGrace';
import celebrationQueue, { enqueueStreakCelebration } from '../../utilities/celebrationQueue';
import PactOnboardingGuard from '../../components/Habits/PactOnboardingGuard';
import { buildAnalyticsUserProperties, logAppEvent, setAnalyticsUserProperties } from '../../utilities/analyticsEvents';
import { toLocalDateKey } from '../../utilities/localDateKey';
import {
    drainCheckinQueue, enqueueCheckin, isRefusedCheckinError, isTransientCheckinError,
} from '../../utilities/checkinQueue';
import { onReconnect } from '../../utilities/reconnectListeners';
import { applyOptimisticStreak, buildOptimisticCheckin, withoutOptimisticCheckin } from './optimisticCheckin';
import { onHabitCheckinCompleted } from '../../utilities/habitCheckinMoments';
import { DURATION, showToast } from '../../utilities/toasts';
import {
    canManagePactMembers, countTodayProgress, getNonTerminalPactMemberIds, getOtherMemberNames, getRecentlyEndedPact,
    IHabitWithPactState, isPactSuperseded, splitHabitsByPactState,
} from './pactState';
import HabitsDashboardHeader from '../../components/Habits/HabitsDashboardHeader';
import PactInviteBanner from '../../components/Habits/PactInviteBanner';
import HabitGlyph from '../../components/Habits/HabitGlyph';
import EndedPactRenewRow from '../../components/Habits/EndedPactRenewRow';
import type { PactGroupRowPosition } from '../../components/Habits/SentInviteCard';
import OpenPactsEntryCard from '../../components/Habits/OpenPactsEntryCard';
import { checkOpenPactsSupported } from '../../utilities/openPactsSupport';
import { CHECKIN_SETTLE_MS } from '../../components/Motion/motion';
import SlidingCell from '../../components/Motion/SlidingCell';
import {
    getHabitRisk, getSlippingReason, HabitRisk, sortByHabitRisk,
} from './habitRisk';
import { fromGoal } from '../Pacts/cadenceOptions';
import { isCheckinStreakUnit } from '../../components/Habits/StreakWidget';
import { getOpenPause } from './habitPause';
import { getNudgeErrorMessage, getNudgeOutcomeToast } from '../Pacts/nudgeOutcome';
import { getSoloUnlockProgress } from '../../utilities/soloHabitUnlock';
import getConfig from '../../utilities/getConfig';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';
import { getLeagueNameKey, ILeaderboardClimb } from '../Leaderboard/leagues';
import {
    buildHabitsWidgetSnapshot,
    getDueWeekdays,
    getStakeVerdict,
    IHabitsWidgetBoards,
    isHabitsWidgetSupported,
    publishHabitsWidget,
    WIDGET_TOP_ROWS,
} from '../../utilities/habitsWidget';

/**
 * The habits dashboard and the pacts list used to be two screens showing two
 * views of the same data. They became one screen with four segments — Habits,
 * Invites, Sent and All — which mixed two different things in one control: a
 * filter over the user's habits, and three inboxes of pacts. "Habits" repeated
 * the screen's title, "All" never said whether it meant habits or pacts, and the
 * only count shown was on Sent, the one list the user could do nothing about.
 *
 * Now the segmented control asks one question — what is left today — and filters
 * only the habit list: To do, Done and All, whose counts add up to the header
 * ring. Pacts moved behind the header's Pacts button into a view of their own,
 * with invites to answer first, invites sent second, and every pact after. An
 * invite waiting on the user is also a card at the top of the habit list, since
 * it is the one thing on the screen that needs an answer.
 */
export type HabitsTab = 'todo' | 'done' | 'allHabits' | 'pacts';

/** The habit filters, in segment order. 'pacts' is a view of its own, not a segment. */
export const HABIT_FILTERS: HabitsTab[] = ['todo', 'done', 'allHabits'];

export const TAB_LABEL_KEYS: Record<string, string> = {
    todo: 'pages.habits.tabs.todo',
    done: 'pages.habits.tabs.done',
    allHabits: 'pages.habits.tabs.all',
};

/**
 * `initialTab` values from before the redesign, still sent by push-notification
 * routing (Layout.tsx), the tab bar's badge state, the pact preview overlay and
 * any in-flight notification tapped after an upgrade. The three pact segments
 * all land on the Pacts view, which lists all three; 'habits', and the pacts
 * list's even older 'active', land on To do.
 */
const LEGACY_PACT_TABS = ['pending', 'outgoing', 'all'];

export const normalizeInitialTab = (initialTab?: string): HabitsTab => {
    if (HABIT_FILTERS.includes(initialTab as HabitsTab) || initialTab === 'pacts') {
        return initialTab as HabitsTab;
    }
    if (initialTab && LEGACY_PACT_TABS.includes(initialTab)) {
        return 'pacts';
    }

    return 'todo';
};

/** Risks that leave a live habit off To do: nothing more is asked of it today. */
const NOT_OPEN_TODAY = new Set<HabitRisk | undefined>(['done', 'paused', 'restDay']);

/**
 * How long after a celebration closes the dashboard may take to regain focus and still show a
 * rank-up that was waiting on it. Past this the user went somewhere else, and it is dropped.
 */
const RANK_UP_REFOCUS_MS = 2000;

/**
 * Whether anything `countTodayProgress` reads has changed: today's check-ins (the "2") and the
 * four lists `splitHabitsByPactState` derives the checkin-able habits from (the "3"). Reference
 * comparisons, like the habits memo — every reducer case that changes one replaces it.
 */
const TODAY_PROGRESS_INPUTS = ['todayCheckins', 'habitGoals', 'activePacts', 'pacts', 'userHabits'] as const;

export const didTodayProgressInputsChange = (prevHabits: any, nextHabits: any): boolean => TODAY_PROGRESS_INPUTS
    .some((key) => prevHabits?.[key] !== nextHabits?.[key]);

type IHabitsRow =
    | { key: string; kind: 'sectionTitle'; title: string }
    | { key: string; kind: 'habit'; entry: IHabitWithPactState; isAwaitingPartner: boolean; risk?: HabitRisk; isSettling?: boolean };

/** A row of the Pacts view: a section title, or a pact shown as an invite to answer, a sent invite or a pact. */
type IPactsRow =
    | { key: string; kind: 'sectionTitle'; title: string }
    | { key: string; kind: 'pact'; pact: IPact; variant: 'incoming' | 'outgoing' | 'other'; groupPosition?: PactGroupRowPosition };

/** The live habits' order, frozen while a check-in's own animation plays. Replaced, never mutated. */
interface IOrderHold {
    /** Goal ids, top first, as they were when the first of these check-ins was tapped. */
    goalIds: string[];
    /** The habits just checked in. */
    settlingGoalIds: string[];
}

interface IHabitsDashboardDispatchProps {
    getUserGoals: Function;
    getTodayCheckins: Function;
    getActiveStreaks: Function;
    getActivePacts: Function;
    getUserPacts: Function;
    getPendingInvites: Function;
    getUserHabitEligibility: Function;
    getUserHabits: Function;
    getDailyStreak?: Function;
    getLifetimeOffer?: Function;
    getPremiumOffer?: Function;
    verifyLifetimePurchase?: Function;
    verifyPremiumPurchase?: Function;
    createCheckin: Function;
    // Optional so a caller without the local writes (tests, an older connect) still checks in.
    markCheckinOptimistic?: Function;
    replaceTodayCheckins?: Function;
    replaceActiveStreaks?: Function;
    acceptPact: Function;
    declinePact: Function;
    nudgePact: Function;
    renewPact: Function;
    archiveUserHabit: Function;
    continueSoloUserHabit: Function;
    // Optional for the same reason as the local writes above.
    getMe?: Function;
}

interface IStoreProps extends IHabitsDashboardDispatchProps {
    user: IUserState;
    habits: IHabitsState;
    isConnected?: boolean;
}

export interface IHabitsDashboardProps extends IStoreProps {
    navigation: any;
    route?: { params?: { initialTab?: string; tabRequestId?: number } };
}

interface IHabitsDashboardState {
    isRefreshing: boolean;
    /** The running refresh was started by pulling the list down (see `handlePullToRefresh`). */
    isPullRefresh: boolean;
    /**
     * Whether the first fetch has settled. Distinct from `isRefreshing`, which is also true
     * during a pull-to-refresh — where the empty state should stay put rather than flicker
     * back to a loader under the user's finger.
     */
    hasFetched: boolean;
    /**
     * The same for the Pacts view, whose rows come from the pacts and the invites instead (#3945).
     * Once `loaded`, a later refresh that fails does not take it back.
     */
    pactsLoad: 'loading' | 'loaded' | 'failed';
    activeTab: HabitsTab;
    checkinLoadingIds: Set<string>;
    /** Check-ins whose undo request is in flight (#3458), keyed by check-in id. */
    undoingCheckinIds: Set<string>;
    respondingPactId: string | null;
    renewingPactId: string | null;
    nudgingPactId: string | null;
    /** The last delivered nudge, so its card plays the poke (#3423). */
    nudgePoke?: { pactId: string; key: number };
    /** Partners a nudge could not reach, so their card stops offering one (#3885). */
    unreachablePartnerIds: string[];
    pactIdPendingDecline: string | null;
    // The awaiting-partner habit whose "continue solo" / "archive" request is in
    // flight, keyed by goal id so its card can show a spinner while both buttons
    // are disabled.
    awaitingActionGoalId: string | null;
    // The tracking row queued for archive confirmation, or null when the modal is
    // closed.
    habitPendingArchive: IUserHabit | null;
    /**
     * The user's standing this week, for the leaderboard row on the progress card: their rank
     * in their own league while leagues run (`leagueId` set), else on the global board
     * (`leagueId` null). Null until it loads, and kept at its last value when a refresh fails.
     */
    weeklyRank: { rank: number; points: number; leagueId: string | null } | null;
    /** A streak a check-in just reset that Streak Shield (Plus) can still restore. */
    pendingStreakRepair: IPendingStreakRepair | null;
    isRepairingStreak: boolean;
    /** Bumped by a check-in made on this screen; the header's companion hops, or dances on the last. */
    companionHopSignal: number;
    companionDanceSignal: number;
    /** Whether the open-pacts entry card may show; see utilities/openPactsSupport. */
    isOpenPactSupported: boolean;
    /**
     * Invites the user answered "Not now" on this visit: their banner stays hidden until the
     * screen is next mounted. The invites themselves stay in the Pacts view and on the badge.
     */
    dismissedInviteIds: string[];
}

const mapStateToProps = (state: any) => ({
    user: state.user,
    habits: state.habits,
    // Undo on a done row is disabled offline (#3458). Unknown counts as online: the request then
    // fails and rolls back, which is still honest.
    isConnected: state.network?.isConnected !== false,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    getUserGoals: HabitActions.getUserGoals,
    getTodayCheckins: HabitActions.getTodayCheckins,
    getActiveStreaks: HabitActions.getActiveStreaks,
    getActivePacts: HabitActions.getActivePacts,
    getUserPacts: HabitActions.getUserPacts,
    getPendingInvites: HabitActions.getPendingInvites,
    getUserHabitEligibility: HabitActions.getUserHabitEligibility,
    getUserHabits: HabitActions.getUserHabits,
    getDailyStreak: HabitActions.getDailyStreak,
    getLifetimeOffer: HabitActions.getLifetimeOffer,
    getPremiumOffer: HabitActions.getPremiumOffer,
    verifyLifetimePurchase: HabitActions.verifyLifetimePurchase,
    verifyPremiumPurchase: HabitActions.verifyPremiumPurchase,
    createCheckin: HabitActions.createCheckin,
    // Local-only writes for the optimistic check-in (#3282): mark it done before the request,
    // and put the previous lists back if the server refuses it.
    markCheckinOptimistic: (data: any) => ({ type: HabitsActionTypes.CREATE_CHECKIN, data }),
    replaceTodayCheckins: (data: any) => ({ type: HabitsActionTypes.GET_TODAY_CHECKINS, data }),
    replaceActiveStreaks: (data: any) => ({ type: HabitsActionTypes.GET_ACTIVE_STREAKS, data }),
    acceptPact: HabitActions.acceptPact,
    declinePact: HabitActions.declinePact,
    nudgePact: HabitActions.nudgePact,
    renewPact: HabitActions.renewPact,
    archiveUserHabit: HabitActions.archiveUserHabit,
    continueSoloUserHabit: HabitActions.continueSoloUserHabit,
    getMe: UsersActions.getMe,
}, dispatch);

// Shared identity for every "not loaded yet" list read by the habits memo below.
const EMPTY_LIST: any[] = [];

/** A row's place in a run of `count` rows drawn as one card. */
const getGroupPosition = (index: number, count: number): PactGroupRowPosition => {
    if (count <= 1) {
        return 'only';
    }
    if (index === 0) {
        return 'first';
    }
    return index === count - 1 ? 'last' : 'middle';
};

export class HabitsDashboard extends React.Component<IHabitsDashboardProps, IHabitsDashboardState> {
    private translate: (key: string, params?: any) => string;
    private theme = buildStyles();
    private themeMenu = buildMenuStyles();
    private themeHabits = buildHabitStyles();
    private themeConfirmModal = buildConfirmModalStyles();
    private themeButtons = buildButtonsStyles();
    private unsubscribeNavigationListener: any;

    private unsubscribeBlurListener: any;

    /** True from a mount in front until its first focus or blur event; see `handleFocus`. */
    private isAwaitingMountFocus = false;
    private unsubscribeReconnect: (() => void) | null = null;
    private appStateListener: { remove: () => void } | null = null;
    private backHandlerListener: { remove: () => void } | null = null;
    /** Set by a check-in on this screen until its row may move; see `holdOrderForCheckin`. */
    private orderHold: IOrderHold | null = null;
    private orderHoldTimeout: ReturnType<typeof setTimeout> | null = null;
    /** The app has been in the background since it was last active; see `handleAppStateChange`. */
    private wasBackgrounded = false;
    private isUnmounted = false;
    private listRef = React.createRef<FlatList>();
    /**
     * Check-in toasts shown and not yet hidden; the rank-up toast waits behind them. Counted
     * for the same reason the celebration queue counts its blockers: two quick check-ins
     * overlap, and a boolean would let the first hide release the second.
     */
    private checkinToastsShowing = 0;
    /**
     * A rank the user just climbed to, waiting for the screen to be free to announce it. The rank
     * and points it climbed from ride along so the toast's tap can play the climb on the board.
     */
    private pendingRankUp: ILeaderboardClimb & { rank: number } | null = null;
    /** Waiting for a celebration to close before announcing `pendingRankUp` (#3434). */
    private unsubscribeRankUpIdle: (() => void) | null = null;
    /** When the queue went idle while the dashboard was not yet focused again. */
    private rankUpIdleAt: number | null = null;

    /** The boards last fetched for the home-screen widget; see `refreshHabitsWidget`. */
    private widgetBoards: IHabitsWidgetBoards | null = null;

    /**
     * Memo for the habits segment, keyed on the identity of the four Redux inputs it
     * derives from.
     *
     * Two reasons, and the second is the one that bites. `getHabitsByPactState` runs on
     * every render and `render` calls it twice — once for the rows, once for the list
     * header's progress summary. And rebuilding a fresh row object per render defeats
     * FlatList's cell memoization outright: every cell re-renders on every keystroke of
     * unrelated state, which is exactly what `extraData` exists to make unnecessary.
     *
     * `this.translate` is bound to the constructor's locale and a locale change remounts
     * the screen, so it does not belong in the key.
     */
    private habitsRowsMemo: {
        habitGoals: any;
        activePacts: any;
        pacts: any;
        userHabits: any;
        todayCheckins: any;
        activeStreaks: any;
        userId?: string;
        hold: IOrderHold | null;
        split: { live: IHabitWithPactState[]; pending: IHabitWithPactState[] };
        rows: IHabitsRow[];
    } | null = null;

    /** The Pacts view's rows, keyed on the two Redux lists they derive from; see `getPactsRows`. */
    private pactsRowsMemo: { pendingInvites: any; pacts: any; userId?: string; rows: IPactsRow[] } | null = null;

    /** The last filtered cut of `habitsRowsMemo.rows`; see `getHabitsRows`. */
    private habitsFilterMemo: { tab: HabitsTab; rows: IHabitsRow[]; filtered: IHabitsRow[] } | null = null;

    constructor(props: IHabitsDashboardProps) {
        super(props);

        this.state = {
            isRefreshing: false,
            isPullRefresh: false,
            hasFetched: false,
            pactsLoad: 'loading',
            activeTab: normalizeInitialTab(props.route?.params?.initialTab),
            checkinLoadingIds: new Set(),
            undoingCheckinIds: new Set(),
            respondingPactId: null,
            renewingPactId: null,
            nudgingPactId: null,
            unreachablePartnerIds: [],
            pactIdPendingDecline: null,
            awaitingActionGoalId: null,
            habitPendingArchive: null,
            weeklyRank: null,
            pendingStreakRepair: null,
            isRepairingStreak: false,
            companionHopSignal: 0,
            companionDanceSignal: 0,
            isOpenPactSupported: false,
            dismissedInviteIds: [],
        };

        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeMenu = buildMenuStyles(props.user.settings?.mobileThemeName);
        this.themeHabits = buildHabitStyles(props.user.settings?.mobileThemeName);
        this.themeConfirmModal = buildConfirmModalStyles(props.user.settings?.mobileThemeName);
        this.themeButtons = buildButtonsStyles(props.user.settings?.mobileThemeName);
        this.translate = (key: string, params?: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount = () => {
        // A screen frozen in the background (`freezeOnBlur`) unmounts and mounts again as the same instance
        this.isUnmounted = false;
        this.props.navigation.setOptions({
            title: this.translate('pages.habits.headerTitle'),
        });

        // Only when mounted in front: a dashboard mounted under another screen gets no focus event
        // now, and its first one is a real return that has to refresh.
        this.isAwaitingMountFocus = this.props.navigation.isFocused?.() === true;
        this.unsubscribeNavigationListener = this.props.navigation.addListener('focus', this.handleFocus);
        this.unsubscribeBlurListener = this.props.navigation.addListener('blur', this.handleBlur);

        // Check-ins tapped offline replay when the connection returns, and on every mount in
        // case it returned while the app was closed (#3282).
        this.unsubscribeReconnect = onReconnect(this.syncQueuedCheckins);
        this.syncQueuedCheckins();
        this.appStateListener = AppState.addEventListener('change', this.handleAppStateChange);
        this.backHandlerListener = BackHandler.addEventListener('hardwareBackPress', this.handleHardwareBack);

        this.handleRefresh();
        this.loadStreakRepairOffer();
        this.loadOpenPactsSupport();

        // The companion's growth needs the account's age, which older sessions never stored. Without
        // it every account reads as brand new and the header shows too young a chameleon.
        const { getMe, user } = this.props;
        if (user?.details?.id && !user.details.createdAt) {
            getMe?.()?.catch?.(() => null);
        }
    };

    componentDidUpdate(prevProps: IHabitsDashboardProps) {
        // GA4's `has_active_pact`, so paired and solo users can be told apart in its reports (#3272).
        // Only once the list has loaded: an unloaded list is not "no pact".
        if (prevProps.habits?.activePacts !== this.props.habits?.activePacts && Array.isArray(this.props.habits?.activePacts)) {
            setAnalyticsUserProperties(buildAnalyticsUserProperties({
                hasActivePact: this.props.habits.activePacts.some((pact) => pact.status === 'active'),
            }));
        }

        // A check-in moved the numerator, or a habit started, archived or lost its pact moved
        // the denominator — keep the widget's "2/3" in step with the header ring either way.
        // The daily streak too: its `isAtStakeToday` is the streak widget's evening warning.
        if (this.widgetBoards && (didTodayProgressInputsChange(prevProps.habits, this.props.habits)
            || prevProps.habits?.dailyStreak !== this.props.habits?.dailyStreak)) {
            this.publishWidgetSnapshot();
        }

        // `tabRequestId` changes on every request (the drawer's Habit Pacts item sends one), so
        // asking for the same tab again still switches to it after the user has left it.
        const nextParams = this.props.route?.params;
        const prevParams = prevProps.route?.params;
        if (nextParams?.initialTab
            && (nextParams.initialTab !== prevParams?.initialTab || nextParams.tabRequestId !== prevParams?.tabRequestId)) {
            this.setState({ activeTab: normalizeInitialTab(nextParams.initialTab) });
        }
    }

    componentWillUnmount() {
        this.isUnmounted = true;
        this.unsubscribeRankUpIdle?.();
        this.unsubscribeRankUpIdle = null;
        if (this.unsubscribeNavigationListener) {
            this.unsubscribeNavigationListener();
        }
        this.unsubscribeBlurListener?.();
        if (this.unsubscribeReconnect) {
            this.unsubscribeReconnect();
            this.unsubscribeReconnect = null;
        }
        if (this.orderHoldTimeout) {
            clearTimeout(this.orderHoldTimeout);
            this.orderHoldTimeout = null;
        }
        this.appStateListener?.remove();
        this.appStateListener = null;
        this.backHandlerListener?.remove();
        this.backHandlerListener = null;
    }

    handleBlur = () => {
        this.isAwaitingMountFocus = false;
    };

    handleFocus = () => {
        // React Navigation also fires `focus` for the screen's own mount, right after
        // componentDidMount has loaded everything. Refreshing on it sent all the dashboard's
        // requests twice on every open.
        if (this.isAwaitingMountFocus) {
            this.isAwaitingMountFocus = false;
            return;
        }
        // Before the refresh, whose rank fetch would otherwise announce a stale rank-up.
        this.handleRankUpRefocus();
        this.handleRefresh();
        // The paywall may have used or cleared the repair offer while it was on top.
        this.loadStreakRepairOffer();
        // A mount that was offline could not settle open-pact support (an unanswered probe is not
        // remembered), which kept the entry card hidden for as long as the dashboard stayed
        // mounted. Ask again; once the server has answered, the verdict is cached for the session.
        if (!this.state.isOpenPactSupported) {
            this.loadOpenPactsSupport();
        }
    };

    /**
     * The Pacts view is a view of this screen, not a screen of its own, so the system back
     * gesture would otherwise leave the dashboard from it. Only while it is showing and this
     * screen is in front; everywhere else back does what it always did.
     */
    handleHardwareBack = (): boolean => {
        if (this.getEffectiveTab() !== 'pacts' || !this.props.navigation.isFocused?.()) {
            return false;
        }
        this.setActiveTab('todo');
        return true;
    };

    /**
     * Coming back to the app is not a navigation, so the focus listener never hears of it. A
     * check-in made from the notification tray meanwhile left its habit looking undone and its
     * streak-repair offer unseen, and a dashboard left open overnight kept yesterday's.
     *
     * Only a return from the background counts: iOS also reports 'inactive' for the control centre
     * and system dialogs. When another screen is on top, focus does this on the way back. The queue
     * is replayed as on mount, because the refresh replaces today's list and would otherwise show
     * a check-in that is still waiting to be sent as undone.
     */
    handleAppStateChange = (nextAppState: AppStateStatus) => {
        if (nextAppState === 'background') {
            this.wasBackgrounded = true;
            return;
        }
        if (nextAppState !== 'active' || !this.wasBackgrounded) {
            return;
        }
        this.wasBackgrounded = false;
        if (!this.props.navigation.isFocused?.()) {
            return;
        }
        this.syncQueuedCheckins();
        this.handleRefresh();
        this.loadStreakRepairOffer();
    };

    loadStreakRepairOffer = () => {
        loadPendingStreakRepair(this.props.user?.details?.id)
            .then((pendingStreakRepair) => { if (!this.isUnmounted) { this.setState({ pendingStreakRepair }); } })
            .catch(() => null);
    };

    dismissStreakRepairOffer = () => {
        this.setState({ pendingStreakRepair: null });
        clearPendingStreakRepair().catch(() => null);
    };

    isHabitsPlusEntitled = (): boolean => {
        const { habits, user } = this.props;
        return !!habits.premiumOffer?.isEntitled
            || !!habits.lifetimeOffer?.isEntitled
            || hasHabitsPremiumEntitlement(user?.details?.accessLevels || []);
    };

    handleRepairStreak = () => {
        const { pendingStreakRepair, isRepairingStreak } = this.state;
        if (!pendingStreakRepair || isRepairingStreak) {
            return;
        }

        this.setState({ isRepairingStreak: true });
        requestStreakRepair(pendingStreakRepair.streakId)
            .then((restored: any) => {
                logAppEvent('habits_streak_repair', {
                    userId: this.props.user?.details?.id,
                    streakBefore: pendingStreakRepair.streakBefore,
                    source: 'dashboard',
                });
                showToast.success({
                    text1: this.translate('pages.habits.streakRepair.successTitle'),
                    text2: this.translate('pages.habits.streakRepair.successBody', {
                        count: restored?.currentStreak ?? pendingStreakRepair.streakBefore,
                    }),
                });
                this.dismissStreakRepairOffer();
                this.props.getActiveStreaks().catch(() => {});
            })
            .catch((err: any) => {
                if (isNothingToRepairError(err)) {
                    this.dismissStreakRepairOffer();
                    return;
                }
                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                    text2: this.translate('pages.habits.streakRepair.failed'),
                });
            })
            .finally(() => {
                // Not guarded: a frozen screen keeps its state, and the button would stay disabled
                this.setState({ isRepairingStreak: false });
            });
    };

    isLeaderboardEnabled = (): boolean => getConfig().featureFlags?.[FeatureFlags.ENABLE_ACHIEVEMENTS] === true;

    /** The same two conditions as the Achievements screen its companion opens. */
    isCompanionEnabled = (): boolean => CURRENT_BRAND_VARIATION === BrandVariations.HABITS
        && getConfig().featureFlags?.[FeatureFlags.ENABLE_ACHIEVEMENTS] === true;

    isUpgradeOfferEnabled = (): boolean => getConfig()
        .featureFlags?.[FeatureFlags.ENABLE_HABITS_LIFETIME_OFFER] === true;

    /**
     * Loads both offers for the capacity nudge in the list header.
     *
     * Kept out of `handleRefresh`'s Promise.all for the same reason the rank is:
     * the nudge is an offer, not the dashboard, and must never hold the spinner
     * or fail the refresh. Re-fetched on each refresh rather than once because
     * the founder seat count is consumed by other people, and the nudge fails
     * closed on a stale or missing offer (see `getHabitCapacityNudge`).
     *
     * Gated on the flag so a Therr or Teem build never calls a habits endpoint.
     */
    fetchUpgradeOffers = () => {
        const { getLifetimeOffer, getPremiumOffer } = this.props;

        if (!this.isUpgradeOfferEnabled()) {
            return;
        }

        Promise.all([
            getLifetimeOffer?.()?.catch?.(() => null),
            getPremiumOffer?.()?.catch?.(() => null),
        ]).then(([lifetimeOffer, premiumOffer]) => {
            // A purchase that completed while the paywall was closed (a deferred
            // payment) or whose verify call failed is entitled here, once per app
            // session, rather than only when the paywall is next opened (#3274).
            const { verifyLifetimePurchase, verifyPremiumPurchase } = this.props;
            if (verifyLifetimePurchase && verifyPremiumPurchase) {
                ensurePurchaseRecovery({
                    lifetimeOffer,
                    premiumOffer,
                    verifyLifetimePurchase,
                    verifyPremiumPurchase,
                    // Re-read both offers: their `isEntitled` is what every nudge and gate
                    // on this screen reads, and the server answers it from the account.
                    refreshUser: () => Promise.all([
                        getLifetimeOffer?.()?.catch?.(() => null),
                        getPremiumOffer?.()?.catch?.(() => null),
                    ]),
                    userId: this.props.user?.details?.id,
                });
            }
        }).catch(() => null);
    };

    /**
     * Loads the user's rank for the leaderboard row. `limit: 1` because only `currentUser`
     * is read — the service always returns the requester's rank, even off the page.
     *
     * Asks for the league board, the same one the Leaderboard screen opens on, so the card and
     * the board it links to agree. The server answers with the global board when leagues are
     * not running for the brand, and says which it served in `scope`.
     *
     * Kept out of `handleRefresh`'s Promise.all on purpose: the row is an invitation, not
     * part of the dashboard, so it must never hold the pull-to-refresh spinner or fail the
     * refresh. The offline fallback resolves with an empty body; the last rank is kept.
     *
     * After a check-in (`announceRankUp`), a better rank than the one already on the card is
     * announced — see `showPendingRankUp`. There is nothing to compare against before the
     * first load, so the first rank ever seen is never announced.
     */
    fetchWeeklyRank = ({ announceRankUp = false }: { announceRankUp?: boolean } = {}) => {
        if (!this.isLeaderboardEnabled()) {
            return;
        }

        this.refreshHabitsWidget();

        UsersService.getLeaderboard({ period: 'week', scope: 'league', limit: 1 })
            .then((response: any) => {
                const currentUser = response?.data?.currentUser;
                if (this.isUnmounted || response?.isOfflineFallback || typeof currentUser?.rank !== 'number') {
                    return;
                }
                const leagueId: string | null = response.data.scope === 'league' && response.data.league?.id
                    ? response.data.league.id
                    : null;
                const previous = this.state.weeklyRank;
                const points = Number(currentUser.points) || 0;
                // Ranks on different boards (global vs a league, or one league vs the next after
                // the weekly close) do not compare, so only a climb on the same board is announced.
                if (announceRankUp && previous && previous.leagueId === leagueId && points > 0 && currentUser.rank < previous.rank) {
                    this.pendingRankUp = {
                        rank: currentUser.rank,
                        leagueId,
                        fromRank: previous.rank,
                        fromPoints: previous.points,
                        key: Date.now(),
                    };
                }
                this.setState({
                    weeklyRank: { rank: currentUser.rank, points, leagueId },
                });
                this.showPendingRankUp();
            })
            .catch(() => {});
    };

    /**
     * Feeds the Android home-screen widget. It carries both the friends and the global board so
     * the widget's Friends / Everyone toggle switches without a fetch; which one it shows is the
     * widget's own remembered choice. Separate from `fetchWeeklyRank`'s own request so the
     * in-app card keeps its league rank; skipped entirely where there is no widget to feed,
     * so iOS and other brands make no extra request.
     *
     * An offline fallback or a failed read of either board keeps the last snapshot rather than
     * blanking the widget or leaving one side of the toggle empty.
     */
    refreshHabitsWidget = () => {
        if (!isHabitsWidgetSupported()) {
            return;
        }
        const isUsable = (response: any) => !response?.isOfflineFallback && typeof response?.data?.currentUser?.rank === 'number';

        Promise.all([
            UsersService.getLeaderboard({ period: 'week', scope: 'connections', limit: WIDGET_TOP_ROWS }),
            UsersService.getLeaderboard({ period: 'week', scope: 'global', limit: WIDGET_TOP_ROWS }),
        ])
            .then(([friendsResponse, globalResponse]: any[]) => {
                if (this.isUnmounted || !isUsable(friendsResponse) || !isUsable(globalResponse)) {
                    return;
                }
                this.widgetBoards = { connections: friendsResponse.data, global: globalResponse.data };
                this.publishWidgetSnapshot();
            })
            .catch(() => {});
    };

    publishWidgetSnapshot = () => {
        if (!this.widgetBoards) {
            return;
        }
        const { live } = this.getHabitsByPactState();
        publishHabitsWidget(buildHabitsWidgetSnapshot(
            this.widgetBoards,
            {
                ...this.getTodayProgress(live),
                hasHabits: live.length > 0,
                dueWeekdays: getDueWeekdays(live.map(({ goal }) => goal)),
                // Loaded by Layout on open; a check-in's response keeps it current.
                stake: getStakeVerdict(this.props.habits?.dailyStreak),
            },
            this.translate,
        ));
    };

    /** Today's completed check-ins over the habits open today; see `countTodayProgress`. */
    getTodayProgress = (liveHabits: IHabitWithPactState[]): { done: number; total: number } => (
        countTodayProgress(liveHabits, this.props.habits?.todayCheckins)
    );

    /**
     * The "you climbed to #9" toast. It must not cost the check-in toast its screen time —
     * that toast is the only route to the note/photo screen — so it waits for it to hide.
     * It never lands on top of a streak celebration or the note screen either: while one of
     * those holds the queue, it waits for the queue to go idle and then shows once, if the
     * dashboard is still the screen in front (#3434). The day's first check-in is the one that
     * earns the streak celebration, so dropping it there meant the climb was almost never seen.
     */
    showPendingRankUp = () => {
        const pending = this.pendingRankUp;
        if (pending === null || this.isUnmounted || this.checkinToastsShowing > 0) {
            return;
        }
        if (this.rankUpIdleAt !== null) {
            // Waiting for the dashboard to come back into focus; `handleRankUpRefocus` decides.
            return;
        }
        if (!celebrationQueue.isIdle) {
            if (!this.unsubscribeRankUpIdle) {
                this.unsubscribeRankUpIdle = celebrationQueue.whenIdle(this.handleQueueIdleForRankUp);
            }
            return;
        }
        this.pendingRankUp = null;
        const league = this.getLeagueLabel(pending.leagueId);
        const climb: ILeaderboardClimb = {
            fromRank: pending.fromRank,
            fromPoints: pending.fromPoints,
            leagueId: pending.leagueId,
            key: pending.key,
        };
        showToast.success({
            text1: league
                ? this.translate('pages.habits.rankUpToast.leagueTitle', { rank: pending.rank, league })
                : this.translate('pages.habits.rankUpToast.title', { rank: pending.rank }),
            text2: this.translate('pages.habits.rankUpToast.body'),
            onPress: () => {
                Toast.hide();
                // Only this tap carries the climb: every other way onto the board opens it settled.
                this.props.navigation.navigate('Leaderboard', { climb });
            },
        });
    };

    /** The celebration (or note screen) that held back a rank-up has gone. */
    handleQueueIdleForRankUp = () => {
        this.unsubscribeRankUpIdle = null;
        if (this.pendingRankUp === null || this.isUnmounted) {
            return;
        }
        if (this.props.navigation.isFocused?.()) {
            this.showPendingRankUp();
            return;
        }
        // The closing screen may still be handing focus back. The focus listener decides.
        this.rankUpIdleAt = Date.now();
    };

    /** On focus: show a rank-up that was waiting for it, if the wait was the screen closing. */
    handleRankUpRefocus = () => {
        if (this.rankUpIdleAt === null) {
            return;
        }
        const isPrompt = Date.now() - this.rankUpIdleAt <= RANK_UP_REFOCUS_MS;
        this.rankUpIdleAt = null;
        if (isPrompt) {
            this.showPendingRankUp();
        } else {
            // The user went elsewhere in the meantime; the moment has passed.
            this.pendingRankUp = null;
        }
    };

    /**
     * The companion answers a check-in: a hop for each, a dance for the one that finishes the day
     * (a dance is made of hops, so that one does not hop as well). Called on the tap, like the rest
     * of the optimistic check-in, so the top of the hop lands as the button's tick starts to draw.
     *
     * Driven from the tap and not from the progress count, which also moves when today's check-ins
     * load, an offline one syncs or another device checks in — nothing the user just did.
     */
    reactToCheckin = (optimisticCheckin: IHabitCheckin) => {
        const { live } = this.getHabitsByPactState();
        const before = this.getTodayProgress(live);
        const after = countTodayProgress(live, [...(this.props.habits?.todayCheckins || []), optimisticCheckin]);
        if (after.done <= before.done) {
            return;
        }
        if (after.done === after.total) {
            this.setState((prev) => ({ companionDanceSignal: prev.companionDanceSignal + 1 }));
        } else {
            this.setState((prev) => ({ companionHopSignal: prev.companionHopSignal + 1 }));
        }
    };

    /**
     * Keeps every habit where it is until the tapped button has finished turning "done". The
     * optimistic write re-sorts the list on the tap itself, which carried the card away before its
     * tick was drawn and slid the next one up in its place.
     *
     * The whole order is held, not just this row, so no other Check In button moves under a finger
     * either. A second check-in restarts the wait, and the rows then move together.
     */
    holdOrderForCheckin = (habitGoalId: string) => {
        this.orderHold = {
            goalIds: this.orderHold?.goalIds || this.getHabitsRows()
                .reduce<string[]>((ids, row) => (row.kind === 'habit' ? [...ids, row.entry.goal.id] : ids), []),
            settlingGoalIds: [...(this.orderHold?.settlingGoalIds || []), habitGoalId],
        };
        if (this.orderHoldTimeout) {
            clearTimeout(this.orderHoldTimeout);
        }
        this.orderHoldTimeout = setTimeout(() => {
            this.orderHoldTimeout = null;
            this.orderHold = null;
            if (!this.isUnmounted) {
                // The hold is part of the rows' memo key, so a render is all it takes.
                this.setState({});
            }
        }, CHECKIN_SETTLE_MS);
    };

    goToAchievements = () => {
        this.props.navigation.navigate('Achievements');
    };

    goToLeaderboard = () => {
        // The progress line's league half is the only way here from this screen; the event is
        // what tells #3445 whether that half earns its place next to the streak.
        logAppEvent('leaderboard_open', {
            userId: this.props.user?.details?.id,
            source: 'habitsDashboard',
        });
        this.props.navigation.navigate('Leaderboard');
    };

    /**
     * "Jade League" for a league id, or null when there is none. Looked up by exact id: a league
     * this build does not know (a newer server's ladder) falls back to the plain weekly wording
     * rather than naming the wrong league.
     */
    getLeagueLabel = (leagueId: string | null): string | null => {
        if (!leagueId) {
            return null;
        }
        const league = getLeaderboardLeagues(CURRENT_BRAND_VARIATION).find((ladderLeague) => ladderLeague.id === leagueId);
        if (!league) {
            return null;
        }
        return this.translate('pages.leaderboard.leagues.title', {
            league: this.translate(getLeagueNameKey(CURRENT_BRAND_VARIATION, league.id)),
        });
    };

    /**
     * Pacts get their own segments only where the flag is on. With it off this
     * is the habits dashboard and nothing else — no segmented control, no way
     * to reach a list that would always be empty.
     */
    arePactsEnabled = (): boolean => getConfig().featureFlags?.[FeatureFlags.ENABLE_PACTS] === true;

    /**
     * The view actually being shown. With pacts switched off there is no Pacts
     * button to come back from, so a Pacts view carried in on `initialTab` would
     * strand the user on a list that can only ever be empty.
     */
    getEffectiveTab = (): HabitsTab => (
        this.state.activeTab === 'pacts' && !this.arePactsEnabled() ? 'todo' : this.state.activeTab
    );

    /**
     * The onboarding overlay renders in place of this screen until the user has
     * started, which would otherwise swallow the two entry points that exist
     * precisely for users who have not: the "you have invites waiting"
     * notification and the overlay's own link to them. Opening straight onto the
     * Pacts view therefore skips the guard. Reaching the screen from the tab bar
     * (which asks for the habit list) still gets the full gate.
     */
    isOnboardingBypassed = (): boolean => !!this.props.route?.params?.initialTab
        && normalizeInitialTab(this.props.route.params.initialTab) === 'pacts';

    /**
     * iOS shows the pull-to-refresh spinner only for a pull. Focus refreshes too, and when one
     * settles while the screen above is still sliding away, UIRefreshControl keeps the space it
     * made for its spinner: an empty strip above the first row until the next refresh.
     */
    handlePullToRefresh = () => {
        this.setState({ isPullRefresh: true });
        this.handleRefresh();
    };

    handleRetryPacts = () => {
        this.setState({ pactsLoad: 'loading' });
        this.handleRefresh();
    };

    handleRefresh = () => {
        const {
            getUserGoals, getTodayCheckins, getActiveStreaks, getActivePacts, getUserPacts,
            getPendingInvites, getUserHabitEligibility, getUserHabits,
        } = this.props;

        this.setState({ isRefreshing: true });

        this.fetchWeeklyRank();
        this.fetchUpgradeOffers();

        // The list draws from the goals, so it stops showing the loader as soon as *they* settle,
        // not when the slowest of the eight requests does (#3282). With the persisted snapshot
        // the rows are usually on screen before any of this returns.
        const goalsRequest = Promise.resolve(getUserGoals()).finally(() => {
            if (!this.isUnmounted && !this.state.hasFetched) {
                this.setState({ hasFetched: true });
            }
        });

        const pactsRequest = Promise.resolve(getUserPacts());
        const invitesRequest = Promise.resolve(getPendingInvites());
        // Both have to answer before an empty Pacts view means "no pacts". Offline with nothing stored
        // resolves with no list, which is not an answer either. Not skipped while frozen in the
        // background: it ends a wait (#3763).
        Promise.all([pactsRequest.catch(() => undefined), invitesRequest.catch(() => undefined)]).then(([pacts, invites]) => {
            this.setState(({ pactsLoad }) => ({
                pactsLoad: (pacts && invites) || pactsLoad === 'loaded' ? 'loaded' : 'failed',
            }));
        });

        Promise.all([
            goalsRequest,
            // The device zone rides along for the same reason it does on the write in
            // handleCheckin: "today" is the user's own day, and the service only knows that
            // day from the account's saved zone, which a user who declined push never has.
            // Reading in the service fallback zone while writing in the device's put the
            // check-in the user just made on a day this list was not asking about.
            getTodayCheckins(undefined, Intl.DateTimeFormat().resolvedOptions().timeZone),
            getActiveStreaks(),
            getActivePacts(),
            // Needed to tell a habit whose pact is live apart from one whose
            // invite is still outstanding — getActivePacts only returns the former.
            pactsRequest,
            invitesRequest,
            // The tracking registry. Drives the archived filter (an archived habit
            // leaves the active list) and carries the id the continue-solo/archive
            // actions address. Failing drops the two decision buttons rather than
            // blocking the refresh. The zone for the same reason as the check-ins above: rest days
            // are decided for the user's own day, and they set the total in the header ring.
            getUserHabits(undefined, getDeviceTimeZone() || undefined).catch(() => {}),
            // Feeds the solo-unlock banner below, and the same progress on the
            // onboarding overlay — which renders in place of this screen's
            // children and so never gets a fetch of its own. Failing drops the
            // progress line rather than blocking the whole refresh.
            getUserHabitEligibility().catch(() => {}),
        ]).catch(() => undefined).finally(() => {
            if (!this.isUnmounted) {
                this.setState({ isRefreshing: false, isPullRefresh: false });
            }
        });
    };

    /**
     * The primary check-in action. It commits immediately rather than opening
     * the proof sheet first.
     *
     * Duolingo's largest published retention win came from lowering the bar to
     * extend a streak (a single lesson, not the full daily goal): +3.3% D14
     * retention and +10.5% daily learners on a streak. Nothing in the proof
     * sheet was ever required — `onConfirm` accepts an empty note and no photo
     * — so gating the one action the product depends on behind a modal and a
     * second tap was pure friction. Proof is now something you *add*, offered
     * on the success toast, not something you pass through.
     */
    handleCheckin = (habitGoal: IHabitGoal) => {
        this.submitCheckin(habitGoal);
    };

    /**
     * Undo on a done row (#3458). Optimistic like the check-in: the row leaves today's check-ins
     * at once, so the habit is back under To do and the ring drops, and the check-in is put back
     * if the server refuses. The server only allows it within a few minutes of the check-in,
     * because the XP the check-in earned is not taken back; the row hides Undo after that, and is
     * disabled offline, so a refusal here is the rare race. Pact partners are not told: the
     * check-in just leaves the pact feed.
     */
    handleUndoCheckin = (habitGoal: IHabitGoal, checkin: IHabitCheckin) => {
        if (this.state.undoingCheckinIds.has(checkin.id)) {
            return;
        }
        const { replaceTodayCheckins, markCheckinOptimistic } = this.props;
        this.setState((prev) => ({ undoingCheckinIds: new Set(prev.undoingCheckinIds).add(checkin.id) }));
        replaceTodayCheckins?.((this.props.habits?.todayCheckins || []).filter((c: IHabitCheckin) => c.id !== checkin.id));

        // Not guarded either, for the same reason as the streak repair
        const settle = () => {
            this.setState((prev) => {
                const undoingCheckinIds = new Set(prev.undoingCheckinIds);
                undoingCheckinIds.delete(checkin.id);
                return { undoingCheckinIds };
            });
        };

        HabitCheckinsService.delete(checkin.id)
            .then(() => {
                settle();
                logAppEvent('habit_checkin_undone', {
                    userId: this.props.user?.details?.id,
                    source: 'dashboard',
                });
                showToast.success({
                    text1: this.translate('pages.habits.doneRow.undoneTitle', { habitName: habitGoal.name }),
                });
                // The server re-opened the day: streaks, the week's progress, the pact's "done
                // today" and the rank all move back. Nothing here is optimistic, so refetch.
                this.props.getActiveStreaks().catch(() => {});
                this.props.getUserHabits().catch(() => {});
                this.props.getDailyStreak?.(Intl.DateTimeFormat().resolvedOptions().timeZone).catch(() => {});
                if ((this.props.habits?.pacts || []).some((pact: IPact) => pact.habitGoalId === habitGoal.id && pact.status === 'active')) {
                    this.props.getUserPacts().catch(() => {});
                }
                this.fetchWeeklyRank();
            })
            .catch((err: any) => {
                settle();
                // CREATE_CHECKIN upserts by (habit, day), so this restores the row as it was.
                markCheckinOptimistic?.(checkin);
                const reason = readApiError(err).body?.reason;
                showToast.error({
                    text1: this.translate('pages.habits.doneRow.undoFailedTitle'),
                    text2: this.translate(reason === 'undoWindowClosed'
                        ? 'pages.habits.doneRow.undoWindowClosed'
                        : 'pages.habits.doneRow.undoFailedBody'),
                });
            });
    };

    /**
     * Opens the note/photo screen against a check-in that already exists. Safe to save: the
     * users-service upsert merges onto the same (habitGoalId, date) row and its same-day branch
     * returns before crediting the streak again, awarding XP again or re-notifying partners.
     *
     * This used to open a bottom sheet from this screen's own state. It is a route now, so back
     * navigation works like the rest of the app and the note field gets the whole screen. The
     * screen owns the submit; nothing comes back here except the user.
     */
    handleAddCheckinDetail = (habitGoal: IHabitGoal) => {
        Toast.hide();
        this.props.navigation.navigate('CheckinDetail', {
            habitGoalId: habitGoal.id,
            habitName: habitGoal.name,
            source: 'dashboard',
            // Carried so the detail screen can offer the amount field without
            // re-fetching the goal it is already rendering.
            goalType: habitGoal.goalType,
            currencyCode: habitGoal.currencyCode,
            amountUnit: habitGoal.amountUnit,
        });
    };

    /**
     * The one-tap check-in. Notes and photos are no longer submitted from here — the
     * CheckinDetail screen owns that path and does its own POST — so this call is always the
     * bare "I did it" and the analytics event below can be unconditional.
     *
     * `scheduledDate` is the user's **local** calendar day, via `toLocalDateKey`. It used to be
     * `toISOString()` — the UTC day — because the service defined a habit day that way, and
     * that is what put a 19:00 check-in on tomorrow's cell: the calendar grid is built from
     * local components, so the write and the render disagreed for the whole evening west of
     * UTC. Both sides are now the user's own day. `timeZone` still travels so the service can
     * resolve that day itself for a client that sends no date.
     */
    submitCheckin = (habitGoal: IHabitGoal) => {
        const {
            createCheckin, getActiveStreaks, habits, markCheckinOptimistic, replaceActiveStreaks, replaceTodayCheckins,
        } = this.props;

        const habitGoalId = habitGoal.id;
        const today = toLocalDateKey(new Date());
        const body = {
            habitGoalId,
            scheduledDate: today,
            localDate: today,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            status: 'completed' as const,
        };

        // Optimistic (#3282): done, streak moved and toast up on the tap, before any network.
        // The previous streaks are kept for a rollback; today's list is rolled back by removing
        // the optimistic row, so a check-in on another habit that landed meanwhile survives.
        const previousStreaks = habits?.activeStreaks || [];
        const optimisticCheckin = buildOptimisticCheckin(habitGoalId, today);
        // Before the write: it compares today with and without this check-in.
        this.reactToCheckin(optimisticCheckin);
        // Before it too: it records the order the write is about to change.
        this.holdOrderForCheckin(habitGoalId);
        markCheckinOptimistic?.(optimisticCheckin);
        replaceActiveStreaks?.(applyOptimisticStreak(previousStreaks, habitGoalId, today));

        // What the server's answer adds to the toast's aftermath. Read in the toast's onHide, so
        // a response that lands while it is showing still counts.
        const confirmed: { soloGraceLock: boolean; freezeCount: number | null } = { soloGraceLock: false, freezeCount: null };
        const rollBack = () => {
            replaceTodayCheckins?.(withoutOptimisticCheckin(this.props.habits?.todayCheckins, habitGoalId, today));
            replaceActiveStreaks?.(previousStreaks);
            Toast.hide();
        };

        // The toast is the confirmation that replaced the modal, and it is also the only route
        // to the note/photo screen — so it has to say it is tappable (nothing about the styling
        // signals it).
        //
        // It also HOLDS the celebration queue. A streak celebration that appeared now would tear
        // away the offer to add a note before the user could read it, so the queue is released
        // when the toast goes — and, if the user taps through, when the screen it opened closes.
        celebrationQueue.block();
        this.checkinToastsShowing += 1;
        showToast.success({
            text1: this.translate('pages.habits.checkinToast.title', { habitName: habitGoal.name }),
            text2: this.translate('pages.habits.checkinToast.addDetailAction'),
            duration: DURATION.LONG,
            onPress: () => this.handleAddCheckinDetail(habitGoal),
            onHide: () => {
                this.checkinToastsShowing = Math.max(0, this.checkinToastsShowing - 1);
                // Unblock first: a celebration it releases takes the screen, and the
                // rank-up toast then waits for it to close.
                celebrationQueue.unblock();
                this.showPendingRankUp();
                // A freeze covering a missed day is the more surprising fact, and the only place
                // the user learns the net exists at the moment it caught them. It follows the
                // check-in toast rather than replacing it, so that toast's onHide still runs.
                if (confirmed.freezeCount !== null && !this.isUnmounted) {
                    showToast.success({
                        text1: this.translate('pages.habits.checkinToast.freezeUsedTitle', { count: confirmed.freezeCount }),
                        text2: this.translate('pages.habits.checkinToast.freezeUsedBody'),
                        duration: DURATION.LONG,
                        onPress: () => this.handleAddCheckinDetail(habitGoal),
                    });
                }
                // The soft lock (#3267): the check-in counted, but the first habit's solo week is
                // over with nobody invited. Ask for the invite after the win, once the toast goes.
                if (confirmed.soloGraceLock && this.props.navigation.isFocused?.()
                    && shouldPromptInviteAfterCheckin(habitGoal.id, today)) {
                    showToast.info({
                        text1: this.translate('pages.habits.soloGraceLocked.title', { habitName: habitGoal.name }),
                        text2: this.translate('pages.habits.soloGraceLocked.body'),
                    });
                    this.props.navigation.navigate('CreatePactInvite', {
                        habitGoalId: habitGoal.id,
                        habitName: habitGoal.name,
                        habitEmoji: habitGoal.emoji,
                    });
                }
            },
        });

        createCheckin(body)
            .then((checkin: any) => {
                // Retention, and the only in-app signal that a bought install turned into a
                // habit rather than a signup.
                logAppEvent('habit_checkin_complete', {
                    userId: this.props.user?.details?.id,
                    source: 'dashboard',
                    hasProof: false,
                });
                onHabitCheckinCompleted({ dayKey: today });

                confirmed.soloGraceLock = !!readSoloGraceLockOnCheckin(checkin);
                const streakBroken = readStreakBroken(checkin, this.props.user?.details?.id, habitGoal.name);
                if (streakBroken) {
                    this.setState({ pendingStreakRepair: streakBroken });
                    savePendingStreakRepair(streakBroken).catch(() => null);
                }
                if (getFreezeConsumed(checkin)) {
                    confirmed.freezeCount = getStreakSavedByFreeze(checkin);
                }

                // The server's streak replaces the optimistic one: it knows about freezes and
                // resets that the local +1 cannot.
                getActiveStreaks().catch(() => {});

                // Who is done today comes with the pact, not with today's check-ins. Without this
                // the pact card went on saying "Not yet today" beside a full ring, and the "you
                // both checked in" moment (#3423) never saw the check-in that completed the set.
                if ((this.props.habits?.pacts || []).some((pact: IPact) => pact.habitGoalId === habitGoal.id && pact.status === 'active')) {
                    this.props.getUserPacts().catch(() => {});
                }

                // A check-in awards XP, so the rank on the progress card may have moved —
                // and when it moved up, that is worth saying.
                this.pendingRankUp = null;
                this.rankUpIdleAt = null;
                this.fetchWeeklyRank({ announceRankUp: true });

                // Queue whatever this check-in earned. It shows once the toast (and any screen
                // it opened) is gone — see utilities/celebrationQueue.
                enqueueStreakCelebration(checkin?.dailyStreak);
            })
            .catch((err) => {
                // No answer at all (offline, a timeout, a 502–504): keep it done on screen and replay
                // it when the connection returns. Safe because the server claims the day's first
                // completion atomically (#3284), so a replay can never credit twice.
                if (isTransientCheckinError(err)) {
                    logAppEvent('habit_checkin_queued_offline', {
                        userId: this.props.user?.details?.id,
                        source: 'dashboard',
                    });
                    enqueueCheckin(AsyncStorage, { ...body, userId: this.props.user?.details?.id || '' }).catch(() => {});
                    showToast.info({
                        text1: this.translate('pages.habits.checkinToast.title', { habitName: habitGoal.name }),
                        text2: this.translate('pages.habits.checkinToast.queuedBody'),
                    });
                    return;
                }

                rollBack();

                // Checking into a goal nothing tracks yet starts tracking it, which
                // takes a habit slot — at the free-tier cap that is a 402, and the
                // way forward is the offer, not an error.
                const paywallParams = getHabitCapPaywallParams(err, 'dashboard-checkin');
                if (paywallParams) {
                    this.props.navigation.navigate('UpgradePaywall', paywallParams);
                    return;
                }

                // The first habit's free week alone is over and nobody has been invited yet: the
                // way to keep checking in is to invite someone to this habit (#3010).
                if (readSoloGraceEnded(err)) {
                    showToast.info({
                        text1: this.translate('pages.habits.soloGraceEnded.title', { habitName: habitGoal.name }),
                        text2: this.translate('pages.habits.soloGraceEnded.body'),
                    });
                    this.props.navigation.navigate('CreatePactInvite', {
                        habitGoalId: habitGoal.id,
                        habitName: habitGoal.name,
                        habitEmoji: habitGoal.emoji,
                    });
                    return;
                }

                // Never the raw body: a 5xx carries an internal grep token
                // (`SQL:HABIT_CHECKINS_ROUTES:ERROR`), not a sentence, and this toast put
                // one in front of every user for a day on 2026-09-20. See
                // utilities/apiErrorMessage.
                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                    text2: getApiErrorMessage(err) || this.translate('pages.habits.checkinError'),
                });
            });
    };

    /**
     * Replays check-ins tapped while offline (#3282). Runs on mount and whenever the connection
     * comes back. A refused one (402/403 — the cap, or the solo week ending) is not retried;
     * the refresh after the drain shows the server's truth and takes the optimistic row away.
     */
    syncQueuedCheckins = () => {
        // Only this account's queued check-ins are sent: the queue outlives a logout (#3330).
        drainCheckinQueue(AsyncStorage, this.props.user?.details?.id, async (queued) => {
            const checkin = await this.props.createCheckin(queued);
            // A replayed check-in can reset a streak too, and only its response says so.
            rememberStreakBroken(checkin, this.props.user?.details?.id);
            return checkin;
        })
            .then(({ sent, refused }) => {
                if (this.isUnmounted || (!sent.length && !refused.length)) {
                    return;
                }
                if (sent.length) {
                    showToast.success({ text1: this.translate('pages.habits.checkinToast.syncedTitle') });
                }
                this.handleRefresh();
                this.loadStreakRepairOffer();
                const refusal = refused.find(({ error }) => isRefusedCheckinError(error));
                const paywallParams = refusal ? getHabitCapPaywallParams(refusal.error, 'dashboard-checkin') : null;
                if (paywallParams) {
                    this.props.navigation.navigate('UpgradePaywall', paywallParams);
                }
            })
            .catch(() => {});
    };

    handleHabitPress = (habitGoal: IHabitGoal) => {
        const { navigation } = this.props;
        navigation.navigate('HabitDetail', { habitGoalId: habitGoal.id });
    };

    handlePactPress = (pact: IPact) => {
        const { navigation } = this.props;
        navigation.navigate('PactDetail', { pactId: pact.id });
    };

    /**
     * Opens the other side of a renewal boundary — the cycle a pact continues, or the
     * cycle that continues it.
     *
     * Takes an id rather than a pact because the target is frequently not in this
     * screen's list: the list read leaves superseded cycles out, which is the point.
     * `PactDetail` fetches by id, so the link works whether or not the pact is loaded
     * here.
     */
    handleViewLineagePact = (pactId: string) => {
        const { navigation } = this.props;
        navigation.navigate('PactDetail', { pactId });
    };

    // The invite wizard is the single creation flow: it creates the habit goal
    // (from a template or a custom name) and sends the pact invites together.
    // Shared by the floating action and the empty states.
    handleCreatePact = () => {
        const { navigation } = this.props;
        navigation.navigate('CreatePactInvite');
    };

    /**
     * Shows the open-pacts entry card only once the server is known to honor open pacts — a build
     * that reaches users before the API does would otherwise link to a list that is always empty.
     */
    loadOpenPactsSupport = () => {
        const { pacts, activePacts, pendingInvites } = this.props.habits || ({} as any);
        checkOpenPactsSupported([...(pacts || []), ...(activePacts || []), ...(pendingInvites || [])])
            .then((isOpenPactSupported) => {
                if (!this.isUnmounted && isOpenPactSupported) {
                    this.setState({ isOpenPactSupported });
                }
            })
            .catch(() => {});
    };

    handleBrowseOpenPacts = () => {
        logAppEvent('habit_open_pacts_entry_tap', { userId: this.props.user?.details?.id, action: 'browse', source: 'dashboard' });
        this.props.navigation.navigate('OpenPacts');
    };

    handleCreateOpenPact = () => {
        logAppEvent('habit_open_pacts_entry_tap', { userId: this.props.user?.details?.id, action: 'create', source: 'dashboard' });
        this.props.navigation.navigate('CreatePactInvite', { mode: 'open' });
    };

    /** Below every segment's list (or its empty state), so it never pushes today's habits down. */
    renderListFooter = () => {
        const whatsLeft = this.renderWhatsLeftCard();
        const isPacts = this.getEffectiveTab() === 'pacts';
        // Not offering a new pact to someone whose own pacts and invites are not known yet
        const isReady = this.arePactsEnabled() && (isPacts ? this.state.pactsLoad === 'loaded' : this.state.hasFetched);
        const showsOpenPacts = isReady && this.state.isOpenPactSupported;
        const showsPactsLink = isReady && !isPacts;
        if (!showsOpenPacts && !showsPactsLink) {
            return whatsLeft;
        }

        return (
            <>
                {whatsLeft}
                {showsOpenPacts && this.renderOpenPactsEntry()}
                {showsPactsLink && this.renderViewPactsLink()}
            </>
        );
    };

    /**
     * "View Your Habit Pacts" at the foot of the habit list, the way in to the Pacts view from the
     * list itself (the drawer's Habit Pacts item is the other). Badged, like that item and the tab
     * bar, with the invites waiting on the user's answer.
     */
    renderViewPactsLink = () => {
        const inviteCount = this.getPactInviteCount();
        const label = this.translate('pages.habits.viewPactsLink');
        const styles = this.themeHabits.styles;

        return (
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={inviteCount > 0
                    ? this.translate('pages.habits.viewPactsLinkWithInvites', { count: inviteCount })
                    : label}
                onPress={this.openPactsViewFromList}
                hitSlop={8}
                testID="dashboard-view-pacts-link"
                style={({ pressed }) => [styles.viewPactsLink, pressed && styles.pressedOpacity]}
            >
                <MaterialIcon name="handshake" size={20} style={styles.viewPactsLinkIcon} />
                <Text style={styles.viewPactsLinkText}>{label}</Text>
                {inviteCount > 0 && (
                    <View style={styles.viewPactsLinkBadge}>
                        <Text style={styles.viewPactsLinkBadgeText} maxFontSizeMultiplier={1.2}>
                            {inviteCount > 9 ? '9+' : String(inviteCount)}
                        </Text>
                    </View>
                )}
                <MaterialIcon name="chevron-right" size={20} style={styles.viewPactsLinkIcon} />
            </Pressable>
        );
    };

    openPactsViewFromList = () => {
        logAppEvent('habits_pacts_view_open', {
            userId: this.props.user?.details?.id,
            source: 'habitsListFooter',
        });
        // The link is the last thing in the list, so open the Pacts view at its top, not at the
        // offset the habit list was scrolled to.
        this.setState({ activeTab: 'pacts' }, () => {
            this.listRef.current?.scrollToOffset({ offset: 0, animated: false });
        });
    };

    /**
     * Done with habits still open (#3459): a dashed card under the done rows saying how many are
     * left, naming the one closest to slipping, and switching back to To do. Done with nothing
     * checked in yet is the filter's empty state instead, which already points at To do.
     */
    renderWhatsLeftCard = () => {
        if (!this.state.hasFetched || this.getEffectiveTab() !== 'done') {
            return null;
        }
        const leftCount = this.getTabCount('todo');
        if (leftCount < 1 || this.getTabCount('done') < 1) {
            return null;
        }

        // To do is already ordered most pressing first, so the first habit with a reason is the one to
        // name. A more pressing one has none when its week can no longer be finished (#3797).
        let reasonText = '';
        this.getHabitsRows('todo').some((row) => {
            if (row.kind !== 'habit' || row.isAwaitingPartner || row.isSettling) {
                return false;
            }
            const { goal, userHabit } = row.entry;
            const streak = this.getStreakForHabit(goal.id);
            const reason = getSlippingReason({
                habitName: goal.name,
                risk: row.risk,
                streakCount: streak?.isActive ? Number(streak.currentStreak) || 0 : 0,
                weekProgress: userHabit?.weekProgress,
                isCheckinStreak: isCheckinStreakUnit(fromGoal(goal).kind),
            });
            reasonText = reason ? this.translate(reason.key, reason.params) : '';
            return !!reasonText;
        });
        const title = leftCount === 1
            ? this.translate('pages.habits.whatsLeft.titleOne')
            : this.translate('pages.habits.whatsLeft.title', { count: leftCount });
        const action = this.translate('pages.habits.filterEmpty.doneAction');

        return (
            <View style={this.themeHabits.styles.whatsLeftCard} testID="dashboard-whats-left">
                <Text style={this.themeHabits.styles.whatsLeftTitle} accessibilityRole="header">{title}</Text>
                {!!reasonText && (
                    <Text style={this.themeHabits.styles.whatsLeftBody}>{reasonText}</Text>
                )}
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={action}
                    onPress={() => this.setActiveTab('todo')}
                    style={({ pressed }) => [
                        this.themeHabits.styles.emptyStateActionButton,
                        this.themeHabits.styles.whatsLeftAction,
                        pressed && this.themeHabits.styles.pressedOpacity,
                    ]}
                    testID="dashboard-whats-left-action"
                >
                    <Text style={this.themeHabits.styles.emptyStateActionLabel}>{action}</Text>
                </Pressable>
            </View>
        );
    };

    renderOpenPactsEntry = () => {
        return (
            <View style={this.themeHabits.styles.dashboardSection}>
                <OpenPactsEntryCard
                    onBrowse={this.handleBrowseOpenPacts}
                    onCreate={this.handleCreateOpenPact}
                    themeHabits={this.themeHabits}
                    translate={this.translate}
                    testID="dashboard-open-pacts-entry"
                />
            </View>
        );
    };

    // The Sent-tab card's "invite someone else" recovery path adds people to the
    // pact the card is showing, the same picker PactDetail's "add members" opens.
    // Sending it through the wizard instead started an unrelated second pact and
    // left this one still waiting on the partner who never answered. Falls back
    // to the wizard only when this pact can't take members (an older service that
    // doesn't hydrate `activeMemberCount`, or a pact the user didn't create).
    handleInviteSomeoneElse = (pact: IPact) => {
        const { navigation, user } = this.props;

        if (!canManagePactMembers(pact, user.details?.id)) {
            this.handleCreatePact();
            return;
        }

        navigation.navigate('AddPactMembers', {
            pactId: pact.id,
            habitName: pact.habitGoalName,
            existingMemberIds: getNonTerminalPactMemberIds(pact),
        });
    };

    handleAcceptInvite = (pact: IPact) => {
        const { acceptPact } = this.props;

        this.setState({ respondingPactId: pact.id });

        acceptPact(pact.id)
            .then(() => {
                // The invitee's half of the viral loop. Without it the invite → accept
                // step is invisible in GA4 and the viral coefficient cannot be read.
                logAppEvent('habit_pact_accept', {
                    userId: this.props.user?.details?.id,
                    source: 'dashboard',
                });
                showToast.success({
                    text1: this.translate('pages.pacts.acceptedTitle'),
                    text2: this.translate('pages.pacts.acceptedMessage'),
                    duration: DURATION.SHORT,
                });
                permissions.requestIfAppropriate('notifications', { trigger: 'pactAccept' });
                // The pact is live now, which makes its habit checkin-able —
                // send the user to the list where that happens.
                this.setState({ activeTab: 'todo' });
                this.handleRefresh();
            })
            .catch((err) => {
                // Accepting takes a habit slot, so at the free-tier cap the server
                // answers 402 — the same refusal a check-in or a new pact gets. It
                // used to land here as "could not accept", which told a user who
                // had just been invited by a friend that something was broken.
                const paywallParams = getHabitCapPaywallParams(err, 'pact-accept');
                if (paywallParams) {
                    this.props.navigation.navigate('UpgradePaywall', paywallParams);
                    return;
                }

                showToast.error({
                    text1: this.translate('pages.pacts.errorTitle'),
                    text2: this.translate('pages.pacts.acceptError'),
                    duration: DURATION.SHORT,
                });
                // Refused most often because the invite was withdrawn or already answered; the
                // re-read takes the stale card away.
                this.handleRefresh();
            })
            .finally(() => {
                this.setState({ respondingPactId: null });
            });
    };

    formatNudgeDate = (isoDate: string): string => {
        const { user } = this.props;

        return new Date(isoDate).toLocaleDateString(user.settings?.locale || 'en-us', {
            month: 'short',
            day: 'numeric',
        });
    };

    handleNudge = (pact: IPact) => {
        const { nudgePact } = this.props;

        this.setState({ nudgingPactId: pact.id });

        nudgePact(pact.id)
            .then((response: any) => {
                // The endpoint answers 200 even when nothing was sent: the 7-day per-partner
                // cooldown, partners with no reachable channel, and per-partner dispatch
                // failures are all reported inside `nudgeResults`, not as an HTTP error.
                // Reading only the status would tell the user "Nudge sent!" when no nudge
                // went out. See `nudgeOutcome.ts` for how each case is worded.
                const results: IPactNudgeResult[] = response?.nudgeResults || [];
                const toast = getNudgeOutcomeToast(results, this.formatNudgeDate);

                // Only a delivered nudge gets the poke (#3423); a partial, cooldown or
                // undeliverable outcome keeps its toast and nothing celebratory.
                if (toast.type === 'success') {
                    this.setState({ nudgePoke: { pactId: pact.id, key: Date.now() } });
                }

                const undeliverableIds = results
                    .filter((result) => result.reason === 'undeliverable')
                    .map((result) => result.partnerId);
                if (undeliverableIds.length) {
                    this.setState((prev) => ({
                        unreachablePartnerIds: [...new Set([...prev.unreachablePartnerIds, ...undeliverableIds])],
                    }));
                }

                showToast[toast.type]({
                    text1: this.translate(toast.key, toast.params),
                    // Partial and undeliverable outcomes need a sentence of explanation; a
                    // plain success or cooldown says everything in its headline.
                    duration: toast.type === 'success' ? DURATION.SHORT : DURATION.LONG,
                });

                this.handleRefresh();
            })
            .catch((error: any) => {
                // The API's rejection body is already localized and names the actual reason
                // (not the creator, pact no longer pending, nobody left to nudge). Prefer it
                // over this screen's generic copy.
                const { key, message } = getNudgeErrorMessage(error);

                showToast.error({
                    text1: this.translate('pages.pacts.errorTitle'),
                    text2: message || this.translate(key as string),
                    duration: DURATION.LONG,
                });
            })
            .finally(() => {
                this.setState({ nudgingPactId: null });
            });
    };

    /**
     * Re-commit to a pact whose cycle has ended, for another window of the same
     * length.
     *
     * The duration is deliberately not asked for. The gamification evidence
     * behind this feature is that a *fixed* cycle is the mechanic — the RCT
     * meta-analysis it comes from measures renewal, not length — and § 2.6.1
     * already established here that lowering the bar on the committing action
     * beats adding choice to it. `renewPact` with no override reuses the
     * previous cycle's `durationDays`.
     *
     * A renewal is a new pact, not a mutation of the old one, so the streak in
     * `habits.streaks` is untouched and carries across the boundary. That is
     * load-bearing: a renewal that reset the streak would turn the strongest
     * mechanic in the loop into its worst failure mode, on a day the user did
     * nothing wrong.
     */
    handleRenewPact = (pact: IPact) => {
        const { renewPact } = this.props;

        this.setState({ renewingPactId: pact.id });

        renewPact(pact.id)
            .then(() => {
                showToast.success({
                    text1: this.translate('pages.pacts.renew.successTitle'),
                    text2: this.translate('pages.pacts.renew.successMessage', {
                        days: pact.durationDays,
                    }),
                    duration: DURATION.DEFAULT,
                });

                this.handleRefresh();
            })
            .catch((error: any) => {
                // Renewing a pact on an archived habit brings the habit back, which takes a
                // slot: at the free-tier cap that answers 402, like an accept.
                const paywallParams = getHabitCapPaywallParams(error, 'pact-renew');
                if (paywallParams) {
                    this.props.navigation.navigate('UpgradePaywall', paywallParams);
                    return;
                }

                // The server re-checks renewability and 409s a stale CTA — most often
                // because someone else already renewed this pact, leaving a live cycle
                // on the habit. Its body is localized and names the actual reason, and
                // the axios interceptor rejects with that body verbatim (hence
                // `error.message`, not `error.response.data`), so prefer it. A rejection
                // carrying no `statusCode` never reached the API at all, and a 5xx body is
                // an internal token rather than copy — both withheld by getApiErrorMessage.
                const apiMessage = getApiErrorMessage(error);

                showToast.error({
                    text1: this.translate('pages.pacts.errorTitle'),
                    text2: apiMessage || this.translate('pages.pacts.renew.error'),
                    duration: DURATION.LONG,
                });

                // The likeliest rejection means the list this CTA was drawn from is out
                // of date, so refetch rather than leave a button that fails again on the
                // next tap.
                this.handleRefresh();
            })
            .finally(() => {
                this.setState({ renewingPactId: null });
            });
    };

    handleDeclineInvitePress = (pact: IPact) => {
        this.setState({ pactIdPendingDecline: pact.id });
    };

    handleCancelDecline = () => {
        this.setState({ pactIdPendingDecline: null });
    };

    handleConfirmDecline = () => {
        const { declinePact } = this.props;
        const { pactIdPendingDecline } = this.state;

        if (!pactIdPendingDecline) {
            return;
        }

        this.setState({
            respondingPactId: pactIdPendingDecline,
            pactIdPendingDecline: null,
        });

        declinePact(pactIdPendingDecline)
            .then(() => {
                showToast.success({
                    text1: this.translate('pages.pacts.successTitle'),
                    text2: this.translate('pages.pacts.declinedMessage'),
                    duration: DURATION.SHORT,
                });
                this.handleRefresh();
            })
            .catch(() => {
                showToast.error({
                    text1: this.translate('pages.pacts.errorTitle'),
                    text2: this.translate('pages.pacts.declineError'),
                    duration: DURATION.SHORT,
                });
            })
            .finally(() => {
                this.setState({ respondingPactId: null });
            });
    };

    /**
     * "Keep this habit, on my own." Abandons the outstanding invite server-side
     * and re-gates on the solo-unlock threshold. A 403 `solo-locked` is not an
     * error to swallow — it is the growth loop telling the user to invite more
     * friends, so it surfaces the remaining count and points at the invite flow.
     */
    handleContinueSolo = (entry: IHabitWithPactState) => {
        const { continueSoloUserHabit } = this.props;
        const { userHabit, goal } = entry;

        if (!userHabit || this.state.awaitingActionGoalId) {
            return;
        }

        this.setState({ awaitingActionGoalId: goal.id });

        continueSoloUserHabit(userHabit.id)
            .then(() => {
                showToast.success({
                    text1: this.translate('pages.habits.soloContinued.successTitle'),
                    text2: this.translate('pages.habits.soloContinued.successMessage', { habit: goal.name }),
                    duration: DURATION.SHORT,
                });
                this.handleRefresh();
            })
            .catch((err: any) => {
                // The interceptor rejects with the body itself; `err.response` is
                // always undefined here. See utilities/apiErrorMessage.
                const { body: data } = readApiError(err);
                if (data?.error === 'solo-locked') {
                    const remaining = typeof data.requiredCount === 'number' && typeof data.invitedCount === 'number'
                        ? Math.max(data.requiredCount - data.invitedCount, 1)
                        : undefined;
                    showToast.info({
                        text1: this.translate('pages.habits.soloContinued.lockedTitle'),
                        text2: remaining !== undefined
                            ? this.translate('pages.habits.soloContinued.lockedMessage', { remaining })
                            : this.translate('pages.habits.soloContinued.lockedMessageGeneric'),
                        duration: DURATION.LONG,
                    });
                    return;
                }
                showToast.error({
                    text1: this.translate('pages.pacts.errorTitle'),
                    text2: this.translate('pages.habits.soloContinued.errorMessage'),
                    duration: DURATION.SHORT,
                });
            })
            .finally(() => {
                this.setState((prev) => (prev.awaitingActionGoalId === goal.id
                    ? { ...prev, awaitingActionGoalId: null }
                    : prev));
            });
    };

    handleArchiveHabitPress = (entry: IHabitWithPactState) => {
        // Same in-flight guard as continue-solo: only one decision runs at a
        // time. Without it, confirming an archive on a second card reassigns
        // `awaitingActionGoalId` and the first card's spinner clears early.
        if (!entry.userHabit || this.state.awaitingActionGoalId) {
            return;
        }
        this.setState({ habitPendingArchive: entry.userHabit });
    };

    handleCancelArchive = () => {
        this.setState({ habitPendingArchive: null });
    };

    /**
     * Archive mutes the habit without walking away from the invite: the pact
     * stays pending, so if the friend does accept later the server revives the
     * habit automatically (see users-service acceptPact). The row simply leaves
     * the active dashboard until then.
     */
    handleConfirmArchive = () => {
        const { archiveUserHabit } = this.props;
        const { habitPendingArchive } = this.state;

        if (!habitPendingArchive) {
            return;
        }

        this.setState({
            awaitingActionGoalId: habitPendingArchive.habitGoalId,
            habitPendingArchive: null,
        });

        archiveUserHabit(habitPendingArchive.id)
            .then(() => {
                showToast.success({
                    text1: this.translate('pages.habits.habitArchived.successTitle'),
                    // The awaiting-partner wording: archiving from this card leaves
                    // the invite open, so the habit comes back on its own if the
                    // partner accepts. The habit detail screen archives a habit the
                    // user is simply done with and says something different.
                    text2: this.translate('pages.habits.habitArchived.successMessageAwaitingPartner'),
                    duration: DURATION.SHORT,
                });
                this.handleRefresh();
            })
            .catch(() => {
                showToast.error({
                    text1: this.translate('pages.pacts.errorTitle'),
                    text2: this.translate('pages.habits.habitArchived.errorMessage'),
                    duration: DURATION.SHORT,
                });
            })
            .finally(() => {
                this.setState((prev) => (prev.awaitingActionGoalId === habitPendingArchive.habitGoalId
                    ? { ...prev, awaitingActionGoalId: null }
                    : prev));
            });
    };

    setActiveTab = (tab: HabitsTab) => {
        this.setState({ activeTab: tab });
    };

    getTodayCheckinForHabit = (habitGoalId: string): IHabitCheckin | undefined => {
        const { habits } = this.props;
        return habits.todayCheckins.find((c: IHabitCheckin) => c.habitGoalId === habitGoalId);
    };

    getStreakForHabit = (habitGoalId: string): IStreak | undefined => {
        const { habits } = this.props;
        return (habits.activeStreaks || []).find((s: IStreak) => s.habitGoalId === habitGoalId);
    };

    /** Where a done row sits among the Done filter's consecutive habit rows, so they read as one card. */
    getDoneRowPosition = (habitGoalId: string): PactGroupRowPosition => {
        const rows = this.getHabitsRows('done');
        const index = rows.findIndex((row) => row.kind === 'habit' && row.entry.goal.id === habitGoalId);
        if (index < 0) {
            return 'only';
        }
        let start = index;
        while (start > 0 && rows[start - 1].kind === 'habit') {
            start -= 1;
        }
        let end = index;
        while (end < rows.length - 1 && rows[end + 1].kind === 'habit') {
            end += 1;
        }
        return getGroupPosition(index - start, end - start + 1);
    };

    /**
     * Recomputes the split and the rows together, or returns the memo when none of the
     * four inputs has moved. Both derivations share one entry because both are pure
     * functions of the same inputs and both are read on every render.
     */
    private getHabitsMemo = () => {
        const { habits, user } = this.props;
        // `EMPTY_LIST`, not a fresh `[]`: the memo compares these by identity, and a
        // literal fallback allocates a new array on every call — so any input the
        // store has not populated yet would miss the memo forever and rebuild every
        // row on every render, which is the exact cost this memo exists to avoid.
        const habitGoals = habits.habitGoals || EMPTY_LIST;
        const activePacts = habits.activePacts || EMPTY_LIST;
        const pacts = habits.pacts || EMPTY_LIST;
        const userHabits = habits.userHabits || EMPTY_LIST;
        // In the key because the live list is ordered by them: a check-in sends its habit to
        // the bottom, and a streak changes which at-risk habit leads.
        const todayCheckins = habits.todayCheckins || EMPTY_LIST;
        const activeStreaks = habits.activeStreaks || EMPTY_LIST;
        const userId = user.details?.id;
        const hold = this.orderHold;
        const memo = this.habitsRowsMemo;

        if (memo
            && memo.habitGoals === habitGoals
            && memo.activePacts === activePacts
            && memo.pacts === pacts
            && memo.userHabits === userHabits
            && memo.todayCheckins === todayCheckins
            && memo.activeStreaks === activeStreaks
            && memo.userId === userId
            && memo.hold === hold) {
            return memo;
        }

        const split = splitHabitsByPactState(habitGoals, activePacts, pacts, userId, userHabits);

        this.habitsRowsMemo = {
            habitGoals,
            activePacts,
            pacts,
            userHabits,
            todayCheckins,
            activeStreaks,
            userId,
            hold,
            split,
            rows: this.buildHabitsRows(split),
        };

        return this.habitsRowsMemo;
    };

    getHabitsByPactState = () => this.getHabitsMemo().split;

    getOutgoingInvites = (): IPact[] => {
        const { habits, user } = this.props;
        const currentUserId = user.details?.id || '';
        return (habits.pacts || []).filter(
            (p) => p.status === 'pending' && p.creatorUserId === currentUserId,
        );
    };

    isPendingInviteForMe = (pact: IPact): boolean => {
        const { habits, user } = this.props;
        // The server-computed invite list is authoritative (and is the only
        // signal on pending invites, which come back without member rows);
        // fall back to the member/partner fields for pacts surfaced by the
        // other tabs.
        return (habits.pendingInvites || []).some((invite) => invite.id === pact.id)
            || isPactInviteAwaitingResponse(pact, user.details?.id);
    };

    /** Every pact the Pacts view's last section lists: all but superseded cycles. */
    getAllPacts = (): IPact[] => {
        const { habits } = this.props;
        // Superseded cycles are already left out of the list read. They are
        // filtered again here because `getPactDetails` upserts whatever it
        // fetches into this same list — so opening an old cycle through a
        // successor's "extended from" link would otherwise put it back on the
        // dashboard, next to the cycle that replaced it.
        return (habits.pacts || []).filter((pact) => !isPactSuperseded(pact));
    };

    /**
     * The Pacts view: what used to be the Invites, Sent and All segments, as three
     * sections of one list. Invites to answer come first because they are the only
     * ones the user can settle; a pact already shown in an earlier section is not
     * repeated in "All pacts".
     */
    getPactsRows = (): IPactsRow[] => {
        // Memoized on the Redux arrays for the same reason as the habit rows: a fresh row per
        // render would defeat FlatList's cell memoization, and the pending flags rely on
        // `extraData` alone moving while a pact action is in flight.
        const pendingInvites = this.props.habits.pendingInvites || EMPTY_LIST;
        const pacts = this.props.habits.pacts || EMPTY_LIST;
        const userId = this.props.user.details?.id;
        const memo = this.pactsRowsMemo;
        if (memo && memo.pendingInvites === pendingInvites && memo.pacts === pacts && memo.userId === userId) {
            return memo.rows;
        }

        const incoming = pendingInvites;
        const outgoing = this.getOutgoingInvites();
        const shownIds = new Set([...incoming, ...outgoing].map((pact) => pact.id));
        const others = this.getAllPacts().filter((pact) => !shownIds.has(pact.id));
        const rows: IPactsRow[] = [];

        if (incoming.length > 0) {
            rows.push({
                key: 'section-incoming',
                kind: 'sectionTitle',
                title: this.translate('pages.habits.pactsView.needsAnswer', { count: incoming.length }),
            });
            incoming.forEach((pact) => rows.push({ key: `incoming-${pact.id}`, kind: 'pact', pact, variant: 'incoming' }));
        }
        if (outgoing.length > 0) {
            rows.push({
                key: 'section-outgoing',
                kind: 'sectionTitle',
                title: this.translate('pages.habits.pactsView.waitingOnFriends', { count: outgoing.length }),
            });
            // Sent invites are compact rows that read as one card (#3460), so each row knows its place.
            outgoing.forEach((pact, index) => rows.push({
                key: `outgoing-${pact.id}`,
                kind: 'pact',
                pact,
                variant: 'outgoing',
                groupPosition: getGroupPosition(index, outgoing.length),
            }));
        }
        if (others.length > 0) {
            rows.push({
                key: 'section-other',
                kind: 'sectionTitle',
                title: this.translate('pages.habits.pactsView.allPacts'),
            });
            // Compact rows grouped into one card, like "Waiting on friends" (#3460).
            others.forEach((pact, index) => rows.push({
                key: `pact-${pact.id}`,
                kind: 'pact',
                pact,
                variant: 'other',
                groupPosition: getGroupPosition(index, others.length),
            }));
        }

        this.pactsRowsMemo = { pendingInvites, pacts, userId, rows };
        return rows;
    };

    /**
     * The habits list is two titled groups in one virtualized list rather than two
     * `.map()`ed sections in a ScrollView, so that it can share the FlatList the
     * Pacts view uses instead of nesting one inside a scroll view.
     *
     * One filter's cut is taken from the memoized full list, so every row keeps its
     * identity (FlatList's cells stay memoized) and the risk order is computed once.
     *
     * To do holds what `countTodayProgress` counts as open, plus a habit still settling from
     * the check-in just made on it — it slides away once its button has finished, rather than
     * vanishing under the user's thumb. Done holds the habits checked in today: the ring's
     * numerator. All holds everything, as the old Habits segment did. Awaiting-partner habits
     * show under To do and All, since continuing solo or archiving is still for the user to do.
     */
    getHabitsRows = (tab: HabitsTab = 'allHabits'): IHabitsRow[] => {
        const memo = this.getHabitsMemo();
        if (tab === 'allHabits' || tab === 'pacts') {
            return memo.rows;
        }
        if (this.habitsFilterMemo && this.habitsFilterMemo.rows === memo.rows && this.habitsFilterMemo.tab === tab) {
            return this.habitsFilterMemo.filtered;
        }

        const doneGoalIds = new Set((this.props.habits.todayCheckins || [])
            .filter((checkin: IHabitCheckin) => checkin.status === 'completed')
            .map((checkin: IHabitCheckin) => checkin.habitGoalId));
        const keepsHabit = (row: Extract<IHabitsRow, { kind: 'habit' }>): boolean => {
            if (tab === 'done') {
                return !row.isAwaitingPartner && doneGoalIds.has(row.entry.goal.id);
            }
            return row.isAwaitingPartner || !!row.isSettling || !NOT_OPEN_TODAY.has(row.risk);
        };

        // Section titles are kept only above a section that still has rows, and the live one
        // only where it has a neighbour to be told apart from: the segment already names it.
        const filtered: IHabitsRow[] = [];
        let pendingTitle: IHabitsRow | null = null;
        memo.rows.forEach((row) => {
            if (row.kind === 'sectionTitle') {
                pendingTitle = row;
                return;
            }
            if (!keepsHabit(row)) {
                return;
            }
            if (pendingTitle) {
                filtered.push(pendingTitle);
                pendingTitle = null;
            }
            filtered.push(row);
        });
        const hasPendingSection = filtered.some((row) => row.key === 'section-pending');
        const result = hasPendingSection ? filtered : filtered.filter((row) => row.key !== 'section-live');

        this.habitsFilterMemo = { tab, rows: memo.rows, filtered: result };
        return result;
    };

    private buildHabitsRows = (
        { live, pending }: { live: IHabitWithPactState[]; pending: IHabitWithPactState[] },
    ): IHabitsRow[] => {
        const rows: IHabitsRow[] = [];

        if (live.length > 0) {
            rows.push({
                key: 'section-live',
                kind: 'sectionTitle',
                title: this.translate('pages.habits.yourHabits'),
            });
            // Most pressing first, done last — so the top of the list is what still needs a
            // check-in, and a streak about to end is never below one that is already safe.
            const ranked = live.map((entry) => {
                const streak = this.getStreakForHabit(entry.goal.id);
                const streakCount = streak?.isActive ? Number(streak.currentStreak) || 0 : 0;
                return {
                    entry,
                    streakCount,
                    risk: getHabitRisk({
                        isCompletedToday: this.getTodayCheckinForHabit(entry.goal.id)?.status === 'completed',
                        weekProgress: entry.userHabit?.weekProgress,
                        streakCount,
                        isPaused: !!getOpenPause(entry.userHabit),
                    }),
                };
            });
            const sorted = sortByHabitRisk(ranked, (item) => item);
            const hold = this.orderHold;
            if (hold) {
                // A habit that arrived during the hold has no held place, so it goes last for now.
                const heldIndex = ({ entry }: typeof sorted[number]) => {
                    const index = hold.goalIds.indexOf(entry.goal.id);
                    return index === -1 ? hold.goalIds.length : index;
                };
                sorted.sort((a, b) => heldIndex(a) - heldIndex(b));
            }
            sorted.forEach(({ entry, risk }) => rows.push({
                key: `habit-${entry.goal.id}`,
                kind: 'habit',
                entry,
                isAwaitingPartner: false,
                risk,
                isSettling: !!hold?.settlingGoalIds.includes(entry.goal.id),
            }));
        }

        if (pending.length > 0) {
            rows.push({
                key: 'section-pending',
                kind: 'sectionTitle',
                title: this.translate('pages.habits.pendingHabits'),
            });
            pending.forEach((entry) => rows.push({
                key: `habit-${entry.goal.id}`,
                kind: 'habit',
                entry,
                isAwaitingPartner: true,
            }));
        }

        return rows;
    };

    getGreeting = (): string => {
        const hour = new Date().getHours();
        if (hour < 12) {return this.translate('pages.habits.greetingMorning');}
        if (hour < 18) {return this.translate('pages.habits.greetingAfternoon');}
        return this.translate('pages.habits.greetingEvening');
    };

    /**
     * The countdown to the end of the first habit's solo week (#3267). Before it the user first
     * heard of the rule when a check-in failed on day 8. Shown from two days out, only while the
     * grace can still lock the habit; tapping it opens the invite for that habit.
     */
    renderSoloGraceCountdownBanner = () => {
        const eligibility = this.props.habits.userHabitEligibility;
        const daysLeft = getSoloGraceCountdownDays(eligibility);
        const habitGoalId = eligibility?.soloGrace?.habitGoalId;
        if (daysLeft === null || !habitGoalId) {
            return null;
        }
        const goal = this.getHabitsByPactState().live.find((entry) => entry.goal.id === habitGoalId)?.goal;

        const title = this.translate(`pages.habits.soloGraceCountdown.${soloGraceCountdownKey('bannerTitle', daysLeft)}`, {
            count: daysLeft,
        });
        const body = this.translate('pages.habits.soloGraceCountdown.bannerBody', { habitName: goal?.name || '' });

        return (
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${title}. ${body}`}
                testID="dashboard-solo-grace-countdown"
                onPress={() => this.props.navigation.navigate('CreatePactInvite', {
                    habitGoalId,
                    habitName: goal?.name,
                    habitEmoji: goal?.emoji,
                })}
                style={this.themeHabits.styles.dashboardSection}
            >
                <Text style={this.themeHabits.styles.dashboardSectionTitle}>{title}</Text>
                <Text style={this.themeHabits.styles.dashboardSectionBody}>{body}</Text>
            </Pressable>
        );
    };

    /**
     * Progress toward unlocking habits tracked alone.
     *
     * The onboarding overlay carries this too, but it stops rendering the
     * moment a user sends their first invite — which is exactly when they have
     * two invites left to go and the most reason to be told so. This screen is
     * the one they return to daily, so this is where a partial unlock stays
     * visible. It disappears the moment it is earned.
     */
    renderSoloUnlockBanner = () => {
        const { habits } = this.props;
        const { isUnlocked, hasProgress, invitedCount, requiredCount, remaining } = getSoloUnlockProgress(
            habits.userHabitEligibility,
            getConfig().featureFlags?.[FeatureFlags.ENABLE_HABITS_SOLO] === true,
        );

        if (isUnlocked || !hasProgress) {
            return null;
        }

        const title = this.translate('pages.habits.soloUnlockBannerTitle', { remaining });
        const body = this.translate('pages.habits.soloUnlockBannerBody', {
            invited: invitedCount,
            required: requiredCount,
        });

        return (
            <Pressable
                accessibilityRole="button"
                // Both lines, because an explicit label replaces the text the
                // children would otherwise compose. Titling it alone announced
                // the ask ("invite 2 more friends") while dropping the progress
                // that makes it feel finishable — the whole point of the banner.
                accessibilityLabel={`${title}. ${body}`}
                onPress={this.handleCreatePact}
                style={this.themeHabits.styles.dashboardSection}
            >
                <Text style={this.themeHabits.styles.dashboardSectionTitle}>{title}</Text>
                <Text style={this.themeHabits.styles.dashboardSectionBody}>{body}</Text>
            </Pressable>
        );
    };

    /**
     * The leaderboard half of the line under the greeting (#3445), the dashboard's only way in to
     * the leaderboard, so it is always there while the leaderboard is on: "#2 Jade League" for a
     * league rank, "#12 this week" on the global board (leagues not running, or a league this
     * build does not know), and "This week's leaderboard" before the user has any XP this week or
     * a rank has loaded. That last one is an invitation, never "#48" at 0 XP, a last place nobody
     * has earned. The XP the old card showed as a subtitle is still read out to screen readers.
     */
    getLeaderboardLine = (): { label: string; accessibilityLabel: string } | null => {
        if (!this.isLeaderboardEnabled()) {
            return null;
        }

        const { weeklyRank } = this.state;
        if (!weeklyRank || weeklyRank.points <= 0) {
            const label = this.translate('pages.habits.leaderboardJoinTitle');
            return {
                label,
                accessibilityLabel: `${label}. ${this.translate('pages.habits.leaderboardJoinSubtitle')}`,
            };
        }

        const subtitle = this.translate('pages.habits.leaderboardRankSubtitle', { points: weeklyRank.points });
        const league = this.getLeagueLabel(weeklyRank.leagueId);
        if (!league) {
            const label = this.translate('pages.habits.leaderboardRankTitle', { rank: weeklyRank.rank });
            return { label, accessibilityLabel: `${label}. ${subtitle}` };
        }

        return {
            label: this.translate('pages.habits.dashboardLeagueLine', { rank: weeklyRank.rank, league }),
            accessibilityLabel: `${this.translate('pages.habits.leaderboardLeagueRankTitle', { rank: weeklyRank.rank, league })}. ${subtitle}`,
        };
    };

    goToDailyStreak = () => {
        logAppEvent('daily_streak_detail_open', {
            userId: this.props.user?.details?.id,
            source: 'habitsDashboard',
        });
        this.props.navigation.navigate('DailyStreak');
    };

    /**
     * The capacity strip: "2 of 3 free habits in use" in the last slot, "all 3
     * in use" at the cap, and "5 habits started this month" when the start
     * window is spent. Sits above the solo banner so the wall the user is
     * about to hit comes before the ask to invite more friends. Every gate
     * lives in `getHabitCapacityNudge` — flag, entitlement, a purchasable
     * offer, a loaded tracking registry — so this renders nothing rather than
     * an ad the paywall cannot honour. The numbers come from the server's
     * eligibility payload (`readHabitCapacity`); the constant is only the
     * fallback for a server that predates them.
     */
    renderUpgradeNudge = () => {
        const { habits } = this.props;
        const nudge = getHabitCapacityNudge({
            isOfferEnabled: this.isUpgradeOfferEnabled(),
            lifetimeOffer: habits.lifetimeOffer,
            premiumOffer: habits.premiumOffer,
            ...readHabitCapacity(habits.userHabitEligibility, habits.userHabits, HABITS_FREE_HABIT_LIMIT),
        });

        if (!nudge) {
            return null;
        }

        const copyKey = nudge.variant;
        const paywallReason = {
            atCap: { reason: 'habit-limit-reached', limit: nudge.limit },
            startCap: { reason: 'habit-start-limit-reached', startLimit: nudge.limit, startWindowDays: nudge.windowDays },
            nearCap: {},
        }[nudge.variant];

        // Capacity at the wall is the explanation of a refusal, so the policy lets it
        // through early; near the wall it is a pitch and waits like any other (#3276).
        return (
            <UpsellGate moment="capacity" isAtWall={nudge.variant !== 'nearCap'} isEligible>
                {(onDismiss) => this.renderCapacityNudgeCard(nudge, copyKey, paywallReason, onDismiss)}
            </UpsellGate>
        );
    };

    renderCapacityNudgeCard = (nudge: any, copyKey: string, paywallReason: any, onDismiss: () => void) => {
        const { navigation } = this.props;

        return (
            <UpgradeNudgeCard
                source="dashboard-capacity"
                nudgeVariant={nudge.variant}
                onDismiss={nudge.variant === 'nearCap' ? onDismiss : undefined}
                dismissLabel={this.translate('pages.habits.upgradeNudge.dismiss')}
                title={this.translate(`pages.habits.upgradeNudge.${copyKey}Title`, {
                    used: nudge.used, limit: nudge.limit, days: nudge.windowDays ?? '',
                })}
                body={this.translate(`pages.habits.upgradeNudge.${copyKey}Body`, {
                    limit: nudge.limit, days: nudge.windowDays ?? '',
                })}
                onPress={() => navigation.navigate('UpgradePaywall', {
                    source: 'dashboard-capacity',
                    ...paywallReason,
                })}
                themeHabits={this.themeHabits}
            />
        );
    };

    /**
     * Streak Shield's 48 h repair, offered right after a check-in reset a run of
     * `MIN_REPAIR_OFFER_STREAK`+ days. Losing a streak is when the perk is worth the
     * most, and the capacity cap never reaches the users who care about streaks: they
     * tend to track one habit. For a Plus account it is the repair itself, not an ask;
     * for a free one it goes through the shared upsell policy (`streak-reset`) and to
     * the paywall, which repairs on purchase.
     */
    renderStreakRepairOffer = () => {
        const { pendingStreakRepair } = this.state;
        if (!pendingStreakRepair) {
            return null;
        }

        // A check-in from a push button does not know the habit's name.
        const { habitName, streakBefore } = pendingStreakRepair;
        const title = habitName
            ? this.translate('pages.habits.streakRepair.title', { count: streakBefore, habitName })
            : this.translate('pages.habits.streakRepair.titleNoHabit', { count: streakBefore });
        const hours = getRepairHoursLeft(pendingStreakRepair);
        const isPlus = this.isHabitsPlusEntitled();
        // The repair-card funnel (#3494): view → tap → paywall → purchase → repair, readable
        // by streak length, which is what a broken streak is worth to the person who lost it.
        const eventParams = {
            userId: this.props.user?.details?.id,
            streakLength: streakBefore,
            isPlus,
        };
        // One impression per broken streak, however often the dashboard remounts.
        const impressionKey = String(pendingStreakRepair.streakId);

        if (isPlus) {
            return (
                <UpgradeNudgeCard
                    source="streak-repair"
                    nudgeVariant="repair"
                    eventParams={eventParams}
                    impressionKey={impressionKey}
                    isStatus
                    title={title}
                    body={this.translate('pages.habits.streakRepair.plusBody', { hours })}
                    onPress={this.handleRepairStreak}
                    onDismiss={() => {
                        // No UpsellGate on this path (it is not an ask), so nothing else records it.
                        logAppEvent('habits_upgrade_nudge_dismiss', { ...eventParams, source: 'streak-repair' });
                        this.dismissStreakRepairOffer();
                    }}
                    dismissLabel={this.translate('pages.habits.upgradeNudge.dismiss')}
                    themeHabits={this.themeHabits}
                />
            );
        }

        const { habits, navigation } = this.props;
        const isEligible = this.isUpgradeOfferEnabled()
            && isUpgradePurchasable(habits.lifetimeOffer, habits.premiumOffer);

        return (
            <UpsellGate moment="streak-reset" isEligible={isEligible}>
                {(onDismiss) => (
                    <UpgradeNudgeCard
                        source="streak-repair"
                        nudgeVariant="repair"
                        eventParams={eventParams}
                        impressionKey={impressionKey}
                        title={title}
                        body={this.translate('pages.habits.streakRepair.freeBody', { hours })}
                        onPress={() => navigation.navigate('UpgradePaywall', {
                            source: 'streak-repair',
                            repairStreakId: pendingStreakRepair.streakId,
                            repairStreakBefore: pendingStreakRepair.streakBefore,
                        })}
                        onDismiss={() => {
                            onDismiss();
                            this.dismissStreakRepairOffer();
                        }}
                        dismissLabel={this.translate('pages.habits.upgradeNudge.dismiss')}
                        themeHabits={this.themeHabits}
                    />
                )}
            </UpsellGate>
        );
    };

    /**
     * The oldest invite still waiting on the user, unless they said "Not now" to it on this
     * visit. Null with pacts off: the Pacts view it points to would not be reachable.
     */
    getBannerInvite = (): IPact | null => {
        if (!this.arePactsEnabled()) {
            return null;
        }
        const { dismissedInviteIds } = this.state;
        const waiting = (this.props.habits.pendingInvites || [])
            .filter((invite) => !dismissedInviteIds.includes(invite.id));
        if (waiting.length === 0) {
            return null;
        }
        return [...waiting].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))[0];
    };

    dismissInviteBanner = (pactId: string) => {
        this.setState((prev) => ({ dismissedInviteIds: [...prev.dismissedInviteIds, pactId] }));
    };

    renderInviteBanner = () => {
        const invite = this.getBannerInvite();
        if (!invite) {
            return null;
        }
        const inviterNames = getOtherMemberNames(invite, this.props.user.details?.id);

        return (
            <PactInviteBanner
                invite={invite}
                inviterName={inviterNames?.[0]}
                totalCount={(this.props.habits.pendingInvites || []).length}
                isResponding={this.state.respondingPactId === invite.id}
                onJoin={() => this.handleAcceptInvite(invite)}
                onNotNow={() => this.dismissInviteBanner(invite.id)}
                onOpen={() => this.handlePactPress(invite)}
                onSeeAll={() => this.setActiveTab('pacts')}
                themeHabits={this.themeHabits}
                translate={this.translate}
            />
        );
    };

    renderHabitsListHeader = () => (
        <>
            {this.renderInviteBanner()}
            {this.renderStreakRepairOffer()}
            {this.renderUpgradeNudge()}
            {this.renderSoloGraceCountdownBanner()}
            {this.renderSoloUnlockBanner()}
        </>
    );

    renderHabitsRow = ({ item }: { item: IHabitsRow }) => {
        const { checkinLoadingIds, awaitingActionGoalId } = this.state;

        if (item.kind === 'sectionTitle') {
            return (
                <Text style={[
                    this.themeHabits.styles.dashboardSectionTitle,
                    this.themeHabits.styles.dashboardSection,
                ]}>
                    {item.title}
                </Text>
            );
        }

        const {
            goal, partnerNames, awaitingPartnerNames, userHabit,
        } = item.entry;

        // Done is a review list (#3458): compact rows with the check-in time and, for a few
        // minutes, Undo — not the full card a second time.
        const todayCheckin = this.getTodayCheckinForHabit(goal.id);
        if (this.getEffectiveTab() === 'done' && !item.isAwaitingPartner && todayCheckin?.status === 'completed') {
            return (
                <DoneHabitRow
                    habitGoal={goal}
                    checkin={todayCheckin}
                    streakCount={this.getStreakForHabit(goal.id)?.currentStreak}
                    locale={this.props.user.settings?.locale || 'en-us'}
                    isConnected={this.props.isConnected !== false}
                    isUndoing={this.state.undoingCheckinIds.has(todayCheckin.id)}
                    groupPosition={this.getDoneRowPosition(goal.id)}
                    onPress={() => this.handleHabitPress(goal)}
                    onUndo={() => this.handleUndoCheckin(goal, todayCheckin)}
                    themeHabits={this.themeHabits}
                    translate={this.translate}
                />
            );
        }

        // The two decision buttons only make sense on an awaiting-partner habit
        // whose tracking row has loaded — that is the row the actions address.
        const canDecideSoloOrArchive = item.isAwaitingPartner && !!userHabit;

        // A pact on this habit that ended in the last two weeks: offer to renew it right here, on
        // the screen the user checks in from (#3271).
        const endedPact = getRecentlyEndedPact(goal.id, this.props.habits.activePacts, this.props.habits.pacts);
        const card = (
            <HabitCard
                habitGoal={goal}
                todayCheckin={todayCheckin}
                streak={this.getStreakForHabit(goal.id)}
                weekProgress={userHabit?.weekProgress}
                risk={item.risk}
                pausedStreakCount={getOpenPause(userHabit)?.streakAtPause}
                soloGraceDaysLeft={getSoloGraceCountdownDays(this.props.habits.userHabitEligibility, {
                    habitGoalId: goal.id,
                    isPactBacked: !!partnerNames?.length || item.isAwaitingPartner || userHabit?.isSolo === false,
                })}
                onPress={() => this.handleHabitPress(goal)}
                onCheckin={() => this.handleCheckin(goal)}
                // Offered once the card settles: the extra row makes the card taller, which would
                // push the ones below it down just before they slide up.
                onAddCheckinDetail={item.isSettling ? undefined : () => this.handleAddCheckinDetail(goal)}
                isCheckinLoading={checkinLoadingIds.has(goal.id)}
                showStreak={true}
                isAwaitingPartner={item.isAwaitingPartner}
                awaitingPartnerNames={awaitingPartnerNames}
                partnerNames={partnerNames}
                onContinueSolo={canDecideSoloOrArchive ? () => this.handleContinueSolo(item.entry) : undefined}
                onArchive={canDecideSoloOrArchive ? () => this.handleArchiveHabitPress(item.entry) : undefined}
                isAwaitingActionLoading={awaitingActionGoalId === goal.id}
                themeHabits={this.themeHabits}
                translate={this.translate}
            />
        );

        if (!endedPact) {
            return card;
        }

        return (
            <View>
                <EndedPactRenewRow
                    partnerNames={getOtherMemberNames(endedPact, this.props.user.details?.id)}
                    durationDays={endedPact.durationDays || 30}
                    isRenewing={this.state.renewingPactId === endedPact.id}
                    onRenew={() => this.handleRenewPact(endedPact)}
                    themeHabits={this.themeHabits}
                    translate={this.translate}
                />
                {card}
            </View>
        );
    };

    /**
     * One entry point for both row shapes. Handing FlatList either renderer
     * directly would make it infer its element type from whichever branch it
     * saw, so the dispatch happens here instead.
     */
    renderRow = ({ item }: { item: any }) => {
        if (item.kind === 'pact') {
            return this.renderPactItem({ item: item.pact, variant: item.variant, groupPosition: item.groupPosition });
        }

        return this.renderHabitsRow({ item });
    };

    renderPactItem = ({ item, variant, groupPosition }: {
        item: IPact;
        variant: 'incoming' | 'outgoing' | 'other';
        groupPosition?: PactGroupRowPosition;
    }) => {
        const { user } = this.props;
        const { respondingPactId, nudgingPactId, renewingPactId } = this.state;

        if (variant === 'outgoing') {
            return (
                <SentInviteCard
                    pact={item}
                    locale={user.settings?.locale || 'en-us'}
                    currentUserId={user.details?.id}
                    userName={user.details?.userName || ''}
                    groupPosition={groupPosition}
                    isNudging={nudgingPactId === item.id}
                    unreachableUserIds={this.state.unreachablePartnerIds}
                    onNudge={this.handleNudge}
                    nudgePokeKey={this.state.nudgePoke?.pactId === item.id ? this.state.nudgePoke.key : undefined}
                    onInviteSomeoneElse={this.handleInviteSomeoneElse}
                    themeHabits={this.themeHabits}
                    translate={this.translate}
                    onPress={() => this.handlePactPress(item)}
                />
            );
        }

        // Any pact still awaiting this user's response gets inline actions,
        // whichever tab surfaced it (a group pact can be active for others
        // while this user's own invite is still pending).
        const isAwaitingMyResponse = this.isPendingInviteForMe(item);

        // "All pacts" is a review list, so its rows are compact (#3460). A pact still waiting on
        // this user's answer keeps the full card below, which carries Accept and Decline.
        if (variant === 'other' && !isAwaitingMyResponse) {
            return (
                <PactRow
                    pact={item}
                    currentUserId={user.details?.id}
                    groupPosition={groupPosition}
                    onPress={() => this.handlePactPress(item)}
                    onRenew={() => this.handleRenewPact(item)}
                    isRenewPending={renewingPactId === item.id}
                    onViewSourcePact={this.handleViewLineagePact}
                    onViewSuccessorPact={this.handleViewLineagePact}
                    themeHabits={this.themeHabits}
                    translate={this.translate}
                />
            );
        }

        return (
            <PactCard
                pact={item}
                currentUserId={user.details?.id || ''}
                onPress={() => this.handlePactPress(item)}
                onAccept={isAwaitingMyResponse ? () => this.handleAcceptInvite(item) : undefined}
                onDecline={isAwaitingMyResponse ? () => this.handleDeclineInvitePress(item) : undefined}
                isRespondPending={respondingPactId === item.id}
                onRenew={() => this.handleRenewPact(item)}
                isRenewPending={renewingPactId === item.id}
                onViewSourcePact={this.handleViewLineagePact}
                onViewSuccessorPact={this.handleViewLineagePact}
                showMoments
                themeHabits={this.themeHabits}
                translate={this.translate}
            />
        );
    };

    /**
     * `ListEmptyComponent` fires whenever `data` is empty, and until the first fetch settles
     * that is indistinguishable from having nothing — so every cold open of this screen showed
     * the "No habits yet" onboarding card (Create button and all) for the length of the request,
     * then replaced it with the user's actual habits. Show the loader until there is an answer.
     */
    renderEmptyStateOrLoader = () => {
        const { hasFetched, pactsLoad } = this.state;
        const isPacts = this.getEffectiveTab() === 'pacts';

        if (isPacts && pactsLoad === 'failed') {
            return (
                <HabitsLoadFailed
                    message={this.translate('pages.pacts.loadFailed')}
                    onRetry={this.handleRetryPacts}
                    retryLabel={this.translate('pages.habits.loadRetry')}
                    theme={this.themeHabits}
                />
            );
        }

        if (isPacts ? pactsLoad === 'loading' : !hasFetched) {
            return (
                <HabitsListLoader
                    label={this.translate(isPacts ? 'pages.pacts.loadingList' : 'pages.habits.loadingList')}
                    theme={this.themeHabits}
                />
            );
        }

        return this.renderEmptyState();
    };

    renderEmptyState = () => {
        const activeTab = this.getEffectiveTab();
        const hasHabits = this.getHabitsRows('allHabits').length > 0;

        // A habit filter with habits behind it is not "no habits yet": say what the filter is
        // waiting for, and point at the other one.
        if (hasHabits && (activeTab === 'todo' || activeTab === 'done')) {
            return this.renderFilterEmptyState(activeTab);
        }

        const isPacts = activeTab === 'pacts';
        const titleKey = isPacts ? 'pages.pacts.noPactsTitle' : 'pages.habits.noHabitsTitle';
        const subtitleKey = isPacts ? 'pages.pacts.noPactsSubtitle' : 'pages.habits.noHabitsSubtitle';

        return (
            <View style={this.themeHabits.styles.emptyStateContainer}>
                <View style={this.themeHabits.styles.emptyStateIconCircle}>
                    <HabitGlyph name={isPacts ? 'handshake' : 'bullseye'} size={32} color={this.themeHabits.colors.brand} />
                </View>
                <Text style={this.themeHabits.styles.emptyStateTitle}>
                    {this.translate(titleKey)}
                </Text>
                <Text style={this.themeHabits.styles.emptyStateSubtitle}>
                    {this.translate(subtitleKey)}
                </Text>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={this.translate(isPacts ? 'pages.pacts.createPactAccessibility' : 'pages.habits.newHabitAccessibility')}
                    onPress={this.handleCreatePact}
                    style={({ pressed }) => [
                        this.themeHabits.styles.emptyStateActionButton,
                        pressed && this.themeHabits.styles.pressedOpacity,
                    ]}
                >
                    <Text style={this.themeHabits.styles.emptyStateActionLabel}>
                        {this.translate(isPacts ? 'pages.pacts.createPactCta' : 'pages.habits.newHabitCta')}
                    </Text>
                </Pressable>
            </View>
        );
    };

    /**
     * To do with nothing left, or Done with nothing yet. Three cases, because "All done for
     * today" is only true when something was due: a day where every habit is paused, resting
     * or already met for the week has nothing to be done *with*.
     */
    renderFilterEmptyState = (activeTab: 'todo' | 'done') => {
        const { done, total } = this.getTodayProgress(this.getHabitsByPactState().live);
        let copy = { title: 'doneTitle', subtitle: 'doneSubtitle', action: 'doneAction', target: 'todo' as HabitsTab };
        if (activeTab === 'todo') {
            copy = total > 0 && done >= total
                ? { title: 'todoTitle', subtitle: 'todoSubtitle', action: 'todoAction', target: 'done' }
                : { title: 'nothingDueTitle', subtitle: 'nothingDueSubtitle', action: '', target: 'allHabits' };
        }

        return (
            <View style={this.themeHabits.styles.emptyStateContainer} testID={`dashboard-empty-${activeTab}`}>
                <Text style={this.themeHabits.styles.emptyStateTitle}>
                    {this.translate(`pages.habits.filterEmpty.${copy.title}`)}
                </Text>
                <Text style={this.themeHabits.styles.emptyStateSubtitle}>
                    {this.translate(`pages.habits.filterEmpty.${copy.subtitle}`)}
                </Text>
                {!!copy.action && (
                    <Pressable
                        accessibilityRole="button"
                        onPress={() => this.setActiveTab(copy.target)}
                        style={({ pressed }) => [
                            this.themeHabits.styles.emptyStateActionButton,
                            pressed && this.themeHabits.styles.pressedOpacity,
                        ]}
                    >
                        <Text style={this.themeHabits.styles.emptyStateActionLabel}>
                            {this.translate(`pages.habits.filterEmpty.${copy.action}`)}
                        </Text>
                    </Pressable>
                )}
            </View>
        );
    };

    /**
     * How many habits a filter would show. To do and Done are the header ring's two numbers
     * (still to go, and done), so the control and the ring can never disagree; All counts every
     * habit on the list, awaiting-partner ones included.
     */
    getTabCount = (tab: HabitsTab): number => {
        const { live, pending } = this.getHabitsByPactState();
        if (tab === 'allHabits') {
            return live.length + pending.length;
        }
        const { done, total } = this.getTodayProgress(live);
        if (tab === 'done') {
            return done;
        }
        if (tab === 'todo') {
            return total - done;
        }

        return 0;
    };

    /** Invites waiting on the user's answer: the Pacts button's badge, as on the tab bar. */
    getPactInviteCount = (): number => (this.props.habits.pendingInvites || []).length;

    /**
     * Segmented control over the habit list. Three segments, so each has room for its label and
     * its count pill at the pill layout's widths.
     */
    renderTabBar = () => {
        // `getEffectiveTab`, not `state.activeTab`, so the highlighted segment and the
        // list below it can never disagree about which segment is showing.
        const activeTab = this.getEffectiveTab();

        return (
            <View style={this.themeHabits.styles.segmentedControl} accessibilityRole="tablist">
                {HABIT_FILTERS.map((tab) => {
                    const isActive = activeTab === tab;
                    const label = this.translate(TAB_LABEL_KEYS[tab]);
                    const count = this.getTabCount(tab);
                    return (
                        <Pressable
                            key={tab}
                            accessibilityRole="tab"
                            accessibilityState={{ selected: isActive }}
                            accessibilityLabel={`${label}, ${count}`}
                            onPress={() => this.setActiveTab(tab)}
                            testID={`dashboard-filter-${tab}`}
                            style={[
                                this.themeHabits.styles.segmentedControlItem,
                                isActive && this.themeHabits.styles.segmentedControlItemActive,
                            ]}
                        >
                            {/* Label and count are siblings so the label truncates first and the
                                count is never clipped (#3456). The selected segment's count sits in
                                a brand pill, the same number the header ring shows. */}
                            <View style={this.themeHabits.styles.segmentedControlItemContent}>
                                <Text
                                    numberOfLines={1}
                                    style={[
                                        this.themeHabits.styles.segmentedControlLabel,
                                        isActive && this.themeHabits.styles.segmentedControlLabelActive,
                                    ]}
                                >
                                    {label}
                                </Text>
                                <View
                                    style={isActive
                                        ? this.themeHabits.styles.segmentedControlCountPillActive
                                        : this.themeHabits.styles.segmentedControlCountPill}
                                >
                                    <Text
                                        numberOfLines={1}
                                        style={[
                                            this.themeHabits.styles.segmentedControlCount,
                                            isActive && this.themeHabits.styles.segmentedControlCountActive,
                                        ]}
                                    >
                                        {count}
                                    </Text>
                                </View>
                            </View>
                        </Pressable>
                    );
                })}
            </View>
        );
    };

    /**
     * Today's local date, as the check-ins count it, formatted in the app's locale rather than
     * the device's. Read at render, so the foreground refresh (`handleAppStateChange`) that
     * reloads today's list after midnight also rolls the date over.
     */
    formatTodayDate = (): string => new Date().toLocaleDateString(this.props.user.settings?.locale || 'en-us', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
    });

    /**
     * "TODAY · Fri, Dec 11" above the filter (#3457): To do and Done are about today, and nothing
     * else on the screen says so. One header for screen readers, not a label on every segment.
     */
    renderTodayRow = () => {
        const label = this.translate('pages.habits.todayLabel');
        const date = this.formatTodayDate();

        return (
            <View
                style={this.themeHabits.styles.todayRow}
                accessible
                accessibilityRole="header"
                accessibilityLabel={`${label}, ${date}`}
                testID="dashboard-today-row"
            >
                <Text style={this.themeHabits.styles.todayRowLabel} numberOfLines={1}>{label}</Text>
                <Text style={this.themeHabits.styles.todayRowDate} numberOfLines={1}>{date}</Text>
            </View>
        );
    };

    /** The Pacts view's title row, in the segmented control's place. */
    renderPactsViewHeader = () => (
        <View style={this.themeHabits.styles.pactsViewHeader}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={this.translate('pages.habits.pactsView.back')}
                onPress={() => this.setActiveTab('todo')}
                hitSlop={8}
                testID="dashboard-pacts-back"
                style={({ pressed }) => [this.themeHabits.styles.pactsViewBackButton, pressed && this.themeHabits.styles.pressedOpacity]}
            >
                <TherrIcon name="go-back" size={20} style={this.themeHabits.styles.pactsViewBackIcon} />
            </Pressable>
            <Text style={this.themeHabits.styles.pactsViewTitle} accessibilityRole="header">
                {this.translate('pages.habits.pactsView.title')}
            </Text>
        </View>
    );

    render() {
        const { navigation, user } = this.props;
        const {
            isRefreshing, isPullRefresh, hasFetched, pactsLoad, pactIdPendingDecline,
            checkinLoadingIds, respondingPactId, renewingPactId, nudgingPactId,
            awaitingActionGoalId, habitPendingArchive, companionHopSignal, companionDanceSignal,
        } = this.state;
        const { done: doneToday, total: totalToday } = this.getTodayProgress(this.getHabitsByPactState().live);
        const activeTab = this.getEffectiveTab();
        const isHabitsTab = activeTab !== 'pacts';
        const data: any[] = isHabitsTab ? this.getHabitsRows(activeTab) : this.getPactsRows();
        const isDayDone = totalToday > 0 && doneToday >= totalToday;
        // Everything a row renders that does not live in `data`. Recomposed every render so
        // it is never `===` to the previous value once any of these moves.
        const extraData = [
            respondingPactId, renewingPactId, nudgingPactId,
            this.state.nudgePoke?.key,
            this.state.unreachablePartnerIds.join(','),
            // The awaiting-partner card's spinner keys off this; without it here the
            // continue-solo/archive buttons would neither spin nor disable while their
            // request runs — the same second-tap hole the pact flags close.
            awaitingActionGoalId,
            // The ids themselves, not the count: one check-in finishing as another starts
            // leaves the size unchanged while the row that should be spinning has moved.
            [...checkinLoadingIds].sort().join(','),
            // VirtualizedList is a PureComponent and `ListEmptyComponent` is a stable bound
            // method here, so on an empty list nothing in its props moves when the first fetch
            // settles — the loader would sit there forever instead of handing over to the empty
            // state. This is the only thing that tells it to look again.
            hasFetched,
            pactsLoad,
            // The solo-grace countdown on a habit card reads eligibility, which none of the rows'
            // own data carries; a refetch that starts or clears the countdown must re-render (#3267).
            this.props.habits.userHabitEligibility?.soloGrace?.endsAt || '',
            this.props.habits.userHabitEligibility?.soloGrace?.hasSharedInvite ? 'shared' : '',
            this.props.habits.userHabitEligibility?.invitedCount ?? '',
            // The invite banner sits in the list header and reads these, which no row carries.
            this.state.dismissedInviteIds.join(','),
            (this.props.habits.pendingInvites || []).length,
            activeTab,
        ].join('|');
        // The streak and league line under the greeting (#3445). Nothing to report before the
        // first habit, where "0-day streak" would be the whole message.
        const hasLiveHabits = this.getHabitsByPactState().live.length > 0;
        const leaderboardLine = hasLiveHabits ? this.getLeaderboardLine() : null;

        return (
            <PactOnboardingGuard navigation={navigation} isBypassed={this.isOnboardingBypassed()}>
                <BaseStatusBar therrThemeName={user.settings?.mobileThemeName} />
                {/* `edges={[]}`: Layout pads the header and MainButtonMenu below pads the
                    bottom, so this view applies no inset of its own. */}
                <SafeAreaView
                    edges={[]}
                    style={[this.theme.styles.safeAreaView, this.themeHabits.styles.dashboardContainer]}
                >
                    <HabitsDashboardHeader
                        greeting={isDayDone ? this.translate('pages.habits.dashboardAllDone') : this.getGreeting()}
                        done={doneToday}
                        total={totalToday}
                        isCompanionShown={this.isCompanionEnabled()}
                        achievements={user.achievements}
                        accountCreatedAt={user.details?.createdAt}
                        brandMemberships={user.details?.brandVariations}
                        hopSignal={companionHopSignal}
                        danceSignal={companionDanceSignal}
                        onPressCompanion={this.goToAchievements}
                        // Null until the summary has loaded, so the line never flashes "0".
                        streakDays={hasLiveHabits && this.props.habits?.dailyStreak
                            ? (this.props.habits.dailyStreak.currentStreak || 0)
                            : null}
                        onPressStreak={this.goToDailyStreak}
                        leaderboardLabel={leaderboardLine?.label}
                        leaderboardAccessibilityLabel={leaderboardLine?.accessibilityLabel}
                        onPressLeaderboard={this.goToLeaderboard}
                        themeHabits={this.themeHabits}
                        translate={this.translate}
                    />

                    {isHabitsTab && this.renderTodayRow()}
                    {isHabitsTab ? this.renderTabBar() : this.renderPactsViewHeader()}

                    <FlatList
                        ref={this.listRef}
                        data={data}
                        // Habit rows carry a composed `key`; pacts are keyed by id.
                        keyExtractor={(item: any) => item.key || item.id}
                        renderItem={this.renderRow}
                        // A check-in moves its habit from "at risk" to "done" (`sortByHabitRisk`), so
                        // the row just tapped changes place; this slides it there, once its button
                        // has finished (`holdOrderForCheckin`).
                        CellRendererComponent={SlidingCell}
                        // Required, not defensive. VirtualizedList's CellRenderer is a
                        // PureComponent that is handed only `item`, `index` and `renderItem`
                        // — none of which change while a pact action is in flight, because
                        // the pact segments render Redux arrays whose rows keep their
                        // identity across a local setState. Without this every pending flag
                        // below is invisible: Accept/Decline/Nudge/Renew would neither show
                        // their spinner nor go `disabled`, leaving each of them open to a
                        // second tap on a request that is already running.
                        extraData={extraData}
                        ListHeaderComponent={isHabitsTab ? this.renderHabitsListHeader : undefined}
                        ListEmptyComponent={this.renderEmptyStateOrLoader}
                        ListFooterComponent={this.renderListFooter}
                        refreshControl={
                            <RefreshControl
                                refreshing={isRefreshing && (isPullRefresh || Platform.OS !== 'ios')}
                                onRefresh={this.handlePullToRefresh}
                            />
                        }
                        contentContainerStyle={this.themeHabits.styles.pactsListContent}
                    />
                </SafeAreaView>
                <NewPactButton
                    kind={this.getEffectiveTab() === 'pacts' ? 'pact' : 'habit'}
                    onPress={this.handleCreatePact}
                    themeHabits={this.themeHabits}
                    translate={this.translate}
                />
                <MainButtonMenu
                    navigation={navigation}
                    onActionButtonPress={this.handleRefresh}
                    translate={this.translate}
                    user={user}
                    themeMenu={this.themeMenu}
                />
                <ConfirmModal
                    isVisible={!!pactIdPendingDecline}
                    onCancel={this.handleCancelDecline}
                    onConfirm={this.handleConfirmDecline}
                    text={this.translate('pages.pacts.confirmDecline')}
                    textConfirm={this.translate('modals.confirmModal.confirm')}
                    textCancel={this.translate('modals.confirmModal.cancel')}
                    translate={this.translate}
                    themeButtons={this.themeButtons}
                />
                <ConfirmModal
                    isVisible={!!habitPendingArchive}
                    onCancel={this.handleCancelArchive}
                    onConfirm={this.handleConfirmArchive}
                    text={this.translate('pages.habits.habitArchived.confirmAwaitingPartner')}
                    textConfirm={this.translate('pages.habits.habitArchived.confirmButton')}
                    textCancel={this.translate('modals.confirmModal.cancel')}
                    translate={this.translate}
                    themeButtons={this.themeButtons}
                />
            </PactOnboardingGuard>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(HabitsDashboard);
