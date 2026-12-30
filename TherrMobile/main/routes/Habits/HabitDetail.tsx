import React from 'react';
import {
    View, Text, ScrollView, Pressable,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { HabitActions, MapActions } from 'therr-react/redux/actions';
import { HabitsChallengesService } from 'therr-react/services';
import {
    IUserState, IHabitsState, IHabitGoal, IHabitCheckin, IHabitCheckinProof, IStreak,
    IPact, IUserHabit, UserHabitNotificationCategory,
} from 'therr-react/types';
import { RefreshControl } from 'react-native-gesture-handler';
import Toast from 'react-native-toast-message';
import {
    HabitGoalTypes, hasReachedSavingsTarget, isMeasuredHabitGoal, sumSavingsAmounts,
} from 'therr-js-utilities/constants';
import { formatSavingsAmount, getSavingsProgressFraction } from '../../utilities/savingsFormat';
import { formatHabitAmount, getHabitAmountUnitLabel } from '../../utilities/habitAmountFormat';
import AmountTrackingPicker from '../../components/Habits/AmountTrackingPicker';
import {
    fromGoal as amountTrackingFromGoal,
    getAmountTrackingProblem,
    isSameAmountTracking,
    toGoalFields as amountTrackingToGoalFields,
    IAmountTrackingChoice,
} from '../Pacts/amountTrackingOptions';
import translator from '../../utilities/translator';
import { buildStyles } from '../../styles';
import { buildStyles as buildMenuStyles, buttonMenuHeight } from '../../styles/navigation/buttonMenu';
import { buildStyles as buildHabitStyles } from '../../styles/habits';
import { buildStyles as buildConfirmModalStyles } from '../../styles/modal/confirmModal';
import { buildStyles as buildButtonsStyles } from '../../styles/buttons';
import BaseStatusBar from '../../components/BaseStatusBar';
import MainButtonMenu from '../../components/ButtonMenu/MainButtonMenu';
import ConfirmModal from '../../components/Modals/ConfirmModal';
import BaseModal from '../../components/Modals/BaseModal';
import ModalButton from '../../components/Modals/ModalButton';
import {
    CheckinButton, CheckinDayDetailSheet, HabitCalendar, HabitNotificationSettings, HabitsListLoader, HabitsLoadFailed, StreakWidget,
} from '../../components/Habits';
import CadencePicker from '../../components/Habits/CadencePicker';
import {
    canEditCadence,
    fromGoal as cadenceFromGoal,
    isComplete as isCadenceComplete,
    isSameCadence,
    toGoalFields as cadenceToGoalFields,
    CadenceChoice,
} from '../Pacts/cadenceOptions';
import { getProofMediaRequests, resolveProofUris } from './checkinDayDetail';
import { getHabitPact, getPartnerNames } from './pactState';
import {
    getFreezeConsumed,
    getStreakSavedByFreeze,
    streakFreezeRuleParams,
} from '../../utilities/streakFreezes';
import { getApiErrorMessage } from '../../utilities/apiErrorMessage';
import { getHabitCapPaywallParams } from '../../utilities/habitCapPaywall';
import { readSoloGraceEnded } from '../../utilities/soloGrace';
import celebrationQueue, { enqueueStreakCelebration } from '../../utilities/celebrationQueue';
import { logAppEvent } from '../../utilities/analyticsEvents';
import { rememberStreakBroken } from '../../utilities/streakRepair';
import { toLocalDateKey } from '../../utilities/localDateKey';
import { onHabitCheckinCompleted } from '../../utilities/habitCheckinMoments';
import { DURATION, showToast } from '../../utilities/toasts';
import getDeviceTimeZone from '../../utilities/deviceTimeZone';
import { IChallenge, isChallenge } from '../Challenges/challengeFormat';
import { formatCalendarDate } from '../../utilities/formatCalendarDate';
import handleMentionPress from '../../utilities/handleMentionPress';
import remountOnParamChange from '../../utilities/remountOnParamChange';
import {
    getFirstPauseReminderDate,
    getNextPauseReminderDate,
    getPauseAvailability,
    getPauseOffer,
    localDayToDate,
    PAUSE_COOLDOWN_DAYS,
} from './habitPause';

/** Sunday-first, matching `targetDaysOfWeek` and the `daysOfWeekShort` dictionary. */
const CADENCE_DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

interface IHabitDetailDispatchProps {
    getUserGoals: Function;
    getCheckinsByRange: Function;
    getStreakByHabit: Function;
    createCheckin: Function;
    getCheckinProofs: Function;
    fetchMedia: Function;
    getUserHabits: Function;
    getUserPacts: Function;
    archiveUserHabit: Function;
    pauseUserHabit: Function;
    resumeUserHabit: Function;
    updateHabitNotificationPreferences: Function;
    updateGoal: Function;
}

interface IStoreProps extends IHabitDetailDispatchProps {
    user: IUserState;
    habits: IHabitsState;
    content: any;
}

/**
 * Opened from a retention email's "check in" button (#3286): `highlightCheckin` draws the eye to
 * it. Read loosely rather than added to the params type, which the route table checks.
 */
const isCheckinHighlighted = (params: unknown): boolean => !!(params as { highlightCheckin?: boolean } | undefined)?.highlightCheckin;

export interface IHabitDetailProps extends IStoreProps {
    navigation: any;
    route: {
        params: {
            habitGoalId: string;
        };
    };
}

interface IHabitDetailState {
    /** Where the request for a habit that was not in the store stands. Not read once the habit is. */
    habitLoad: 'loading' | 'loaded' | 'failed';
    isRefreshing: boolean;
    isCheckinLoading: boolean;
    calendarMonth: Date;
    checkins: IHabitCheckin[];
    /** The month `checkins` belong to, null until one has loaded. */
    checkinsMonth: Date | null;
    isLoadingCheckins: boolean;
    streak: IStreak | null;
    selectedDay: Date | null;
    selectedDayCheckin?: IHabitCheckin;
    dayProofs: IHabitCheckinProof[];
    isLoadingDayProofs: boolean;
    hasDayProofError: boolean;
    /** True while the archive confirmation modal is up. */
    isConfirmingArchive: boolean;
    isArchiving: boolean;
    /** True while the "what pausing does" explainer is up. */
    isConfirmingPause: boolean;
    /** A pause or resume request is in flight. */
    isPauseUpdating: boolean;
    /**
     * The cadence editor. `draftCadence` is null while the sheet is closed — it is seeded from
     * the goal on open rather than kept in sync, so a refresh landing mid-edit cannot overwrite
     * what the user is in the middle of choosing.
     */
    draftCadence: CadenceChoice | null;
    isSavingCadence: boolean;
    /** The amount tracking editor, null while closed. Seeded from the goal on open. */
    draftAmountTracking: IAmountTrackingChoice | null;
    isSavingAmountTracking: boolean;
    /**
     * The running challenge on this habit the user is on the board of — theirs or a friend's.
     * When set, the challenge row opens it instead of starting a second one.
     */
    runningChallenge: IChallenge | null;
}

const mapStateToProps = (state: any) => ({
    user: state.user,
    habits: state.habits,
    // `content.media` is the path -> displayable-URL map `fetchMedia` fills.
    // Proofs live in the private bucket, so they cannot be built from a path
    // client-side the way public content can.
    content: state.content,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    getUserGoals: HabitActions.getUserGoals,
    getCheckinsByRange: HabitActions.getCheckinsByRange,
    getStreakByHabit: HabitActions.getStreakByHabit,
    createCheckin: HabitActions.createCheckin,
    getCheckinProofs: HabitActions.getCheckinProofs,
    fetchMedia: MapActions.fetchMedia,
    getUserHabits: HabitActions.getUserHabits,
    getUserPacts: HabitActions.getUserPacts,
    archiveUserHabit: HabitActions.archiveUserHabit,
    pauseUserHabit: HabitActions.pauseUserHabit,
    resumeUserHabit: HabitActions.resumeUserHabit,
    updateHabitNotificationPreferences: HabitActions.updateHabitNotificationPreferences,
    updateGoal: HabitActions.updateGoal,
}, dispatch);

export class HabitDetail extends React.Component<IHabitDetailProps, IHabitDetailState> {
    private translate: (key: string, params?: any) => string;
    private theme = buildStyles();
    private themeMenu = buildMenuStyles();
    private themeHabits = buildHabitStyles();
    private themeConfirmModal = buildConfirmModalStyles();
    private themeButtons = buildButtonsStyles();
    /**
     * Also true while the screen is frozen behind two others, and then it comes back with its state.
     * So use it to skip navigation, never to skip a setState that ends a wait (#3763).
     */
    private isUnmounted = false;
    private unsubscribeFocus?: () => void;
    /** Only the latest request may fill the calendar: two quick month taps can answer out of order. */
    private latestCheckinsRequestId = 0;

    constructor(props: IHabitDetailProps) {
        super(props);

        const today = new Date();
        this.state = {
            habitLoad: this.getHabitGoal() ? 'loaded' : 'loading',
            isRefreshing: false,
            isCheckinLoading: false,
            calendarMonth: new Date(today.getFullYear(), today.getMonth(), 1),
            checkins: [],
            checkinsMonth: null,
            // The first load starts on mount, and until then nothing has failed
            isLoadingCheckins: true,
            streak: null,
            selectedDay: null,
            selectedDayCheckin: undefined,
            dayProofs: [],
            isLoadingDayProofs: false,
            hasDayProofError: false,
            isConfirmingArchive: false,
            isArchiving: false,
            isConfirmingPause: false,
            isPauseUpdating: false,
            draftCadence: null,
            isSavingCadence: false,
            draftAmountTracking: null,
            isSavingAmountTracking: false,
            runningChallenge: null,
        };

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
        this.setHeaderTitle();

        this.handleRefresh();
        this.loadPacts();
        this.loadRunningChallenge();
        // Back from starting, joining or ending a challenge should swap the row.
        this.unsubscribeFocus = this.props.navigation.addListener?.('focus', this.loadRunningChallenge);
        this.handlePauseOfferParam();
    };

    componentDidUpdate(prevProps: IHabitDetailProps) {
        // A cold open from a push has no habit to name the header after until it loads (#3946)
        if (prevProps.habits.habitGoals !== this.props.habits.habitGoals) {
            this.setHeaderTitle();
        }

        // The tracking row may arrive after mount (a cold open from the notification), and the
        // param may change while this screen is already on the stack (a second push tapped).
        if (prevProps.habits.userHabits !== this.props.habits.userHabits
            || getPauseOffer(prevProps.route.params) !== getPauseOffer(this.props.route.params)) {
            this.handlePauseOfferParam();
        }
    }

    componentWillUnmount() {
        this.isUnmounted = true;
        this.unsubscribeFocus?.();
    }

    setHeaderTitle = () => {
        this.props.navigation.setOptions({
            title: this.getHabitGoal()?.name || this.translate('pages.habits.detailTitle'),
        });
    };

    /**
     * Requests the habit when it is not in the store: this screen opens from pushes and links, where
     * nothing else has run (#3946). "Not found" is only true once the server has answered, so a
     * request that failed, or resolved with nothing because the phone is offline, is told apart.
     */
    loadMissingHabit = () => {
        if (this.getHabitGoal()) {
            return;
        }

        this.setState({ habitLoad: 'loading' });
        this.props.getUserGoals()
            .then((goals: any) => this.setState({ habitLoad: goals ? 'loaded' : 'failed' }))
            .catch(() => this.setState({ habitLoad: 'failed' }));
    };

    /**
     * Arrived from a streak nudge's "Pause" button: open the pause dialog, so the one thing to do
     * next is in front of the user with its consequences spelled out and a single confirm button.
     * Waits for the tracking row, because pausing addresses it. If the habit cannot be paused right
     * now — already paused, or inside the re-pause cooldown — say why instead of opening a dialog
     * whose confirm would be refused.
     */
    handlePauseOfferParam = () => {
        const { navigation, route } = this.props;
        if (getPauseOffer(route.params) !== 'open') {
            return;
        }
        const userHabit = this.getUserHabit();
        if (!userHabit) {
            return;
        }

        navigation.setParams?.({ pauseOffer: 'suggest' });
        const availability = getPauseAvailability(userHabit);

        if (availability?.kind === 'available') {
            this.setState({ isConfirmingPause: true });
            return;
        }
        if (availability?.kind === 'paused') {
            showToast.info({ text1: this.translate('pages.habits.pause.alreadyPaused') });
            return;
        }
        if (availability?.kind === 'cooldown') {
            showToast.info({
                text1: this.translate('pages.habits.pause.cooldownHint', {
                    date: formatCalendarDate(availability.availableOn, this.translate),
                }),
            });
        }
    };

    /**
     * One board per habit: find the running challenge on this habit the user is already in.
     * A failed read keeps whatever is on screen — the server refuses a duplicate anyway and
     * hands the existing challenge back, so the worst case is one extra tap.
     */
    loadRunningChallenge = () => {
        const { habitGoalId } = this.props.route.params;

        HabitsChallengesService.getMine(getDeviceTimeZone() || undefined)
            .then((response: any) => {
                const list = response?.data?.challenges;
                if (this.isUnmounted || !Array.isArray(list)) return;
                const running = list.find((challenge: any) => isChallenge(challenge)
                    && challenge.habitGoalId === habitGoalId
                    && challenge.status === 'active'
                    && !challenge.hasEnded);
                this.setState({ runningChallenge: running || null });
            })
            .catch(() => undefined);
    };

    getHabitGoal = (): IHabitGoal | undefined => {
        const { habits, route } = this.props;
        const { habitGoalId } = route.params;
        return habits.habitGoals.find((g: IHabitGoal) => g.id === habitGoalId);
    };

    /**
     * The tracking row for this habit — the thing archive and the notification
     * switches actually address. Keyed on the goal, because that is all the route
     * carries and it is what the user tapped.
     *
     * Not guaranteed to be loaded: this screen is reachable from a push
     * notification deep link with nothing else fetched. Both features render only
     * once it resolves, rather than guessing an id.
     */
    /**
     * The running total for a savings habit, on the solo/habit view.
     *
     * Deliberately simpler than the pact card: there is one participant, so there is no
     * breakdown to show and the per-member/group distinction collapses — both scopes
     * compute the same number for one person.
     *
     * `totalSaved` is absent on a response from a users-service that predates the
     * feature. That is "unknown", not zero, so the card is not rendered at all rather
     * than claiming the user has saved nothing.
     */
    renderSavingsCard = (userHabit?: IUserHabit) => {
        if (userHabit?.goalType !== HabitGoalTypes.SAVINGS_GOAL || userHabit.totalSaved === undefined) {
            return null;
        }

        const { totalSaved, targetAmount, currencyCode } = userHabit;
        const locale = this.props.user?.settings?.locale;
        const fraction = getSavingsProgressFraction(totalSaved, targetAmount);
        const hasReached = hasReachedSavingsTarget(totalSaved, targetAmount);

        return (
            <View style={this.themeHabits.styles.streakWidgetContainer}>
                <Text style={this.themeHabits.styles.streakWidgetTitle}>
                    {this.translate('pages.habits.savings.cardTitle')}
                </Text>
                <Text style={{ fontSize: 30, fontWeight: '700', paddingTop: 4 }}>
                    {formatSavingsAmount(totalSaved, currencyCode, locale)}
                </Text>
                <Text style={this.themeHabits.styles.habitCardSubtitle}>
                    {targetAmount
                        ? this.translate('pages.habits.savings.totalSavedOfTarget', {
                            target: formatSavingsAmount(targetAmount, currencyCode, locale),
                        })
                        : this.translate('pages.habits.savings.totalSavedNoTarget')}
                </Text>
                {fraction !== null && (
                    <View
                        accessibilityRole="progressbar"
                        style={{
                            height: 8,
                            borderRadius: 4,
                            backgroundColor: 'rgba(0,0,0,0.12)',
                            marginTop: 12,
                            overflow: 'hidden',
                        }}
                    >
                        <View
                            style={{
                                height: 8,
                                borderRadius: 4,
                                width: `${Math.round(fraction * 100)}%`,
                                backgroundColor: this.themeHabits.colors.primary3,
                            }}
                        />
                    </View>
                )}
                {hasReached && (
                    <Text
                        style={{
                            paddingTop: 8,
                            fontSize: 14,
                            fontWeight: '600',
                            color: this.themeHabits.colors.alertSuccess,
                        }}
                    >
                        {this.translate('pages.habits.savings.goalReached')}
                    </Text>
                )}
            </View>
        );
    };

    /**
     * This week's amount on a measured habit, against its weekly target when it has one.
     *
     * `weekAmount` is absent when the server could not resolve the user's week, or predates
     * the feature. That is "unknown", so the card is not drawn rather than claiming zero.
     */
    renderAmountCard = (userHabit?: IUserHabit) => {
        if (!userHabit || !isMeasuredHabitGoal(userHabit) || userHabit.weekAmount === undefined) {
            return null;
        }

        const {
            weekAmount, totalAmount, targetAmount, amountUnit,
        } = userHabit;
        const locale = this.props.user?.settings?.locale;
        const format = (amount: number) => formatHabitAmount(amount, amountUnit, this.translate, locale);
        const fraction = getSavingsProgressFraction(weekAmount, targetAmount);
        const hasReached = hasReachedSavingsTarget(weekAmount, targetAmount);

        return (
            <View style={this.themeHabits.styles.streakWidgetContainer}>
                <Text style={this.themeHabits.styles.streakWidgetTitle}>
                    {this.translate('pages.habits.amounts.cardTitle')}
                </Text>
                <Text style={{ fontSize: 30, fontWeight: '700', paddingTop: 4 }}>
                    {format(weekAmount)}
                </Text>
                <Text style={this.themeHabits.styles.habitCardSubtitle}>
                    {targetAmount
                        ? this.translate('pages.habits.amounts.weekOfTarget', { target: format(targetAmount) })
                        : this.translate('pages.habits.amounts.weekNoTarget')}
                </Text>
                {fraction !== null && (
                    <View
                        accessibilityRole="progressbar"
                        style={{
                            height: 8,
                            borderRadius: 4,
                            backgroundColor: 'rgba(0,0,0,0.12)',
                            marginTop: 12,
                            overflow: 'hidden',
                        }}
                    >
                        <View
                            style={{
                                height: 8,
                                borderRadius: 4,
                                width: `${Math.round(fraction * 100)}%`,
                                backgroundColor: this.themeHabits.colors.primary3,
                            }}
                        />
                    </View>
                )}
                {hasReached && (
                    <Text
                        style={{
                            paddingTop: 8,
                            fontSize: 14,
                            fontWeight: '600',
                            color: this.themeHabits.colors.alertSuccess,
                        }}
                    >
                        {this.translate('pages.habits.amounts.weeklyTargetReached')}
                    </Text>
                )}
                {!hasReached && !!targetAmount && (
                    <Text style={[this.themeHabits.styles.habitCardSubtitle, { paddingTop: 8 }]}>
                        {this.translate('pages.habits.amounts.remainingThisWeek', {
                            amount: format(Math.max(0, sumSavingsAmounts([targetAmount, -weekAmount]))),
                        })}
                    </Text>
                )}
                {totalAmount !== undefined && (
                    <Text style={[this.themeHabits.styles.habitCardSubtitle, { paddingTop: 4 }]}>
                        {this.translate('pages.habits.amounts.allTime', { amount: format(totalAmount) })}
                    </Text>
                )}
            </View>
        );
    };

    describeAmountTracking = (habitGoal: IHabitGoal): string => {
        if (!isMeasuredHabitGoal(habitGoal)) {
            return this.translate('pages.habits.amounts.rowOff');
        }

        const unit = getHabitAmountUnitLabel(habitGoal.amountUnit, this.translate);
        if (!habitGoal.targetAmount) {
            return unit;
        }

        return this.translate('pages.habits.amounts.rowWithTarget', {
            unit,
            target: formatHabitAmount(
                habitGoal.targetAmount,
                habitGoal.amountUnit,
                this.translate,
                this.props.user?.settings?.locale,
            ),
        });
    };

    handleEditAmountTrackingPress = () => {
        const habitGoal = this.getHabitGoal();
        if (!canEditCadence(habitGoal, this.props.user?.details?.id)) {
            return;
        }
        this.setState({ draftAmountTracking: amountTrackingFromGoal(habitGoal) });
    };

    handleCancelAmountTracking = () => {
        this.setState({ draftAmountTracking: null });
    };

    /**
     * Save the amount tracking choice. Turning it off sends `amountUnit: null`, which also
     * clears the weekly target server-side; amounts already recorded on past check-ins are
     * kept, so turning it back on later shows them again.
     */
    handleSaveAmountTracking = () => {
        const { updateGoal, getUserHabits } = this.props;
        const habitGoal = this.getHabitGoal();
        const { draftAmountTracking } = this.state;

        if (!habitGoal || !draftAmountTracking || getAmountTrackingProblem(draftAmountTracking)) {
            return;
        }

        if (isSameAmountTracking(draftAmountTracking, habitGoal)) {
            this.setState({ draftAmountTracking: null });
            return;
        }

        this.setState({ isSavingAmountTracking: true });

        updateGoal(habitGoal.id, amountTrackingToGoalFields(draftAmountTracking, isMeasuredHabitGoal(habitGoal)))
            .then(() => {
                this.setState({ draftAmountTracking: null });
                showToast.success({
                    text1: this.translate('pages.habits.amounts.editSaved'),
                });
                // The week and all-time amounts arrive on `habits.userHabits`, which
                // `updateGoal` does not touch.
                return getUserHabits(undefined, getDeviceTimeZone() || undefined).catch(() => undefined);
            })
            .catch(() => {
                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                    text2: this.translate('pages.habits.amounts.editFailed'),
                });
            })
            .finally(() => {
                this.setState({ isSavingAmountTracking: false });
            });
    };

    getUserHabit = (): IUserHabit | undefined => {
        const { habits, route } = this.props;
        const { habitGoalId } = route.params;
        return (habits.userHabits || []).find((h: IUserHabit) => h.habitGoalId === habitGoalId);
    };

    getDateRange = (month: Date): { startDate: string; endDate: string } => {
        const startDate = new Date(month.getFullYear(), month.getMonth(), 1);
        const endDate = new Date(month.getFullYear(), month.getMonth() + 1, 0);

        return {
            startDate: toLocalDateKey(startDate),
            endDate: toLocalDateKey(endDate),
        };
    };

    /**
     * The check-ins of one month. Never rejects: the calendar says for itself when a month could
     * not load, by going back to the one it still has (#3947), or with a retry when it has none (#3951).
     */
    loadCheckins = (month: Date): Promise<void> => {
        const { getCheckinsByRange, route } = this.props;
        const { startDate, endDate } = this.getDateRange(month);

        this.latestCheckinsRequestId += 1;
        const requestId = this.latestCheckinsRequestId;
        this.setState({ isLoadingCheckins: true });

        return getCheckinsByRange(startDate, endDate, route.params.habitGoalId)
            // Offline, the action resolves with nothing. That is not a month without check-ins.
            .catch(() => undefined)
            .then((checkins?: IHabitCheckin[]) => {
                if (requestId !== this.latestCheckinsRequestId) {
                    return;
                }
                if (checkins) {
                    this.setState({ checkins, checkinsMonth: month, isLoadingCheckins: false });
                    return;
                }

                const { checkinsMonth } = this.state;
                this.setState({ isLoadingCheckins: false, calendarMonth: checkinsMonth || month });
                // Not over another screen: a dead connection takes a while to fail.
                if (!this.isUnmounted && checkinsMonth && checkinsMonth.getTime() !== month.getTime()) {
                    showToast.error({
                        text1: this.translate('alertTitles.backendErrorMessage'),
                        text2: this.translate('alertMessages.backendErrorMessage'),
                    });
                }
            });
    };

    /** Loads what the screen shows. The pull-to-refresh indicator belongs to `handlePullToRefresh`. */
    handleRefresh = (): Promise<any> => {
        const { getStreakByHabit, getUserHabits, route } = this.props;
        const { habitGoalId } = route.params;

        this.loadMissingHabit();

        return Promise.all([
            this.loadCheckins(this.state.calendarMonth),
            getStreakByHabit(habitGoalId)
                // Nothing comes back only when offline: a habit without a streak still has a row.
                .then((streak: any) => streak && this.setState({ streak }))
                .catch(() => undefined),
            // The tracking rows, for archive and the notification switches. Fetched
            // here rather than only on the dashboard because this screen is a push
            // deep-link target: arriving from a notification, nothing else has run.
            // A failure only costs those two controls, so it must not take the
            // calendar down with it.
            getUserHabits(undefined, getDeviceTimeZone() || undefined).catch(() => undefined),
        ]);
    };

    /**
     * The pacts behind the "Pact with …" link. Already in the store when the user came from the
     * dashboard, but this screen is also a push deep-link target, where nothing has loaded. Kept
     * out of `handleRefresh`, which also runs after every check-in, and a failure only costs the
     * link.
     */
    loadPacts = () => {
        this.props.getUserPacts().catch(() => undefined);
    };

    handlePullToRefresh = () => {
        this.setState({ isRefreshing: true });
        this.handleRefresh().finally(() => this.setState({ isRefreshing: false }));
        this.loadPacts();
    };

    /** After a failed first load, everything the mount asked for probably failed with it. */
    handleRetry = () => {
        this.handlePullToRefresh();
        this.loadRunningChallenge();
    };

    /** The same, from the calendar: the loader is on the calendar, so no pull indicator (#3947). */
    handleCalendarRetry = () => {
        this.handleRefresh();
        this.loadPacts();
        this.loadRunningChallenge();
    };

    getHabitPact = (): IPact | undefined => {
        const { habits, route } = this.props;
        return getHabitPact(route.params.habitGoalId, habits.activePacts, habits.pacts);
    };

    handleViewPact = (pact: IPact) => {
        this.props.navigation.navigate('PactDetail', { pactId: pact.id });
    };

    /**
     * The way from a habit to the pact it is kept under. PactDetail links back here ("View habit
     * & check in"), but the dashboard's habit card opens this screen, so without this the pact —
     * its members, pledge and renewal — was reachable only from the dashboard's pact tabs.
     *
     * Named by the partners, matching the habit card. A pending pact names its invitees too, the
     * way the dashboard's "waiting for …" line does; a pact with no one to name (every partner left)
     * falls back to a plain label.
     */
    renderPactLink = () => {
        const pact = this.getHabitPact();
        if (!pact) {
            return null;
        }

        const partnerNames = getPartnerNames(
            [pact],
            this.props.user?.details?.id,
            pact.status === 'pending' ? undefined : 'active',
        );
        const label = partnerNames.length
            ? this.translate('pages.habits.pactWithPartners', { partners: partnerNames.join(', ') })
            : this.translate('pages.habits.viewPact');

        return (
            <Pressable
                accessibilityRole="link"
                accessibilityLabel={label}
                onPress={() => this.handleViewPact(pact)}
                style={({ pressed }) => [
                    this.themeHabits.styles.pactLinkRow,
                    pressed && this.themeHabits.styles.pactPressedSurface,
                ]}
            >
                <Text style={this.themeHabits.styles.pactLinkText}>
                    {label}
                </Text>
                <MaterialIcon
                    name="chevron-right"
                    size={24}
                    color={this.themeHabits.colors.primary3}
                />
            </Pressable>
        );
    };

    /**
     * "Challenge friends": start a join-by-link challenge on this habit and share the link.
     *
     * Only on a habit the user is actively tracking — the server refuses anything else, because a
     * challenge is "come do what I'm doing" and the creator should be on the board from day one.
     *
     * Once the user is on a running challenge for this habit (started it, or joined a friend's),
     * the row opens that one instead: a second board would split the same friends across two
     * scoreboards counting the same check-ins.
     */
    renderChallengeLink = (habitGoal?: IHabitGoal, userHabit?: IUserHabit) => {
        if (!habitGoal || userHabit?.status !== 'active') {
            return null;
        }

        const { runningChallenge } = this.state;
        const label = runningChallenge
            ? this.translate('pages.challenges.viewChallenge')
            : this.translate('pages.challenges.challengeFriends');

        return (
            <Pressable
                accessibilityRole="link"
                accessibilityLabel={label}
                onPress={() => (runningChallenge
                    ? this.props.navigation.navigate('ChallengeDetail', { joinToken: runningChallenge.joinToken })
                    : this.props.navigation.navigate('CreateChallenge', {
                        habitGoalId: habitGoal.id,
                        habitName: habitGoal.name,
                    }))}
                style={({ pressed }) => [
                    this.themeHabits.styles.pactLinkRow,
                    pressed && this.themeHabits.styles.pactPressedSurface,
                ]}
            >
                <Text style={this.themeHabits.styles.pactLinkText}>
                    {label}
                </Text>
                <MaterialIcon
                    name="chevron-right"
                    size={24}
                    color={this.themeHabits.colors.primary3}
                />
            </Pressable>
        );
    };

    /**
     * The cadence in words, for the stats row. Reads through `cadenceFromGoal` so the label and
     * the schedule the server actually keeps cannot drift — see `routes/Pacts/cadenceOptions`.
     */
    describeCadence = (habitGoal: IHabitGoal): string => {
        const cadence = cadenceFromGoal(habitGoal);

        if (cadence.kind === 'weekdays') {
            return cadence.days
                .map((d) => this.translate(`pages.habits.daysOfWeekShort.${CADENCE_DAY_KEYS[d]}`))
                .join(', ');
        }
        if (cadence.kind === 'weeklyCount') {
            return this.translate('pages.habits.frequency.weekly', { count: cadence.count });
        }
        return this.translate('pages.habits.frequency.daily');
    };

    handleEditCadencePress = () => {
        const habitGoal = this.getHabitGoal();
        if (!canEditCadence(habitGoal, this.props.user?.details?.id)) {
            return;
        }
        this.setState({ draftCadence: cadenceFromGoal(habitGoal) });
    };

    handleCancelCadence = () => {
        this.setState({ draftCadence: null });
    };

    handleDraftCadenceChange = (draftCadence: CadenceChoice) => {
        this.setState({ draftCadence });
    };

    /**
     * Save the new cadence.
     *
     * Forward-only, which the confirm copy states before the user commits: the server stamps
     * `cadenceEffectiveFrom` and never re-judges a day lived under the old schedule, so the
     * running streak survives. Dialling a habit back after an injury should not cost the streak
     * that motivated it.
     *
     * An unchanged cadence short-circuits rather than sending a no-op PUT — the request would
     * still stamp a new effective-from date, which quietly moves the boundary the server
     * refuses to evaluate before.
     */
    handleSaveCadence = () => {
        const { updateGoal, getUserHabits } = this.props;
        const habitGoal = this.getHabitGoal();
        const { draftCadence } = this.state;

        if (!habitGoal || !draftCadence || !isCadenceComplete(draftCadence)) {
            return;
        }

        if (isSameCadence(draftCadence, cadenceFromGoal(habitGoal))) {
            this.setState({ draftCadence: null });
            return;
        }

        this.setState({ isSavingCadence: true });

        updateGoal(habitGoal.id, cadenceToGoalFields(draftCadence))
            .then(() => {
                // Closed only on success. A failed save leaves the editor open on the user's
                // draft, so they can retry instead of rebuilding the schedule from scratch.
                this.setState({ draftCadence: null });
                showToast.success({
                    text1: this.translate('pages.habits.cadence.editSaved'),
                });
                // `updateGoal` replaces the row in `habits.habitGoals`, which is what this
                // screen reads — so the label here is already right. The dashboard's cards
                // read `habits.userHabits`, where the same three cadence columns arrive
                // *joined onto* the tracking row, and nothing in that action touches them.
                // Without this the user would go back and see the schedule they just changed.
                return getUserHabits(undefined, getDeviceTimeZone() || undefined).catch(() => undefined);
            })
            .catch(() => {
                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                    text2: this.translate('pages.habits.cadence.editFailed'),
                });
            })
            .finally(() => {
                this.setState({ isSavingCadence: false });
            });
    };

    handleArchivePress = () => {
        this.setState({ isConfirmingArchive: true });
    };

    handleCancelArchive = () => {
        this.setState({ isConfirmingArchive: false });
    };

    /**
     * Archive, not delete. The row stays and every check-in, streak and journal
     * entry attached to the habit goal survives — so this is reversible from the
     * archived list, and it frees a slot against the free-tier habit cap.
     *
     * Navigates back on success: the screen the user is standing on is about a
     * habit that is no longer in their active list, and leaving them there with a
     * stale calendar invites them to check into something they just archived.
     */
    handleConfirmArchive = () => {
        const { archiveUserHabit, navigation } = this.props;
        const userHabit = this.getUserHabit();

        if (!userHabit) {
            this.setState({ isConfirmingArchive: false });
            return;
        }

        this.setState({ isConfirmingArchive: false, isArchiving: true });

        archiveUserHabit(userHabit.id)
            .then(() => {
                showToast.success({
                    text1: this.translate('pages.habits.habitArchived.successTitle'),
                    text2: this.translate('pages.habits.habitArchived.successMessage'),
                });
                // Unmounted here means a push moved this route to another habit; leave that open.
                if (!this.isUnmounted) {
                    navigation.goBack();
                }
            })
            .catch(() => {
                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                    text2: this.translate('pages.habits.habitArchived.errorMessage'),
                });
            })
            .finally(() => {
                this.setState({ isArchiving: false });
            });
    };

    handlePausePress = () => {
        this.setState({ isConfirmingPause: true });
    };

    handleCancelPause = () => {
        this.setState({ isConfirmingPause: false });
    };

    /**
     * Pause, after the explainer. The success toast names the day of the first "ready to come
     * back?" reminder, so the promise the explainer made has a date on it. A 409 (already paused,
     * or inside the re-pause cooldown) carries its own message, which is shown as-is; the refresh
     * then brings the screen in line with whatever state the server holds.
     */
    handleConfirmPause = () => {
        const { pauseUserHabit } = this.props;
        const userHabit = this.getUserHabit();

        if (!userHabit) {
            this.setState({ isConfirmingPause: false });
            return;
        }

        this.setState({ isConfirmingPause: false, isPauseUpdating: true });

        pauseUserHabit(userHabit.id, { timeZone: getDeviceTimeZone() || undefined })
            .then((response: any) => {
                logAppEvent('habit_paused', {
                    userId: this.props.user?.details?.id,
                    streak: userHabit.currentStreak || 0,
                });
                const firstReminder = getFirstPauseReminderDate(response?.reminders);
                showToast.success({
                    text1: this.translate('pages.habits.pause.successTitle'),
                    text2: firstReminder
                        ? this.translate('pages.habits.pause.successMessage', {
                            date: formatCalendarDate(firstReminder, this.translate),
                        })
                        : undefined,
                    duration: DURATION.LONG,
                });
            })
            .catch((err: any) => {
                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                    text2: getApiErrorMessage(err) || this.translate('pages.habits.pause.errorMessage'),
                });
                this.props.getUserHabits(undefined, getDeviceTimeZone() || undefined);
            })
            .finally(() => {
                this.setState({ isPauseUpdating: false });
            });
    };

    /**
     * Resume. A pause resumed on the day it began was an undo on the server and is described as
     * one — "welcome back" would be odd thirty seconds after pausing.
     */
    handleResumePress = () => {
        const { resumeUserHabit } = this.props;
        const userHabit = this.getUserHabit();

        if (!userHabit) {
            return;
        }

        this.setState({ isPauseUpdating: true });

        resumeUserHabit(userHabit.id, { timeZone: getDeviceTimeZone() || undefined })
            .then((response: any) => {
                logAppEvent('habit_resumed', {
                    userId: this.props.user?.details?.id,
                    source: 'habitDetail',
                    resumeResult: response?.resumeResult || 'none',
                });
                const isUndo = response?.resumeResult === 'undone';
                showToast.success({
                    text1: isUndo
                        ? this.translate('pages.habits.pause.resumeUndoneMessage')
                        : this.translate('pages.habits.pause.resumeSuccessTitle'),
                    text2: isUndo
                        ? undefined
                        : this.translate('pages.habits.pause.resumeSuccessMessage', {
                            habitName: this.getHabitGoal()?.name || '',
                        }),
                });
            })
            .catch((err: any) => {
                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                    text2: getApiErrorMessage(err) || this.translate('pages.habits.pause.resumeErrorMessage'),
                });
            })
            .finally(() => {
                this.setState({ isPauseUpdating: false });
            });
    };

    /**
     * The paused banner, inside the habit card above the check-in button: what is paused, what it
     * is holding, when we will next get in touch, and that a check-in ends it. Resume sits on the
     * banner itself, because a user looking at a paused habit is most likely here to un-pause it.
     */
    renderPauseBanner = (userHabit?: IUserHabit) => {
        const availability = getPauseAvailability(userHabit);
        if (availability?.kind !== 'paused') {
            return null;
        }

        const { pause } = availability;
        const { isPauseUpdating } = this.state;
        const pausedSince = formatCalendarDate(localDayToDate(pause.pausedOn), this.translate);
        const nextReminder = getNextPauseReminderDate(pause);

        return (
            <View style={this.themeHabits.styles.habitPauseBanner} accessibilityRole="summary">
                <View style={this.themeHabits.styles.habitPauseBannerHeader}>
                    <View style={this.themeHabits.styles.habitPauseBannerTitleRow}>
                        <MaterialIcon
                            name="pause-circle-outline"
                            size={20}
                            style={this.themeHabits.styles.habitPauseBannerIcon}
                        />
                        <Text style={this.themeHabits.styles.habitPauseBannerTitle}>
                            {this.translate('pages.habits.pause.bannerTitle')}
                        </Text>
                    </View>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={this.translate('pages.habits.pause.resumeButton')}
                        disabled={isPauseUpdating}
                        onPress={this.handleResumePress}
                        style={({ pressed }) => [
                            this.themeHabits.styles.habitPauseResumeButton,
                            (pressed || isPauseUpdating) && this.themeHabits.styles.pressedOpacity,
                        ]}
                    >
                        <Text style={this.themeHabits.styles.habitPauseResumeButtonText}>
                            {this.translate('pages.habits.pause.resumeButton')}
                        </Text>
                    </Pressable>
                </View>
                <Text style={this.themeHabits.styles.habitPauseBannerBody}>
                    {pause.streakAtPause > 0
                        ? this.translate('pages.habits.pause.bannerBody', {
                            date: pausedSince,
                            count: pause.streakAtPause,
                        })
                        : this.translate('pages.habits.pause.bannerBodyNoStreak', { date: pausedSince })}
                </Text>
                <Text style={this.themeHabits.styles.habitPauseBannerNote}>
                    {nextReminder
                        ? this.translate('pages.habits.pause.bannerNextReminder', {
                            date: formatCalendarDate(nextReminder, this.translate),
                        })
                        : this.translate('pages.habits.pause.bannerNoMoreReminders')}
                </Text>
            </View>
        );
    };

    /**
     * The pause prompt beside the check-in, shown only when the user arrived from a streak nudge
     * that offered "Pause" and today is still open. It puts the two answers the notification named
     * — check in, or pause — side by side, and the button opens the same dialog as everywhere else.
     */
    renderPauseOffer = (userHabit: IUserHabit | undefined, isCompletedToday: boolean) => {
        const streakCount = Number(userHabit?.currentStreak) || 0;
        if (!getPauseOffer(this.props.route.params) || isCompletedToday || streakCount <= 0
            || getPauseAvailability(userHabit)?.kind !== 'available') {
            return null;
        }

        return (
            <View style={this.themeHabits.styles.habitPauseBanner}>
                <Text style={this.themeHabits.styles.habitPauseBannerBody}>
                    {this.translate('pages.habits.pause.offerCallout', { count: streakCount })}
                </Text>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={this.translate('pages.habits.pause.button')}
                    disabled={this.state.isPauseUpdating}
                    onPress={this.handlePausePress}
                    style={({ pressed }) => [
                        this.themeHabits.styles.habitPauseAction,
                        this.themeHabits.styles.habitPauseActionInline,
                        (pressed || this.state.isPauseUpdating) && this.themeHabits.styles.pressedOpacity,
                    ]}
                >
                    <MaterialIcon
                        name="pause-circle-outline"
                        size={20}
                        style={this.themeHabits.styles.habitPauseActionIcon}
                    />
                    <Text style={this.themeHabits.styles.habitPauseActionText}>
                        {this.translate('pages.habits.pause.button')}
                    </Text>
                </Pressable>
            </View>
        );
    };

    /**
     * "Taking a break?" — offered above archive because it is the gentler answer to the same
     * moment: someone who is stepping away, not someone who is done. During the re-pause cooldown
     * it says when pausing comes back instead of offering a button the server would refuse.
     */
    renderPauseSection = (userHabit?: IUserHabit) => {
        const availability = getPauseAvailability(userHabit);
        if (!availability || availability.kind === 'paused') {
            return null;
        }

        const { isPauseUpdating } = this.state;

        if (availability.kind === 'cooldown') {
            return (
                <View style={this.themeHabits.styles.habitPauseSection}>
                    <Text style={this.themeHabits.styles.habitArchiveHint}>
                        {this.translate('pages.habits.pause.cooldownHint', {
                            date: formatCalendarDate(availability.availableOn, this.translate),
                        })}
                    </Text>
                </View>
            );
        }

        return (
            <View style={this.themeHabits.styles.habitPauseSection}>
                <Text style={this.themeHabits.styles.habitPauseSectionTitle}>
                    {this.translate('pages.habits.pause.sectionTitle')}
                </Text>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={this.translate('pages.habits.pause.button')}
                    disabled={isPauseUpdating}
                    onPress={this.handlePausePress}
                    style={({ pressed }) => [
                        this.themeHabits.styles.habitPauseAction,
                        (pressed || isPauseUpdating) && this.themeHabits.styles.pressedOpacity,
                    ]}
                >
                    <MaterialIcon
                        name="pause-circle-outline"
                        size={20}
                        style={this.themeHabits.styles.habitPauseActionIcon}
                    />
                    <Text style={this.themeHabits.styles.habitPauseActionText}>
                        {this.translate('pages.habits.pause.button')}
                    </Text>
                </Pressable>
                <Text style={this.themeHabits.styles.habitArchiveHint}>
                    {this.translate('pages.habits.pause.hint')}
                </Text>
            </View>
        );
    };

    /**
     * What pausing does, said before the user commits. Every line is a promise the server keeps:
     * the streak and freezes are held, the overall streak is not touched, the reminders stop and
     * three check-ins come at 7, 14 and 30 days, and a check-in ends it. The pact line appears only
     * when a partner is involved, because that is the one thing a pause does *not* protect.
     */
    renderPauseExplainer = (userHabit?: IUserHabit) => {
        const habitGoal = this.getHabitGoal();
        const streakCount = Number(userHabit?.currentStreak) || 0;
        const hasActivePact = (Number(userHabit?.activePactCount) || 0) > 0;
        const rows: { icon: string; text: string }[] = [
            {
                icon: 'local-fire-department',
                text: streakCount > 0
                    ? this.translate('pages.habits.pause.explainerStreak', { count: streakCount })
                    : this.translate('pages.habits.pause.explainerStreakNone'),
            },
            { icon: 'calendar-today', text: this.translate('pages.habits.pause.explainerOverall') },
            { icon: 'notifications-paused', text: this.translate('pages.habits.pause.explainerReminders') },
            { icon: 'play-circle-outline', text: this.translate('pages.habits.pause.explainerResume') },
        ];
        if (hasActivePact) {
            rows.push({ icon: 'people-outline', text: this.translate('pages.habits.pause.explainerPact') });
        }
        rows.push({
            icon: 'schedule',
            text: this.translate('pages.habits.pause.explainerCooldown', { days: PAUSE_COOLDOWN_DAYS }),
        });

        return (
            <BaseModal
                isVisible={this.state.isConfirmingPause}
                onDismiss={this.handleCancelPause}
                headerText={this.translate('pages.habits.pause.explainerTitle', {
                    habitName: habitGoal?.name || '',
                })}
                actions={(
                    <>
                        <ModalButton
                            title={this.translate('pages.habits.pause.cancelButton')}
                            iconName="close"
                            iconRight={false}
                            onPress={this.handleCancelPause}
                            themeButtons={this.themeButtons}
                        />
                        <ModalButton
                            title={this.translate('pages.habits.pause.confirmButton')}
                            iconName="pause"
                            iconRight={false}
                            onPress={this.handleConfirmPause}
                            themeButtons={this.themeButtons}
                        />
                    </>
                )}
            >
                <Text style={this.themeHabits.styles.habitPauseExplainerIntro}>
                    {/* Arrived from a streak nudge with no freezes left: say first why pausing is
                        on the table today, then what it does. */}
                    {getPauseOffer(this.props.route.params) && streakCount > 0
                        ? this.translate('pages.habits.pause.explainerIntroAtRisk', { count: streakCount })
                        : this.translate('pages.habits.pause.explainerIntro')}
                </Text>
                {rows.map((row) => (
                    <View key={row.icon} style={this.themeHabits.styles.habitPauseExplainerRow}>
                        <MaterialIcon
                            name={row.icon}
                            size={18}
                            style={this.themeHabits.styles.habitPauseExplainerIcon}
                        />
                        <Text style={this.themeHabits.styles.habitPauseExplainerText}>{row.text}</Text>
                    </View>
                ))}
            </BaseModal>
        );
    };

    /**
     * One category at a time, and only that category in the body — the endpoint
     * writes a partial, so sending the whole set would let this screen reset a
     * category a newer build knows about and this one does not.
     *
     * Rethrows so `HabitNotificationSettings` can revert its optimistic flip; a
     * swallowed rejection leaves the switch showing a value the server never took.
     */
    handleNotificationPreferenceChange = (
        category: UserHabitNotificationCategory,
        nextValue: boolean,
    ): Promise<any> => {
        const { updateHabitNotificationPreferences } = this.props;
        const userHabit = this.getUserHabit();

        if (!userHabit) {
            return Promise.reject(new Error('No tracking row for this habit'));
        }

        return updateHabitNotificationPreferences(userHabit.id, { [category]: nextValue })
            .catch((err: any) => {
                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                    text2: this.translate('pages.habits.notificationPrefs.saveFailed'),
                });
                throw err;
            });
    };

    handleMonthChange = (month: Date) => {
        this.setState({ calendarMonth: month }, () => {
            this.loadCheckins(month);
        });
    };

    /**
     * Commits the check-in on the first tap — see the note on the dashboard's
     * `handleCheckin`. The proof sheet is offered afterwards, from the success
     * toast, rather than standing between the user and their streak.
     */
    handleCheckin = () => {
        this.submitCheckin();
    };

    /**
     * Opens the note/photo screen for the check-in that was just logged. This used to toggle a
     * bottom sheet in this screen's state; it is a route now, so back navigation works like the
     * rest of the app and the note field gets the whole screen. The screen owns the submit.
     */
    handleAddCheckinDetail = () => {
        Toast.hide();
        const habitGoal = this.getHabitGoal();

        this.props.navigation.navigate('CheckinDetail', {
            habitGoalId: this.props.route.params.habitGoalId,
            habitName: habitGoal?.name || '',
            source: 'habitDetail',
            goalType: habitGoal?.goalType,
            currencyCode: habitGoal?.currencyCode,
            amountUnit: habitGoal?.amountUnit,
        });
    };

    /**
     * The one-tap check-in. Notes and photos go through the CheckinDetail screen, which does
     * its own POST, so this is always the bare "I did it".
     *
     * `scheduledDate` uses the same `toLocalDateKey` the month grid is rendered from, and that
     * agreement is the point. While the write went through `toISOString()` (the UTC day) and
     * the grid through local components, an evening check-in was written under one date and
     * drawn on the next day's cell. `timeZone` still travels so the service can resolve the
     * day itself for a client that sends no date.
     */
    submitCheckin = () => {
        const { createCheckin, route } = this.props;
        const { habitGoalId } = route.params;

        this.setState({ isCheckinLoading: true });

        const today = toLocalDateKey(new Date());

        createCheckin({
            habitGoalId,
            scheduledDate: today,
            localDate: today,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            status: 'completed',
        })
            .then((checkin: any) => {
                logAppEvent('habit_checkin_complete', {
                    userId: this.props.user?.details?.id,
                    source: 'habitDetail',
                    hasProof: false,
                });
                onHabitCheckinCompleted({ dayKey: today });
                rememberStreakBroken(checkin, this.props.user?.details?.id, this.getHabitGoal()?.name);

                // A freeze was spent covering a day this user missed. Say so here rather than
                // leaving them to infer it from a streak number that did not drop — this is the
                // moment the safety net either becomes a known rule or stays invisible.
                //
                // The toast holds the celebration queue for as long as it is up, so a streak
                // celebration cannot pre-empt the offer to add a note. See
                // utilities/celebrationQueue.
                celebrationQueue.block();
                const freezeConsumed = getFreezeConsumed(checkin);
                // The check-in ended a pause. Said first, because it is the thing that changed
                // that the user did not explicitly ask for.
                if (checkin?.endedPause) {
                    showToast.success({
                        text1: this.translate('pages.habits.pause.endedByCheckin', {
                            habitName: this.getHabitGoal()?.name || '',
                        }),
                        text2: this.translate('pages.habits.checkinToast.addDetailAction'),
                        duration: DURATION.LONG,
                        onPress: this.handleAddCheckinDetail,
                        onHide: () => celebrationQueue.unblock(),
                    });
                    enqueueStreakCelebration(checkin?.dailyStreak);
                    return;
                }
                showToast.success({
                    text1: freezeConsumed
                        ? this.translate('pages.habits.checkinToast.freezeUsedTitle', {
                            count: getStreakSavedByFreeze(checkin),
                        })
                        : this.translate('pages.habits.checkinToast.title', {
                            habitName: this.getHabitGoal()?.name || '',
                        }),
                    text2: freezeConsumed
                        ? this.translate('pages.habits.checkinToast.freezeUsedBody')
                        : this.translate('pages.habits.checkinToast.addDetailAction'),
                    duration: DURATION.LONG,
                    onPress: this.handleAddCheckinDetail,
                    onHide: () => celebrationQueue.unblock(),
                });

                enqueueStreakCelebration(checkin?.dailyStreak);
            })
            .catch((err) => {
                // A 402 is the free-tier cap refusing to start tracking this goal —
                // route to the offer rather than reporting a failure.
                const paywallParams = getHabitCapPaywallParams(err, 'habit-detail');
                if (paywallParams) {
                    this.props.navigation.navigate('UpgradePaywall', paywallParams);
                    return;
                }

                // The same refusal, and the same way forward, as on the dashboard (#3010).
                if (readSoloGraceEnded(err)) {
                    const habitGoal = this.getHabitGoal();
                    showToast.info({
                        text1: this.translate('pages.habits.soloGraceEnded.title', { habitName: habitGoal?.name || '' }),
                        text2: this.translate('pages.habits.soloGraceEnded.body'),
                    });
                    this.props.navigation.navigate('CreatePactInvite', {
                        habitGoalId,
                        habitName: habitGoal?.name || '',
                        habitEmoji: habitGoal?.emoji,
                    });
                    return;
                }

                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                    // A 5xx body is an internal grep token, not copy. See
                    // utilities/apiErrorMessage.
                    text2: getApiErrorMessage(err) || this.translate('pages.habits.checkinError'),
                });
            })
            .finally(() => {
                this.setState({ isCheckinLoading: false });
                this.handleRefresh();
            });
    };

    /**
     * Opens the day-detail sheet.
     *
     * Every day opens, including days with no check-in — the sheet's empty
     * state distinguishes "nothing recorded" from "hasn't happened yet", and a
     * tap that does nothing on half the grid reads as a broken control.
     *
     * The check-in row is handed over from the month the calendar already
     * loaded rather than refetched; only proof paths need a round trip, and
     * only when the row says there are any.
     */
    handleDayPress = (date: Date, checkin?: IHabitCheckin) => {
        this.setState({
            selectedDay: date,
            selectedDayCheckin: checkin,
            dayProofs: [],
            hasDayProofError: false,
            isLoadingDayProofs: !!checkin?.hasProof,
        }, () => {
            if (checkin?.hasProof) {
                this.loadDayProofs(checkin.id);
            }
        });
    };

    /**
     * Fetch a check-in's proof rows, then resolve their paths to displayable
     * URLs.
     *
     * Two steps, not one: the users-service endpoint returns paths, and proofs
     * live in the *private* bucket, so a URL has to come from the maps-service
     * media endpoint (`fetchMedia`, which fills `content.media`). Building a
     * URL from the path client-side works only for public content.
     *
     * A failure in either step lands on the same error state — from the user's
     * side "the photo didn't load" is one outcome with one retry.
     */
    loadDayProofs = (checkinId: string) => {
        const { getCheckinProofs, fetchMedia } = this.props;

        this.setState({ isLoadingDayProofs: true, hasDayProofError: false });

        return getCheckinProofs(checkinId)
            .then((proofs: IHabitCheckinProof[]) => {
                // The sheet may have been closed, or another day opened, while
                // this was in flight. Writing the response in either case would
                // show one day's photos under another day's date.
                if (this.state.selectedDayCheckin?.id !== checkinId) {
                    return undefined;
                }

                const resolved = proofs || [];
                this.setState({ dayProofs: resolved });

                const mediaRequests = getProofMediaRequests(resolved);
                if (!mediaRequests.length) {
                    return undefined;
                }

                return fetchMedia(undefined, mediaRequests);
            })
            .catch(() => {
                if (this.state.selectedDayCheckin?.id === checkinId) {
                    this.setState({ hasDayProofError: true });
                }
            })
            .finally(() => {
                if (this.state.selectedDayCheckin?.id === checkinId) {
                    this.setState({ isLoadingDayProofs: false });
                }
            });
    };

    handleRetryDayProofs = () => {
        const { selectedDayCheckin } = this.state;

        if (selectedDayCheckin?.id) {
            this.loadDayProofs(selectedDayCheckin.id);
        }
    };

    handleDayDetailClose = () => {
        this.setState({
            selectedDay: null,
            selectedDayCheckin: undefined,
            dayProofs: [],
            isLoadingDayProofs: false,
            hasDayProofError: false,
        });
    };

    // Open the public post a shared check-in became. ViewThought renders the sparse thought
    // handed in immediately and merges its own (brand-scoped) fetch on top, so a bare id is
    // enough; `previousView` sends the back button here rather than to the author's profile.
    handleViewSharedPost = () => {
        const { navigation } = this.props;
        const { selectedDayCheckin } = this.state;
        const sharedThoughtId = selectedDayCheckin?.sharedThoughtId;

        if (!sharedThoughtId) {
            return;
        }

        this.handleDayDetailClose();
        navigation.navigate('ViewThought', {
            isMyContent: true,
            previousView: 'HabitDetail',
            thought: { id: sharedThoughtId },
        });
    };

    // The sheet sits above every screen, so it has to close before the profile opens. It stays
    // open when the name can't be found.
    handleNoteMentionPress = (userName: string) => {
        const { selectedDay } = this.state;

        handleMentionPress(userName, (userId) => {
            // Closed, or on another day, before the answer came
            if (!selectedDay || this.state.selectedDay !== selectedDay) {
                return;
            }

            this.handleDayDetailClose();
            this.props.navigation.navigate('ViewUser', { userInView: { id: userId } });
        }, this.translate);
    };

    getTodayCheckin = (): IHabitCheckin | undefined => {
        const { habits, route } = this.props;
        const { habitGoalId } = route.params;
        return habits.todayCheckins.find((c: IHabitCheckin) => c.habitGoalId === habitGoalId);
    };

    /** What to show while there is no habit to show: still loading, failed to load, or not found. */
    renderMissingHabit = () => {
        const { habitLoad } = this.state;

        if (habitLoad === 'loading') {
            return <HabitsListLoader theme={this.themeHabits} />;
        }

        if (habitLoad === 'failed') {
            return (
                <HabitsLoadFailed
                    message={this.translate('pages.habits.loadHabitFailed')}
                    onRetry={this.handleRetry}
                    retryLabel={this.translate('pages.habits.loadRetry')}
                    theme={this.themeHabits}
                />
            );
        }

        return (
            <View style={this.themeHabits.styles.emptyStateContainer}>
                <Text style={this.themeHabits.styles.emptyStateTitle}>
                    {this.translate('pages.habits.habitNotFound')}
                </Text>
            </View>
        );
    };

    render() {
        const { content, user } = this.props;
        const {
            isRefreshing,
            isCheckinLoading,
            calendarMonth,
            checkins,
            checkinsMonth,
            isLoadingCheckins,
            streak,
            selectedDay,
            selectedDayCheckin,
            dayProofs,
            isLoadingDayProofs,
            hasDayProofError,
            isConfirmingArchive,
            isArchiving,
            draftCadence,
            draftAmountTracking,
            isSavingAmountTracking,
            isSavingCadence,
        } = this.state;

        const resolvedDayProofs = resolveProofUris(dayProofs, content?.media || {});

        const habitGoal = this.getHabitGoal();
        const userHabit = this.getUserHabit();
        const todayCheckin = this.getTodayCheckin();
        const isCompletedToday = todayCheckin?.status === 'completed';

        if (!habitGoal) {
            return (
                <>
                    <BaseStatusBar therrThemeName={user.settings?.mobileThemeName} />
                    <SafeAreaView edges={[]} style={this.theme.styles.safeAreaView}>
                        {this.renderMissingHabit()}
                    </SafeAreaView>
                    {/* A habit reached by a stale deep link or notification may not resolve;
                        the menu is the way back to a main page rather than a dead end. */}
                    <MainButtonMenu
                        navigation={this.props.navigation}
                        onActionButtonPress={this.handlePullToRefresh}
                        translate={this.translate}
                        user={user}
                        themeMenu={this.themeMenu}
                    />
                </>
            );
        }

        return (
            <>
                <BaseStatusBar therrThemeName={user.settings?.mobileThemeName} />
                {/* `edges={[]}`: Layout pads the header and the MainButtonMenu below pads
                    the bottom, so this view applies no inset of its own. The ScrollView
                    reserves `buttonMenuHeight` of bottom padding so its last row clears the
                    fixed menu. */}
                <SafeAreaView
                    edges={[]}
                    style={[this.theme.styles.safeAreaView, this.themeHabits.styles.dashboardContainer]}
                >
                    <ScrollView
                        contentContainerStyle={{ paddingBottom: buttonMenuHeight + 16 }}
                        refreshControl={
                            <RefreshControl
                                refreshing={isRefreshing}
                                onRefresh={this.handlePullToRefresh}
                            />
                        }
                    >
                        <View style={this.themeHabits.styles.habitCardContainer}>
                            <View style={this.themeHabits.styles.habitCardHeader}>
                                <Text style={this.themeHabits.styles.habitCardEmoji}>
                                    {habitGoal.emoji || '\uD83C\uDFAF'}
                                </Text>
                                <View style={this.themeHabits.styles.habitCardTitleContainer}>
                                    <Text style={this.themeHabits.styles.habitCardTitle}>
                                        {habitGoal.name}
                                    </Text>
                                    {habitGoal.description && (
                                        <Text style={this.themeHabits.styles.habitCardSubtitle}>
                                            {habitGoal.description}
                                        </Text>
                                    )}
                                </View>
                            </View>

                            {this.renderPauseBanner(userHabit)}

                            <View
                                testID="habitDetailCheckinWrap"
                                style={isCheckinHighlighted(this.props.route?.params) && !isCompletedToday ? {
                                    borderWidth: 2,
                                    borderColor: this.themeHabits.colors.primary3,
                                    borderRadius: 14,
                                    padding: 4,
                                } : undefined}
                            >
                                <CheckinButton
                                    isCompleted={isCompletedToday}
                                    isLoading={isCheckinLoading}
                                    onPress={this.handleCheckin}
                                    onAddDetail={this.handleAddCheckinDetail}
                                    addDetailTitle={this.translate('pages.habits.checkinProof.addDetailButton')}
                                    title={this.translate('pages.habits.checkin')}
                                    completedTitle={this.translate('pages.habits.checkedInToday')}
                                    themeHabits={this.themeHabits}
                                />
                            </View>

                            {this.renderPauseOffer(userHabit, isCompletedToday)}

                            {this.renderPactLink()}

                            {this.renderChallengeLink(habitGoal, userHabit)}
                        </View>

                        {this.renderSavingsCard(userHabit)}

                        {this.renderAmountCard(userHabit)}

                        {streak && streak.currentStreak > 0 && (
                            <StreakWidget
                                streak={streak}
                                title={this.translate('pages.habits.currentStreak')}
                                cadenceKind={cadenceFromGoal(habitGoal).kind}
                                themeHabits={this.themeHabits}
                                translate={this.translate}
                            />
                        )}

                        <HabitCalendar
                            checkins={checkins}
                            hasFailed={!isLoadingCheckins && !checkinsMonth}
                            isLoading={isLoadingCheckins && checkinsMonth?.getTime() !== calendarMonth.getTime()}
                            month={calendarMonth}
                            onMonthChange={this.handleMonthChange}
                            onDayPress={this.handleDayPress}
                            onRetry={this.handleCalendarRetry}
                            themeHabits={this.themeHabits}
                            translate={this.translate}
                        />

                        {streak && (
                            <View style={this.themeHabits.styles.streakWidgetContainer}>
                                <Text style={this.themeHabits.styles.dashboardSectionTitle}>
                                    {this.translate('pages.habits.stats')}
                                </Text>
                                <View style={this.themeHabits.styles.pactComparisonContainer}>
                                    <View style={this.themeHabits.styles.pactComparisonItem}>
                                        <Text style={this.themeHabits.styles.pactComparisonValue}>
                                            {streak.longestStreak}
                                        </Text>
                                        <Text style={this.themeHabits.styles.pactComparisonLabel}>
                                            {this.translate('pages.habits.longestStreak')}
                                        </Text>
                                    </View>
                                    <View style={this.themeHabits.styles.pactComparisonItem}>
                                        {/*
                                          * Coerced and clamped, not subtracted raw. A habit with
                                          * no streak row yet — every habit, between being created
                                          * and being checked into once — used to make this tile
                                          * read "NaN", because the endpoint's placeholder carried
                                          * no grace fields and `undefined - undefined` is NaN.
                                          *
                                          * The server-side fix (getStreakByHabit now returns the
                                          * allowance a new streak starts with) is the real one;
                                          * this stays because the screen cannot control which
                                          * build of the API it is talking to, and a stat tile is
                                          * the wrong place to find out.
                                          */}
                                        <Text style={this.themeHabits.styles.pactComparisonValue}>
                                            {Math.max(
                                                0,
                                                (Number(streak.gracePeriodDays) || 0)
                                                    - (Number(streak.graceDaysUsed) || 0),
                                            )}
                                        </Text>
                                        <Text style={this.themeHabits.styles.pactComparisonLabel}>
                                            {this.translate('pages.habits.graceDays')}
                                        </Text>
                                    </View>
                                </View>
                                {/*
                                  * The cadence sits in the stats block rather than the header
                                  * because it is now the thing the freeze rule below is stated
                                  * against: "days your cadence does not ask for cost nothing"
                                  * means nothing without saying what it asks for.
                                  */}
                                <View style={this.themeHabits.styles.cadenceRow}>
                                    <Text style={this.themeHabits.styles.cadenceRowLabel}>
                                        {this.translate('pages.habits.cadence.sectionLabel')}
                                    </Text>
                                    <Text style={this.themeHabits.styles.cadenceRowValue}>
                                        {this.describeCadence(habitGoal)}
                                    </Text>
                                    {canEditCadence(habitGoal, this.props.user?.details?.id) && (
                                        <Pressable
                                            accessibilityRole="button"
                                            accessibilityLabel={this.translate('pages.habits.cadence.editTitle')}
                                            onPress={this.handleEditCadencePress}
                                            style={({ pressed }) => [
                                                this.themeHabits.styles.cadenceRowEditButton,
                                                pressed && this.themeHabits.styles.pressedOpacity,
                                            ]}
                                        >
                                            <Text style={this.themeHabits.styles.cadenceRowEditText}>
                                                {this.translate('pages.habits.cadence.editTitle')}
                                            </Text>
                                        </Pressable>
                                    )}
                                </View>

                                {/*
                                  * Amount tracking is opt-in, so the row is how a habit that
                                  * never had it gets it. A savings habit always tracks money
                                  * and has no row.
                                  */}
                                {habitGoal.goalType !== HabitGoalTypes.SAVINGS_GOAL && (
                                    <View style={this.themeHabits.styles.cadenceRow}>
                                        <Text style={this.themeHabits.styles.cadenceRowLabel}>
                                            {this.translate('pages.habits.amounts.rowLabel')}
                                        </Text>
                                        <Text style={this.themeHabits.styles.cadenceRowValue}>
                                            {this.describeAmountTracking(habitGoal)}
                                        </Text>
                                        {canEditCadence(habitGoal, this.props.user?.details?.id) && (
                                            <Pressable
                                                accessibilityRole="button"
                                                accessibilityLabel={this.translate('pages.habits.amounts.editTitle')}
                                                onPress={this.handleEditAmountTrackingPress}
                                                style={({ pressed }) => [
                                                    this.themeHabits.styles.cadenceRowEditButton,
                                                    pressed && this.themeHabits.styles.pressedOpacity,
                                                ]}
                                            >
                                                <Text style={this.themeHabits.styles.cadenceRowEditText}>
                                                    {this.translate('alertActions.edit')}
                                                </Text>
                                            </Pressable>
                                        )}
                                    </View>
                                )}

                                {/*
                                  * The number on its own reads as a score. It is
                                  * a rule, and it only changes behaviour if the
                                  * user knows the terms before the day they need
                                  * it.
                                  */}
                                <Text style={[
                                    this.themeHabits.styles.streakMilestoneText,
                                    { marginTop: 8 },
                                ]}>
                                    {this.translate('pages.habits.streak.freezeRule', streakFreezeRuleParams)}
                                </Text>
                            </View>
                        )}

                        {/*
                          * Both of these address the tracking row rather than the goal, so
                          * they wait for it. `userHabit` is undefined for the first render
                          * of a deep link, and briefly on a cold open.
                          */}
                        <HabitNotificationSettings
                            userHabit={userHabit}
                            onChange={this.handleNotificationPreferenceChange}
                            themeHabits={this.themeHabits}
                            translate={this.translate}
                        />

                        {/*
                          * Archiving was reachable from exactly one place — the
                          * "continue solo or archive?" prompt on a habit whose invite
                          * nobody had answered — so a habit the user simply stopped
                          * doing could not be put away at all. The detail screen is
                          * where someone goes when they are done with a habit, so the
                          * action lives here, under everything else, with the hint that
                          * it keeps the history.
                          */}
                        {this.renderPauseSection(userHabit)}

                        {!!userHabit && userHabit.status === 'active' && (
                            <View style={this.themeHabits.styles.habitDangerZone}>
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={this.translate('pages.habits.archiveHabit')}
                                    disabled={isArchiving}
                                    style={({ pressed }) => [
                                        this.themeHabits.styles.habitArchiveAction,
                                        (pressed || isArchiving) && this.themeHabits.styles.pressedOpacity,
                                    ]}
                                    onPress={this.handleArchivePress}
                                >
                                    <MaterialIcon
                                        name="archive"
                                        size={20}
                                        style={this.themeHabits.styles.habitArchiveActionIcon}
                                    />
                                    <Text style={this.themeHabits.styles.habitArchiveActionText}>
                                        {this.translate('pages.habits.archiveHabit')}
                                    </Text>
                                </Pressable>
                                <Text style={this.themeHabits.styles.habitArchiveHint}>
                                    {this.translate('pages.habits.habitArchived.hint')}
                                </Text>
                            </View>
                        )}
                    </ScrollView>
                </SafeAreaView>
                <MainButtonMenu
                    navigation={this.props.navigation}
                    onActionButtonPress={this.handlePullToRefresh}
                    translate={this.translate}
                    user={user}
                    themeMenu={this.themeMenu}
                />
                <CheckinDayDetailSheet
                    isVisible={!!selectedDay}
                    date={selectedDay}
                    checkin={selectedDayCheckin}
                    proofs={resolvedDayProofs}
                    // Still loading while the paths are back but their URLs are
                    // not: `content.media` fills asynchronously, and treating
                    // that gap as "done" flashes the unavailable state.
                    isLoadingProofs={isLoadingDayProofs
                        || (!!selectedDayCheckin?.hasProof
                            && !!dayProofs.length
                            && !resolvedDayProofs.length)}
                    hasProofError={hasDayProofError}
                    onClose={this.handleDayDetailClose}
                    onRetryProofs={this.handleRetryDayProofs}
                    onViewSharedPost={selectedDayCheckin?.sharedThoughtId
                        ? this.handleViewSharedPost
                        : undefined}
                    onMentionPress={this.handleNoteMentionPress}
                    translate={this.translate}
                    themeConfirmModal={this.themeConfirmModal}
                    themeButtons={this.themeButtons}
                />
                {/*
                  * Forward-only, and the copy says so before the user commits rather than after.
                  * Someone dialling a habit back mid-injury is exactly the person who would
                  * otherwise not touch this at all, for fear of what it does to their streak.
                  */}
                <BaseModal
                    isVisible={!!draftCadence}
                    onDismiss={this.handleCancelCadence}
                    headerText={this.translate('pages.habits.cadence.editTitle')}
                    actions={(
                        <>
                            <ModalButton
                                title={this.translate('pages.habits.cadence.editCancel')}
                                iconName="close"
                                iconRight={false}
                                onPress={this.handleCancelCadence}
                                themeButtons={this.themeButtons}
                                disabled={isSavingCadence}
                            />
                            <ModalButton
                                title={this.translate('pages.habits.cadence.editSave')}
                                iconName="check"
                                iconRight={false}
                                onPress={this.handleSaveCadence}
                                themeButtons={this.themeButtons}
                                loading={isSavingCadence}
                                disabled={isSavingCadence || !draftCadence || !isCadenceComplete(draftCadence)}
                            />
                        </>
                    )}
                >
                    {draftCadence && (
                        <>
                            <CadencePicker
                                value={draftCadence}
                                onChange={this.handleDraftCadenceChange}
                                hideLabel
                                themeHabits={this.themeHabits}
                                translate={this.translate}
                            />
                            <Text style={this.themeHabits.styles.cadenceHint}>
                                {this.translate('pages.habits.cadence.editForwardOnly')}
                            </Text>
                        </>
                    )}
                </BaseModal>

                <BaseModal
                    isVisible={!!draftAmountTracking}
                    onDismiss={this.handleCancelAmountTracking}
                    headerText={this.translate('pages.habits.amounts.editTitle')}
                    actions={(
                        <>
                            <ModalButton
                                title={this.translate('pages.habits.amounts.editCancel')}
                                iconName="close"
                                iconRight={false}
                                onPress={this.handleCancelAmountTracking}
                                themeButtons={this.themeButtons}
                                disabled={isSavingAmountTracking}
                            />
                            <ModalButton
                                title={this.translate('pages.habits.amounts.editSave')}
                                iconName="check"
                                iconRight={false}
                                onPress={this.handleSaveAmountTracking}
                                themeButtons={this.themeButtons}
                                loading={isSavingAmountTracking}
                                disabled={isSavingAmountTracking
                                    || !draftAmountTracking
                                    || !!getAmountTrackingProblem(draftAmountTracking)}
                            />
                        </>
                    )}
                >
                    {draftAmountTracking && (
                        <AmountTrackingPicker
                            value={draftAmountTracking}
                            onChange={(next) => this.setState({ draftAmountTracking: next })}
                            themeHabits={this.themeHabits}
                            translate={this.translate}
                        />
                    )}
                </BaseModal>

                {this.renderPauseExplainer(userHabit)}

                <ConfirmModal
                    isVisible={isConfirmingArchive}
                    onCancel={this.handleCancelArchive}
                    onConfirm={this.handleConfirmArchive}
                    text={this.translate('pages.habits.habitArchived.confirm')}
                    textConfirm={this.translate('pages.habits.habitArchived.confirmButton')}
                    textCancel={this.translate('modals.confirmModal.cancel')}
                    translate={this.translate}
                    themeButtons={this.themeButtons}
                />
            </>
        );
    }
}

export default remountOnParamChange(connect(mapStateToProps, mapDispatchToProps)(HabitDetail), 'habitGoalId');
