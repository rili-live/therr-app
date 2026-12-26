import React from 'react';
import {
    View,
    Text,
    Pressable,
    TextInput,
    ActivityIndicator,
    ScrollView,
    Share,
    LayoutChangeEvent,
    BackHandler,
    NativeEventSubscription,
} from 'react-native';
import { Switch } from 'react-native-paper';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import { SafeAreaView, SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView, KeyboardStickyView, useKeyboardState } from 'react-native-keyboard-controller';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { HabitActions, UserConnectionsActions } from 'therr-react/redux/actions';
import { PactsService, UserHabitsService } from 'therr-react/services';
import {
    FeatureFlags,
    HabitGoalTypes,
    parseSavingsAmount,
    SavingsTargetScope,
    SavingsTargetScopes,
} from 'therr-js-utilities/constants';
import getConfig from '../../utilities/getConfig';
import { logAppEvent } from '../../utilities/analyticsEvents';
import { showPermissionSettingsToast } from '../../utilities/permissionSettings';
import { streakFreezeRuleParams } from '../../utilities/streakFreezes';
import CadencePicker from '../../components/Habits/CadencePicker';
import HabitGlyph from '../../components/Habits/HabitGlyph';
import {
    cacheKey as cadenceCacheKey,
    fromGoal as cadenceFromGoal,
    isComplete as isCadenceComplete,
    toGoalFields as cadenceToGoalFields,
    CadenceChoice,
    DAILY_CADENCE,
} from './cadenceOptions';
import {
    getTemplateCategories,
    getTemplateCategoryLabel,
    getTemplatesForCategory,
    localizeTemplate,
    MIN_TEMPLATES_FOR_CATEGORIES,
    POPULAR_CATEGORY,
} from './habitTemplates';
import permissions from '../../utilities/permissionsOrchestrator';
import UsersActions from '../../redux/actions/UsersActions';
import { IUserState, IHabitsState, IHabitGoal, IPact } from 'therr-react/types';
import translator from '../../utilities/translator';
import { buildStyles } from '../../styles';
import { buildStyles as buildButtonStyles } from '../../styles/buttons';
import { buildStyles as buildHabitStyles } from '../../styles/habits';
import { bottomSafeAreaInset } from '../../styles/navigation/buttonMenu';
import BaseStatusBar from '../../components/BaseStatusBar';
import { Button } from '../../components/BaseButton';
import { HABITS_PRESTAGED_TEMPLATE_ID } from '../../components/Habits/PactPreviewOverlay';
import SavingsAmountInput, { ERROR_KEY_BY_REASON } from '../../components/Habits/SavingsAmountInput';
import AmountTrackingPicker from '../../components/Habits/AmountTrackingPicker';
import ReferralRewardCard from '../../components/Habits/ReferralRewardCard';
import {
    AMOUNT_TRACKING_OFF,
    getAmountTrackingProblem,
    toGoalFields as amountTrackingToGoalFields,
    IAmountTrackingChoice,
} from './amountTrackingOptions';
import { buildPactInviteShareMessage, buildPactInviteShareUrl } from '../../utilities/pactInviteShare';
import { sharePactLink } from '../../utilities/pactLinkShare';
import { isPactRenewable } from '../Habits/pactState';
import {
    WizardStep as Step,
    IWizardContext,
    canAdvanceFromPartnerStep,
    getBackTarget,
    getInitialStep,
    getFinalAction,
    getNextStep,
    isOpenPactShortcut,
    offersNoInviteeRoutes,
    selectionChangeClearsNoInviteeChoice,
} from './wizardSteps';
import { getSoloUnlockProgress } from '../../utilities/soloHabitUnlock';
import { getSoloGraceShareCreditTarget } from '../../utilities/soloGrace';
import { readApiError } from '../../utilities/apiErrorMessage';
import { getHabitCapPaywallParams, isHabitCapPaywallAvailable } from '../../utilities/habitCapPaywall';
import { isStorePlatform } from '../../utilities/storePlatform';
import getDeviceSavingsCurrencyCode from '../../utilities/savingsCurrency';
import { checkOpenPactsSupported } from '../../utilities/openPactsSupport';
import { buildPactConnectionsQuery, getContactMatchPartners, getPactConnectionPartners } from '../../utilities/pactConnections';

/** Sunday-first, matching `targetDaysOfWeek` and the `daysOfWeekShort` dictionary. */
const CADENCE_DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MAX_PARTNERS = 5;
const DEFAULT_PACT_DURATION_DAYS = 30;
// Used to keep a focused input clear of the footer until the footer reports its
// real height (one layout pass), so the very first focus is not left underneath it.
const FOOTER_HEIGHT_FALLBACK = 96;

interface IConnectionDetails {
    id: string;
    firstName?: string;
    lastName?: string;
    userName?: string;
}

interface IDispatchProps {
    getTemplates: Function;
    createGoal: Function;
    bulkInvitePact: Function;
    createPact: Function;
    startUserHabit: Function;
    getUserHabitEligibility: Function;
    searchUsers: Function;
    searchUserConnections: Function;
}

interface IStoreProps extends IDispatchProps {
    user: IUserState;
    habits: IHabitsState;
    userConnections: any;
}

/**
 * `habitGoalId` (with its `habitName` and `habitEmoji` for display) opens the wizard on a habit the
 * user already tracks, to invite someone to it: the ask after a first check-in, and the way back
 * into a solo habit whose grace has ended.
 */
const readExistingHabit = (route: any): { habitGoalId: string; habitName: string; habitEmoji?: string } | null => {
    const params = route?.params;
    if (typeof params?.habitGoalId !== 'string' || !params.habitGoalId) {
        return null;
    }
    return {
        habitGoalId: params.habitGoalId,
        habitName: typeof params.habitName === 'string' ? params.habitName : '',
        habitEmoji: typeof params.habitEmoji === 'string' ? params.habitEmoji : undefined,
    };
};

interface ICreatePactInviteProps extends IStoreProps {
    navigation: any;
    route: any;
}

interface ICreatePactInviteState {
    step: Step;
    selectedTemplateId: string | null;
    /**
     * The user chose "Create your own" on the pick step. Tracked apart from
     * `customHabitName` because the choice comes before the name: the configure
     * view is where they type it.
     */
    isCustomHabit: boolean;
    /** The template tab being browsed — see `habitTemplates.ts`. Browsing never clears a selection. */
    templateCategory: string;
    customHabitName: string;
    /**
     * How often the habit asks for a check-in. Defaults to daily, which is what every habit
     * created before this picker existed resolves to.
     */
    cadence: CadenceChoice;
    /**
     * Marks a *custom* habit as a savings goal. A template carries its own `goalType`,
     * so this is only consulted on the custom-name path — see `getIsSavingsSelection`.
     */
    isSavingsHabit: boolean;
    /** Raw text, so a half-typed "12." survives a keystroke. See SavingsAmountInput. */
    savingsTargetText: string;
    /** The parsed target, or null for an open-ended savings habit. */
    savingsTargetAmount: number | null;
    savingsTargetScope: SavingsTargetScope;
    /**
     * Opt-in amount tracking for a habit that is not a savings goal. Off by default, and
     * ignored whenever the composed habit is a savings goal, which always tracks money.
     */
    amountTracking: IAmountTrackingChoice;
    /** Set once Next was pressed with tracking on and no unit, to show why. */
    showAmountUnitError: boolean;
    selectedPartnerIds: string[];
    selectedPartnerDetailsById: { [id: string]: IConnectionDetails };
    /**
     * Open pacts: let people outside the invite list ask to join. Off by default. Set from the
     * partner step's "post an open pact" entry (the route for someone with nobody to invite), or
     * from the switch on the review step. With nobody selected it is what makes the final action
     * create a pact rather than a solo habit — see `getFinalAction`.
     */
    isOpenPact: boolean;
    /** The open-pact switch is offered only once the server is known to honor it. */
    isOpenPactSupported: boolean;
    /**
     * Pact buddy: "pair me with the next person on this habit" (users-service handlers/pactBuddies.ts).
     * Set only from the partner step's buddy row, and cleared by the open-pact row and by leaving
     * the review it led to. With nobody selected it makes the final action `findBuddy`.
     */
    isBuddyPact: boolean;
    /**
     * "Invite with a link" (#3009): the pact is created with nobody in it but the user, and the
     * link they share puts the first friend to open it into the pact. Set only from the partner
     * step's row; with nobody selected it makes the final action `shareLink`.
     */
    isLinkPact: boolean;
    searchQuery: string;
    isSearching: boolean;
    /**
     * Contacts matching, offered on the partner step rather than as an onboarding stage (#3014 C7).
     * Null until the user asks; then the people from their contacts who are already on the app.
     */
    contactMatches: IConnectionDetails[] | null;
    isSyncingContacts: boolean;
    contactsErrorKey: string;
    isSending: boolean;
    isLoadingTemplates: boolean;
    isStartingSolo: boolean;
    footerHeight: number;
}

const mapStateToProps = (state: any) => ({
    user: state.user,
    habits: state.habits,
    userConnections: state.userConnections,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    getTemplates: HabitActions.getTemplates,
    createGoal: HabitActions.createGoal,
    bulkInvitePact: HabitActions.bulkInvitePact,
    createPact: HabitActions.createPact,
    startUserHabit: HabitActions.startUserHabit,
    getUserHabitEligibility: HabitActions.getUserHabitEligibility,
    searchUsers: UsersActions.search,
    searchUserConnections: UserConnectionsActions.search,
}, dispatch);

const partnerDisplayName = (
    details: IConnectionDetails,
    fallback: string,
): string => {
    if (details.firstName || details.lastName) {
        return `${details.firstName || ''} ${details.lastName || ''}`.trim();
    }
    return details.userName || fallback;
};

/**
 * The wizard's action bar is bottom-anchored, so under edge-to-edge the Android
 * keyboard covers it (and, on step 1, the custom-habit input sitting just above
 * it). `KeyboardStickyView` translates the bar up with the keyboard instead.
 * Once the bar is riding on top of the keyboard the gesture-bar inset no longer
 * applies to it, so that padding is dropped while the keyboard is open —
 * otherwise a band of empty surface sits between the buttons and the keys.
 */
const WizardFooter = ({
    bottomInset,
    backgroundColor,
    shadowColor,
    onLayout,
    children,
}: {
    bottomInset: number;
    backgroundColor: string;
    shadowColor: string;
    onLayout: (event: LayoutChangeEvent) => void;
    children: React.ReactNode;
}) => {
    const isKeyboardVisible = useKeyboardState((state) => state.isVisible);

    return (
        <KeyboardStickyView style={{ position: 'absolute', bottom: 0, left: 0, right: 0 }}>
            <View
                onLayout={onLayout}
                style={{
                    flexDirection: 'row',
                    paddingHorizontal: 16,
                    paddingTop: 16,
                    paddingBottom: 16 + (isKeyboardVisible ? 0 : bottomInset),
                    backgroundColor,
                    shadowColor,
                    shadowOffset: { width: 0, height: -2 },
                    shadowOpacity: 0.1,
                    shadowRadius: 4,
                    elevation: 4,
                }}
            >
                {children}
            </View>
        </KeyboardStickyView>
    );
};

export class CreatePactInvite extends React.Component<ICreatePactInviteProps, ICreatePactInviteState> {
    private translate: (key: string, params?: any) => string;
    private theme = buildStyles();
    private themeButtons = buildButtonStyles();
    private themeHabits = buildHabitStyles();
    private searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    private backHandlerSubscription: NativeEventSubscription | null = null;
    private isUnmounted = false;
    // The goal created for the current step-1 selection, so a retry after a
    // failed invite/start reuses it instead of creating a duplicate.
    private resolvedGoal: { selectionKey: string; habitGoalId: string } | null = null;

    constructor(props: ICreatePactInviteProps) {
        super(props);

        const existingHabit = readExistingHabit(props.route);

        this.state = {
            step: getInitialStep({ isSoloMode: false, canCreateSolo: false, isExistingHabit: !!existingHabit }),
            selectedTemplateId: null,
            isCustomHabit: !!existingHabit,
            templateCategory: POPULAR_CATEGORY,
            cadence: DAILY_CADENCE,
            // Read by the review step, which names the habit from this when no template is chosen.
            customHabitName: existingHabit?.habitName || '',
            isSavingsHabit: false,
            savingsTargetText: '',
            savingsTargetAmount: null,
            savingsTargetScope: SavingsTargetScopes.PER_MEMBER,
            amountTracking: AMOUNT_TRACKING_OFF,
            showAmountUnitError: false,
            selectedPartnerIds: [],
            selectedPartnerDetailsById: {},
            // Preset by open-pact mode so the review it skips to is the open-only one.
            isOpenPact: !existingHabit && props.route?.params?.mode === 'open',
            isOpenPactSupported: false,
            isBuddyPact: false,
            isLinkPact: false,
            searchQuery: '',
            isSearching: false,
            contactMatches: null,
            isSyncingContacts: false,
            contactsErrorKey: '',
            isSending: false,
            isLoadingTemplates: false,
            isStartingSolo: false,
            footerHeight: FOOTER_HEIGHT_FALLBACK,
        };

        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeButtons = buildButtonStyles(props.user.settings?.mobileThemeName);
        this.themeHabits = buildHabitStyles(props.user.settings?.mobileThemeName);
        this.translate = (key, params) => translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount() {
        // A screen frozen in the background (`freezeOnBlur`) unmounts and mounts again as the same instance
        this.isUnmounted = false;

        this.props.navigation.setOptions({
            title: this.getStepTitle(this.state.step),
        });

        // An existing habit opens on the partner step, which needs its browse list just as it
        // does when `setStep` reaches it.
        if (this.state.step === 'partners') {
            this.runUserSearch('');
            this.loadConnections();
        }

        if (!this.props.habits.templates?.length) {
            this.setState({ isLoadingTemplates: true });
            Promise.resolve(this.props.getTemplates())
                .catch(() => {})
                .finally(() => this.setState({ isLoadingTemplates: false }));
        }

        // Decides whether step 2 may be skipped and what the locked state says.
        // A failure leaves the wizard locked, which is the safe direction: the
        // server would refuse the solo call anyway, and the user can still
        // finish the flow the normal way by choosing a partner.
        this.props.getUserHabitEligibility().catch(() => {});

        // An older server ignores `isOpen`, so offering the switch there would promise something
        // that never happens. See utilities/openPactsSupport.ts.
        const { pacts, activePacts, pendingInvites } = this.props.habits;
        checkOpenPactsSupported([...(pacts || []), ...(activePacts || []), ...(pendingInvites || [])])
            .then((isOpenPactSupported) => {
                if (isOpenPactSupported) {
                    this.setState({ isOpenPactSupported });
                }
            });

        this.backHandlerSubscription = BackHandler.addEventListener('hardwareBackPress', this.onHardwareBackPress);
    }

    componentWillUnmount() {
        this.isUnmounted = true;
        this.backHandlerSubscription?.remove();
        this.backHandlerSubscription = null;
        if (this.searchDebounceTimer) {
            clearTimeout(this.searchDebounceTimer);
            this.searchDebounceTimer = null;
        }
    }

    /**
     * Entered from a "track a habit on my own" affordance rather than from the
     * pact CTA, which means step 2 (choose partners) is skipped outright rather
     * than merely being skippable. The wizard is otherwise identical — same
     * habit picker, same review, same goal creation.
     */
    isSoloMode = (): boolean => this.props.route?.params?.mode === 'solo';

    /**
     * Entered from a "start an open pact" affordance. Counted only once the server is known to
     * honor open pacts; until then (or on an older server) the wizard is the ordinary one, and the
     * partner step's open-pact row is still there.
     */
    isOpenPactMode = (): boolean => this.props.route?.params?.mode === 'open' && this.state.isOpenPactSupported;

    getExistingHabit = () => readExistingHabit(this.props.route);

    /**
     * Opened from the first-session overlay: a solo start hands off to the first check-in rather
     * than to the dashboard.
     */
    isFirstSession = (): boolean => this.props.route?.params?.firstSession === true;

    getSoloProgress = () => getSoloUnlockProgress(
        this.props.habits.userHabitEligibility,
        getConfig().featureFlags?.[FeatureFlags.ENABLE_HABITS_SOLO] === true,
    );

    getWizardContext = (): IWizardContext => ({
        isSoloMode: this.isSoloMode(),
        canCreateSolo: this.getSoloProgress().isUnlocked,
        isExistingHabit: !!this.getExistingHabit(),
        isOpenPactMode: this.isOpenPactMode(),
    });

    /**
     * Step 3 reviews whatever the user actually assembled. With nobody selected
     * it is a personal habit, whether they arrived via solo mode or simply
     * moved past the partner step without picking anyone.
     */
    isSoloReview = (): boolean => this.getReviewAction() === 'startSolo';

    /** What the review's final button does, from everything chosen so far. */
    getReviewAction = () => getFinalAction(
        this.state.selectedPartnerIds.length,
        this.isOpenPactChosen(),
        this.state.isBuddyPact,
        this.state.isLinkPact,
    );

    /** The open-pact choice, counted only once the server is known to honor it. */
    isOpenPactChosen = (): boolean => this.state.isOpenPact && this.state.isOpenPactSupported;

    /** Nobody invited, posted for strangers on the same habit to ask to join. */
    isOpenOnlyReview = (): boolean => this.getReviewAction() === 'postOpen';

    /** Nobody invited; the server pairs the user with the next person on the same habit. */
    isBuddyReview = (): boolean => this.getReviewAction() === 'findBuddy';

    getStepTitle = (step: Step): string => {
        switch (step) {
            case 'pick':
                return this.translate('pages.pacts.wizard.step1Title');
            case 'configure':
                return this.translate('pages.pacts.wizard.configureTitle');
            case 'partners':
                return this.translate('pages.pacts.wizard.step2Title');
            case 'review':
            default:
                return this.isSoloReview()
                    ? this.translate('pages.pacts.wizard.soloReviewTitle')
                    : this.translate('pages.pacts.wizard.step3Title');
        }
    };

    setStep = (step: Step) => {
        this.props.navigation.setOptions({
            title: this.getStepTitle(step),
        });
        this.setState({ step });
        if (step === 'partners') {
            // Fetch a default browse list (no query) so the user has people to
            // pick from immediately, including non-friends.
            this.runUserSearch('');
            this.loadConnections();
        }
    };

    /**
     * Choosing a template goes straight on to the configure view — the tap is the
     * decision, so a separate Next would only be a second tap for the same thing.
     *
     * Re-choosing the template already selected (back, then the same card) keeps
     * whatever the user changed on the configure view rather than resetting it to
     * the template's defaults.
     */
    selectTemplate = (templateId: string) => {
        if (templateId === this.state.selectedTemplateId && !this.state.isCustomHabit) {
            this.setStep('configure');
            return;
        }

        const template = this.props.habits.templates?.find((t) => t.id === templateId);

        this.setState({
            selectedTemplateId: templateId,
            isCustomHabit: false,
            // A template proposes a cadence; the user can still change it before the goal is
            // cloned. `cadenceFromGoal` is the one place the server's precedence is mirrored,
            // so a template carrying fixed weekdays opens on the weekday control rather than
            // on whatever `frequencyType` happens to say.
            cadence: template ? cadenceFromGoal(template) : DAILY_CADENCE,
        });
        this.setStep('configure');
    };

    /**
     * "Create your own" — the configure view, with a name field in place of the
     * template card. A name already typed is kept, so going back to look at the
     * templates and returning does not lose it.
     */
    startCustomHabit = () => {
        this.setState((prev) => ({
            selectedTemplateId: null,
            isCustomHabit: true,
            // A template's schedule is not the custom habit's. Only reset when switching
            // over from a template, so a custom cadence survives a look at the list.
            cadence: prev.isCustomHabit ? prev.cadence : DAILY_CADENCE,
        }));
        this.setStep('configure');
    };

    setCadence = (cadence: CadenceChoice) => {
        this.setState({ cadence });
    };

    /**
     * The cadence in words, for the review step.
     *
     * Reuses `pages.habits.frequency.*` and `daysOfWeekShort.*` — the keys the habit card has
     * always rendered — so the sentence the user agrees to here is the same one they will see
     * on the card afterwards.
     */
    describeCadence = (cadence: CadenceChoice): string => {
        if (cadence.kind === 'weekdays') {
            return cadence.days
                .map((day) => this.translate(`pages.habits.daysOfWeekShort.${CADENCE_DAY_KEYS[day]}`))
                .join(', ');
        }
        if (cadence.kind === 'weeklyCount') {
            return this.translate('pages.habits.frequency.weekly', { count: cadence.count });
        }
        return this.translate('pages.habits.frequency.daily');
    };

    setCustomName = (text: string) => {
        this.setState({ customHabitName: text, selectedTemplateId: null, isCustomHabit: true });
    };

    /**
     * The "Friends" section needs the user's complete connection list, which nothing else in
     * Friends with Habits loads; without it the section showed only friends online at that moment
     * (see utilities/pactConnections.ts). Fire-and-forget: rows already in the store render now.
     */
    loadConnections = () => {
        const { user, searchUserConnections } = this.props;
        const currentUserId = user.details?.id;
        if (!currentUserId || typeof searchUserConnections !== 'function') {
            return;
        }
        Promise.resolve(searchUserConnections(buildPactConnectionsQuery(currentUserId), currentUserId))
            .catch(() => undefined);
    };

    runUserSearch = (query: string) => {
        this.setState({ isSearching: true });
        Promise.resolve(this.props.searchUsers({
            query,
            limit: 20,
            offset: 0,
            withMedia: true,
        }))
            .catch(() => {})
            .finally(() => this.setState({ isSearching: false }));
    };

    onChangeSearchQuery = (query: string) => {
        this.setState({ searchQuery: query });
        if (this.searchDebounceTimer) {
            clearTimeout(this.searchDebounceTimer);
        }
        this.searchDebounceTimer = setTimeout(() => {
            this.runUserSearch(query.trim());
        }, 300);
    };

    /**
     * "Find friends from your contacts" on the partner step (#3014 C7). This is where the ask
     * belongs: the user is picking a partner, so the reason to share contacts is in front of them.
     * Habits onboarding no longer asks for contacts up front. The permissions orchestrator shows
     * the Play prominent disclosure before the OS prompt and before anything is uploaded.
     *
     * Required lazily: `utilities/contacts` pulls in react-native-contacts and `profileCompletion`
     * pulls in the notification constants (Notifee), both native modules, and nothing on this
     * screen needs them until the tap.
     */
    onFindContacts = () => {
        const { user } = this.props;
        if (this.state.isSyncingContacts) {
            return;
        }
        this.setState({ isSyncingContacts: true, contactsErrorKey: '' });
        logAppEvent('pact_wizard_contacts_tap', { userId: user?.details?.id });

        let syncContacts: (args: any) => Promise<{ matchedUsers: any[]; isMatchingFailed?: boolean }>;
        let markContactsSynced: (userId?: string) => any;
        try {
            syncContacts = require('../../utilities/contacts').synceMobileContacts;
            markContactsSynced = require('../../utilities/profileCompletion').markContactsSynced;
        } catch {
            this.setState({ isSyncingContacts: false, contactsErrorKey: 'pages.createProfile.syncContacts.errorMessage' });
            return;
        }

        Promise.resolve()
            .then(() => syncContacts({ storePermissions: () => {}, user }))
            .then((result) => {
                // A failed lookup (offline, server error) resolves with no matches. Treat it as an
                // error so the row stays for a retry, rather than saying no contact is here.
                if (result?.isMatchingFailed) {
                    throw new Error('contacts-matching-failed');
                }
                markContactsSynced(user?.details?.id);
                const currentUserId = user?.details?.id || '';
                const friendIds = new Set<string>(
                    getPactConnectionPartners(this.props.userConnections, currentUserId).map((f) => String(f.id)),
                );
                const contactMatches = getContactMatchPartners(result?.matchedUsers, currentUserId, friendIds);
                logAppEvent('pact_wizard_contacts_matched', { userId: currentUserId, count: contactMatches.length });
                this.setState({ contactMatches });
            })
            .catch((err: any) => {
                // Once the OS has refused, only Settings can undo it, so lead there (#3409).
                if (err?.isDeniedByOS) {
                    if (this.isUnmounted) {
                        return;
                    }
                    showPermissionSettingsToast(this.translate, 'contacts');
                    return;
                }
                this.setState({
                    contactsErrorKey: err?.message === 'permissions-denied'
                        ? 'pages.createProfile.syncContacts.permissionsDenied'
                        : 'pages.createProfile.syncContacts.errorMessage',
                });
            })
            .finally(() => {
                this.setState({ isSyncingContacts: false });
            });
    };

    /**
     * The partner step's contacts section: a row that asks, then the matches it found. Renders
     * the matches under their own heading so the user can tell them from friends and search hits.
     */
    renderContactsSection = () => {
        const { contactMatches, isSyncingContacts, contactsErrorKey } = this.state;

        if (contactMatches === null) {
            return (
                <View style={{ paddingHorizontal: 20, marginTop: 16 }}>
                    <Pressable
                        onPress={this.onFindContacts}
                        disabled={isSyncingContacts}
                        accessibilityRole="button"
                        accessibilityLabel={this.translate('pages.pacts.wizard.contactsFindTitle')}
                        style={[this.themeHabits.styles.habitCardContainer, { flexDirection: 'row', alignItems: 'center', marginHorizontal: 0 }]}
                    >
                        <MaterialIcon name="contacts" size={24} color={this.theme.colors.primary3} />
                        <View style={{ flex: 1, marginLeft: 12 }}>
                            <Text style={this.themeHabits.styles.pactPartnerName}>
                                {this.translate('pages.pacts.wizard.contactsFindTitle')}
                            </Text>
                            <Text style={this.themeHabits.styles.habitCardSubtitle}>
                                {this.translate('pages.pacts.wizard.contactsFindSubtitle')}
                            </Text>
                        </View>
                        {isSyncingContacts && <ActivityIndicator />}
                    </Pressable>
                    {!!contactsErrorKey && (
                        <Text style={[this.themeHabits.styles.habitCardSubtitle, { marginTop: 8 }]}>
                            {this.translate(contactsErrorKey)}
                        </Text>
                    )}
                </View>
            );
        }

        return (
            <>
                <Text style={[this.themeHabits.styles.habitCardSubtitle, { paddingHorizontal: 20, marginTop: 16, fontWeight: '600' }]}>
                    {this.translate('pages.pacts.wizard.contactsSectionTitle')}
                </Text>
                {contactMatches.length
                    ? contactMatches.map((p) => this.renderPartnerRow(p, false))
                    : (
                        <Text style={[this.themeHabits.styles.habitCardSubtitle, { paddingHorizontal: 20, marginTop: 8 }]}>
                            {this.translate('pages.pacts.wizard.contactsNoMatches')}
                        </Text>
                    )}
            </>
        );
    };

    // A link / buddy / open-only choice never outlives a selection crossing to or from nobody (#3308).
    noInviteeChoiceAfterSelection = (previousCount: number, nextCount: number): Pick<
        ICreatePactInviteState, 'isOpenPact' | 'isBuddyPact' | 'isLinkPact'
    > => (
        selectionChangeClearsNoInviteeChoice(previousCount, nextCount)
            ? { isOpenPact: false, isBuddyPact: false, isLinkPact: false }
            : {
                isOpenPact: this.state.isOpenPact,
                isBuddyPact: this.state.isBuddyPact,
                isLinkPact: this.state.isLinkPact,
            }
    );

    togglePartner = (partnerId: string, partnerDetails?: IConnectionDetails) => {
        const { selectedPartnerIds, selectedPartnerDetailsById } = this.state;
        if (selectedPartnerIds.includes(partnerId)) {
            const nextDetails = { ...selectedPartnerDetailsById };
            delete nextDetails[partnerId];
            const nextIds = selectedPartnerIds.filter((id) => id !== partnerId);
            this.setState({
                selectedPartnerIds: nextIds,
                selectedPartnerDetailsById: nextDetails,
                ...this.noInviteeChoiceAfterSelection(selectedPartnerIds.length, nextIds.length),
            });
            return;
        }
        if (selectedPartnerIds.length >= MAX_PARTNERS) {
            Toast.show({
                type: 'info',
                text1: this.translate('pages.pacts.wizard.maxPartnersReached'),
            });
            return;
        }
        this.setState({
            selectedPartnerIds: [...selectedPartnerIds, partnerId],
            selectedPartnerDetailsById: partnerDetails
                ? { ...selectedPartnerDetailsById, [partnerId]: partnerDetails }
                : selectedPartnerDetailsById,
            ...this.noInviteeChoiceAfterSelection(selectedPartnerIds.length, selectedPartnerIds.length + 1),
        });
    };

    canAdvanceFromConfigure = (): boolean => Boolean(
        (this.state.selectedTemplateId || this.state.customHabitName.trim().length > 0)
        && isCadenceComplete(this.state.cadence)
        && !this.hasInvalidSavingsTarget()
        && !this.getAmountTrackingProblem(),
    );

    /** Why the amount tracking choice cannot be saved, or null. Never blocks a savings habit. */
    getAmountTrackingProblem = () => (this.getIsSavingsSelection()
        ? null
        : getAmountTrackingProblem(this.state.amountTracking));

    /**
     * A savings target that was typed but does not parse. `SavingsAmountInput` reports it
     * as a null amount, which is indistinguishable from an empty field — so without this
     * gate the pact would be created open-ended and the number the user typed dropped.
     */
    hasInvalidSavingsTarget = (): boolean => this.getIsSavingsSelection()
        && this.state.savingsTargetText.trim().length > 0
        && this.state.savingsTargetAmount === null;

    handleNext = () => {
        const { step } = this.state;
        if (step === 'pick' && !this.state.selectedTemplateId && !this.state.isCustomHabit) {
            Toast.show({ type: 'info', text1: this.translate('pages.pacts.wizard.pickTemplateFirst') });
            return;
        }
        if (step === 'configure') {
            if (this.hasInvalidSavingsTarget()) {
                // The field is already showing why inline; the toast only explains the
                // button that did nothing.
                const { error } = parseSavingsAmount(this.state.savingsTargetText);
                Toast.show({
                    type: 'info',
                    text1: this.translate(ERROR_KEY_BY_REASON[error || 'not-a-number']),
                });
                return;
            }
            const amountProblem = this.getAmountTrackingProblem();
            if (amountProblem) {
                this.setState({ showAmountUnitError: true });
                Toast.show({
                    type: 'info',
                    text1: this.translate(amountProblem === 'needs-unit'
                        ? 'pages.habits.amounts.chooseUnit'
                        : ERROR_KEY_BY_REASON[amountProblem]),
                });
                return;
            }
            if (!this.canAdvanceFromConfigure()) {
                // Two ways to be incomplete here, and they need different sentences: a custom
                // habit with no name yet, or "specific days" chosen with no days ticked. The
                // second would otherwise be told to name a habit they have already named.
                const message = isCadenceComplete(this.state.cadence)
                    ? this.translate('pages.pacts.wizard.customHabitNameRequired')
                    : this.translate('pages.habits.cadence.pickAtLeastOneDay');
                Toast.show({ type: 'info', text1: message });
                return;
            }
            if (this.state.selectedTemplateId) {
                AsyncStorage.setItem(HABITS_PRESTAGED_TEMPLATE_ID, this.state.selectedTemplateId).catch(() => {});
            }
        }

        if (step === 'partners' && !canAdvanceFromPartnerStep(
            this.state.selectedPartnerIds.length,
            this.getSoloProgress().isUnlocked,
            !!this.getExistingHabit(),
            this.isOpenPactChosen(),
            this.state.isBuddyPact,
        )) {
            // Locked: choosing someone is the only way on. The toast says how
            // many invites unlock the solo path so the requirement reads as
            // finite rather than as the screen simply refusing to respond.
            Toast.show({ type: 'info', text1: this.getPartnerRequiredMessage() });
            return;
        }

        this.setStep(getNextStep(step, this.getWizardContext()));
    };

    /**
     * Why the partner step will not advance. Falls back to the plain prompt
     * when there are no counts to quote — promising an unlock without being
     * able to say how far away it is is worse than not mentioning it.
     */
    getPartnerRequiredMessage = (): string => {
        const { hasProgress, remaining } = this.getSoloProgress();

        if (!hasProgress) {
            return this.translate('pages.pacts.wizard.pickPartnerFirst');
        }

        return this.translate('pages.pacts.wizard.pickPartnerFirstLocked', { remaining });
    };

    /**
     * Android back walks the wizard back one view, the same as the footer's Back. Without it,
     * back on the configure view left the whole wizard and lost the habit just chosen — the
     * configure view reads as a drill-in from the list, so back is the natural way to return.
     *
     * Only while this screen is focused: the paywall is pushed on top of a still-mounted wizard,
     * and its back press must stay its own.
     */
    onHardwareBackPress = (): boolean => {
        const { step, isSending, isStartingSolo } = this.state;

        if (step === 'pick' || !this.props.navigation.isFocused?.()) {
            return false;
        }

        // The footer's Back is disabled while a request is in flight; back matches it rather
        // than leaving the review mid-send.
        if (!isSending && !isStartingSolo) {
            this.handleBack();
        }

        return true;
    };

    handleBack = () => {
        const target = getBackTarget(this.state.step, this.getWizardContext());

        if (target === 'exit') {
            this.props.navigation.goBack();
            return;
        }

        // Leaving an open-only review undoes the choice that led to it. The partner step's
        // "post an open pact" row is the way back in; left on, a later Next with nobody
        // selected would land on a review the user did not choose.
        // Open-pact mode is the exception: Back goes to configure, and the next Next comes straight
        // back here, so the choice the user entered with must still be set.
        const { isOpenPact, isBuddyPact, isLinkPact } = this.state;
        if (this.state.step === 'review' && !this.state.selectedPartnerIds.length && (isOpenPact || isBuddyPact || isLinkPact)
            && !isOpenPactShortcut(this.getWizardContext())) {
            this.setState({ isOpenPact: false, isBuddyPact: false, isLinkPact: false });
        }

        this.setStep(target);
    };

    /**
     * The partner step's "nobody to invite" route: straight to the review of an open pact. Skips
     * the solo unlock on purpose — that unlock is earned by inviting friends, and this is the path
     * for the user who has none on the app yet.
     */
    choosePostOpenPact = () => {
        if (!offersNoInviteeRoutes(this.state.selectedPartnerIds.length)) return;
        this.setState({ isOpenPact: true, isBuddyPact: false, isLinkPact: false }, () => this.setStep('review'));
    };

    /**
     * The partner step's other "nobody to invite" route: the server pairs the user with the next
     * person who starts the same habit, so nobody has to approve anybody. Exempt from the solo
     * unlock for the same reason as an open pact.
     */
    chooseFindPactBuddy = () => {
        if (!offersNoInviteeRoutes(this.state.selectedPartnerIds.length)) return;
        logAppEvent('habit_buddy_option_tap', { userId: this.props.user?.details?.id });
        this.setState({ isBuddyPact: true, isOpenPact: false, isLinkPact: false }, () => this.setStep('review'));
    };

    /**
     * "Invite with a link": for a friend who is not on the app yet, so not in any list here. Exempt
     * from the solo unlock like the two routes above, and the server counts the link toward it.
     */
    chooseShareLink = () => {
        if (!offersNoInviteeRoutes(this.state.selectedPartnerIds.length)) return;
        logAppEvent('habit_link_option_tap', { userId: this.props.user?.details?.id });
        this.setState({ isLinkPact: true, isOpenPact: false, isBuddyPact: false }, () => this.setStep('review'));
    };

    /**
     * Shares the user's own invite link, which connects a friend to them but to no pact. Only what
     * is left when a pact cannot be made for them — see `handleCreateLinkPact`.
     */
    onShareLink = () => {
        const { user } = this.props;
        const locale = user.settings?.locale || 'en-us';
        const { habitName } = this.getSelectedHabitDisplay();
        const shareUrl = buildPactInviteShareUrl(locale, user.details?.userName || '', habitName);
        Share.share({
            message: buildPactInviteShareMessage(this.translate, { habitName, shareUrl }),
            url: shareUrl,
            title: this.translate('forms.createConnection.shareLink.title'),
        }).then((result) => {
            // A completed share counts as one invite toward keeping the first solo habit (#3267):
            // sharing the link creates no invite row, so before this the user did exactly what
            // the app asked and still lost the habit on day 8. Android reports `sharedAction` for
            // any target picked; a dismissal earns nothing.
            const userHabitId = getSoloGraceShareCreditTarget(this.props.habits.userHabitEligibility);
            if (result?.action !== Share.sharedAction || !userHabitId) {
                return;
            }
            UserHabitsService.markSoloGraceInviteShared(userHabitId)
                .then(() => this.props.getUserHabitEligibility())
                .catch(() => {});
        }).catch(() => {});
    };

    /**
     * The cadence belongs in this key. Without it, changing the cadence after a failed
     * invite and tapping again would hit the cache and silently reuse the goal created with
     * the OLD cadence — a habit on the wrong schedule, with nothing to indicate it.
     */
    getGoalSelectionKey = (): string => {
        const { selectedTemplateId, customHabitName, cadence } = this.state;

        return [
            selectedTemplateId || '',
            customHabitName.trim(),
            cadenceCacheKey(cadence),
        ].join('|');
    };

    /**
     * Resolve the habit the user composed on the pick and configure views into a real habit goal.
     *
     * Shared by the pact path and the solo path so the two cannot drift on how
     * a template is cloned — cloning matters because per-user stats (streaks,
     * completion rate) must not share rows across users.
     *
     * WHY THE RESULT IS CACHED
     *
     * `createGoal` runs before `bulkInvitePact` / `startUserHabit`, so a
     * failure in the second call leaves a goal already created. Without a cache
     * the obvious user response — tap the button again — created a second goal,
     * and a third, each one counting against the free-tier habit cap. Retries
     * are now common rather than rare: a 402 sends the user to the paywall and
     * straight back here. The cache is keyed on the step-1 selection so
     * changing the habit still creates a new goal.
     */
    resolveHabitGoalId = async (): Promise<string | null> => {
        // An existing habit is already a goal; creating another would be a duplicate habit.
        const existingHabit = this.getExistingHabit();
        if (existingHabit) {
            return existingHabit.habitGoalId;
        }

        const selectionKey = this.getGoalSelectionKey();

        if (this.resolvedGoal && this.resolvedGoal.selectionKey === selectionKey) {
            return this.resolvedGoal.habitGoalId;
        }

        const habitGoalId = await this.createHabitGoal();

        if (habitGoalId) {
            this.resolvedGoal = { selectionKey, habitGoalId };
        }

        return habitGoalId;
    };

    /**
     * The create half of `resolveHabitGoalId`, split out so the caching above
     * has exactly one thing to wrap.
     */
    createHabitGoal = async (): Promise<string | null> => {
        const { habits, createGoal } = this.props;
        const {
            selectedTemplateId, customHabitName, cadence, isSavingsHabit,
        } = this.state;

        // The user's choice wins over the template's, on both paths. A template is a starting
        // point — `selectTemplate` prefills the picker from it — not a schedule the user is
        // stuck with. The custom path used to hardcode daily outright.
        const cadenceFields = cadenceToGoalFields(cadence);

        if (selectedTemplateId) {
            const template = habits.templates?.find((t) => t.id === selectedTemplateId);

            if (!template) {
                return selectedTemplateId;
            }

            // The copy carries the text the user actually saw. Templates are stored in
            // English and translated on the device, and the copy is what every pact
            // member and every later screen renders, so it must not revert to English.
            const { name, description } = localizeTemplate(template, this.translate);
            const userGoal = await createGoal({
                name,
                description,
                category: template.category,
                emoji: template.emoji,
                // `goalType` was missing from this clone until now, and it is the field
                // that decides which achievement ladder the habit feeds and whether it
                // tracks money at all. Every clone of the seeded savings template came
                // out as `build_good` (the column default), so the group-trip template
                // shipped as an ordinary habit and no amount could ever be recorded
                // against it. Nothing failed — the goal was created, the pact worked,
                // the savings half was simply absent.
                goalType: template.goalType,
                // Replaces the template's own three cadence columns. `selectTemplate` seeds
                // the picker from the template, so an untouched selection sends exactly what
                // the template carried; a touched one sends what the user asked for.
                ...cadenceFields,
                ...this.getSavingsGoalFields(template.goalType),
                ...this.getAmountGoalFields(template.goalType),
                // Lets the server record which template this copy came from, which is how open pacts
                // match "the same habit" across users and languages. Ignored by an older server.
                sourceTemplateId: template.id,
            });

            return userGoal?.id || selectedTemplateId;
        }

        if (customHabitName.trim()) {
            const newGoal = await createGoal({
                name: customHabitName.trim(),
                goalType: isSavingsHabit ? HabitGoalTypes.SAVINGS_GOAL : undefined,
                // Was hardcoded `daily`/1, which is why no custom habit could ever be
                // anything but daily however the user actually intended to keep it.
                ...cadenceFields,
                ...this.getSavingsGoalFields(isSavingsHabit ? HabitGoalTypes.SAVINGS_GOAL : undefined),
                ...this.getAmountGoalFields(isSavingsHabit ? HabitGoalTypes.SAVINGS_GOAL : undefined),
            });

            return newGoal?.id || null;
        }

        return null;
    };

    /**
     * The savings target fields, or nothing at all for a habit that is not a savings
     * goal.
     *
     * Returned as a spread rather than always-present keys so a non-savings habit sends
     * no savings fields whatsoever — the server treats an absent key as "leave alone",
     * and a `targetAmount: null` on an ordinary habit would be a meaningless write.
     *
     * An empty amount on a savings habit is deliberately still a savings habit: that is
     * the open-ended case, which records a running total and never completes.
     */
    getSavingsGoalFields = (goalType?: string) => {
        if (goalType !== HabitGoalTypes.SAVINGS_GOAL) {
            return {};
        }

        const { savingsTargetAmount, savingsTargetScope } = this.state;

        return {
            targetAmount: savingsTargetAmount,
            currencyCode: this.getSavingsCurrencyCode(),
            savingsTargetScope,
        };
    };

    /**
     * The amount unit and weekly target, or nothing at all. Nothing for a savings goal,
     * which is counted in its currency and would reject a unit, and nothing when tracking is
     * off, so an ordinary habit sends exactly what it did before amount tracking existed.
     */
    getAmountGoalFields = (goalType?: string) => {
        if (goalType === HabitGoalTypes.SAVINGS_GOAL) {
            return {};
        }

        return amountTrackingToGoalFields(this.state.amountTracking);
    };

    /**
     * The currency a savings target is recorded in.
     *
     * Taken from the device region rather than asked for. A picker would add a whole
     * step for a field almost nobody changes, and the value is display only: nothing in
     * the system converts between currencies. The source is the device region, not the
     * app locale, because the app locale is a language (`es` names no country). Falls
     * back to `DEFAULT_SAVINGS_CURRENCY_CODE` for a region the table does not know. See
     * `utilities/savingsCurrency.ts`.
     */
    getSavingsCurrencyCode = (): string => getDeviceSavingsCurrencyCode();

    /**
     * Whether the habit being composed is a savings goal — from the chosen template's
     * own type, or from the custom-habit toggle.
     */
    getIsSavingsSelection = (): boolean => {
        const { habits } = this.props;
        const { selectedTemplateId, isSavingsHabit } = this.state;

        if (selectedTemplateId) {
            const template = habits.templates?.find((t: IHabitGoal) => t.id === selectedTemplateId);
            return template?.goalType === HabitGoalTypes.SAVINGS_GOAL;
        }

        return isSavingsHabit;
    };

    /**
     * The free-tier cap answers with 402 and paywall metadata rather than a
     * generic error, so route to the offer instead of showing "something went
     * wrong" for something the user can actually act on.
     *
     * Returns true when it handled the error — false with the offer switched
     * off, when the paywall route is not registered (see
     * utilities/habitCapPaywall), so the toast still shows.
     */
    handlePossiblePaywall = (err: any): boolean => {
        const paywallParams = getHabitCapPaywallParams(err, 'create-pact');

        if (!paywallParams) {
            return false;
        }

        this.props.navigation.navigate('UpgradePaywall', paywallParams);

        return true;
    };

    /**
     * A 403 means the invite threshold, not a failure. The server sends the
     * progress counts with it, so say how many invites are left rather than
     * "we could not start that habit" — the user can act on the first and not
     * the second. Refreshes eligibility so the locked section on step 2 catches
     * up with whatever the server just told us.
     *
     * Returns true when it handled the error.
     */
    handlePossibleSoloLock = (err: any): boolean => {
        const { status, body } = readApiError(err);

        if (status !== 403 || body?.error !== 'solo-locked') {
            return false;
        }

        this.props.getUserHabitEligibility().catch(() => {});

        const required = body?.requiredCount;
        const invited = body?.invitedCount;
        const remaining = typeof required === 'number' && typeof invited === 'number'
            ? Math.max(required - invited, 0)
            : null;

        Toast.show({
            type: 'info',
            text1: remaining === null
                ? this.translate('pages.pacts.wizard.soloError')
                : this.translate('pages.pacts.wizard.soloLockedTitle', { remaining }),
        });

        return true;
    };

    /**
     * Whether the cached eligibility says the user is at the free-tier habit cap.
     * `isAtHabitLimit` already accounts for the founder unlock and premium, so an
     * entitled user never reads as capped here.
     */
    isAtHabitCap = (): boolean => this.props.habits.userHabitEligibility?.isAtHabitLimit === true;

    /**
     * Which free-tier cap the eligibility says was hit. The start window
     * (`habit-start-limit-reached`) is the server's alone to see — slots are
     * free, but the next start would still be refused — so the notice, the
     * paywall params and the way out all follow this rather than the count.
     */
    isAtStartWindowCap = (eligibility: any = this.props.habits.userHabitEligibility): boolean => (
        eligibility?.habitLimitReason === 'habit-start-limit-reached'
    );

    openHabitCapOffer = (eligibility: any = this.props.habits.userHabitEligibility) => {
        this.props.navigation.navigate('UpgradePaywall', this.isAtStartWindowCap(eligibility)
            ? {
                reason: 'habit-start-limit-reached',
                startLimit: eligibility?.habitStartLimit ?? undefined,
                startWindowDays: eligibility?.habitStartWindowDays ?? undefined,
                source: 'create-pact-wizard',
            }
            : {
                reason: 'habit-limit-reached',
                limit: eligibility?.habitLimit ?? undefined,
                source: 'create-pact-wizard',
            });
    };

    /** Archiving lives on the dashboard's habit list. It is free and loses nothing. */
    openArchiveHabits = () => {
        this.props.navigation.navigate('HabitsDashboard', { initialTab: 'habits' });
    };

    /**
     * Checks the cap once more before the final action, and stops there if the user
     * is at it.
     *
     * Both final actions create a `habits.habit_goals` row (`resolveHabitGoalId`)
     * *before* the server gets the chance to refuse the tracking row with a 402.
     * Without this check, a capped user who taps create leaves an orphaned goal
     * behind every time (#2922). The fetch is fresh, not cached, because the user
     * may have archived a habit or bought the unlock since this screen mounted.
     *
     * Fails open. If the fetch fails or comes back empty, the request goes ahead
     * and the server, which is still the authority, answers with the 402 that
     * `handlePossiblePaywall` handles. A client check that could block someone the
     * server would allow is worse than an orphaned goal.
     *
     * Skipped for a habit the user already tracks: a pact on it takes no slot, and there is no
     * goal to orphan. The server decides, and answers 402 if the habit was archived meanwhile.
     *
     * Skipped on a retry too, once an earlier attempt has created the goal. That attempt may have
     * been saved with only its answer lost, and then the new habit fills the last slot: checking
     * here would show the paywall for a pact that exists. The server returns the first pact.
     *
     * Returns true when the caller may proceed.
     */
    confirmHabitCapacity = async (): Promise<boolean> => {
        if (this.getExistingHabit() || this.resolvedGoal?.selectionKey === this.getGoalSelectionKey()) {
            return true;
        }

        let eligibility: any;
        try {
            eligibility = await this.props.getUserHabitEligibility();
        } catch {
            return true;
        }

        if (eligibility?.isAtHabitLimit !== true) {
            return true;
        }

        if (isHabitCapPaywallAvailable()) {
            this.openHabitCapOffer(eligibility);
        } else {
            Toast.show({
                type: 'info',
                text1: this.getHabitLimitTitle(eligibility),
                text2: this.getHabitLimitBody(eligibility),
            });
        }

        return false;
    };

    getHabitLimitTitle = (eligibility: any = this.props.habits.userHabitEligibility): string => this.translate(
        this.isAtStartWindowCap(eligibility) ? 'pages.upgrade.startLimitTitle' : 'pages.upgrade.limitTitle',
    );

    /**
     * The notice body. Accepts the eligibility payload, or a bare limit for the
     * callers that predate the start window.
     */
    getHabitLimitBody = (eligibility?: any): string => {
        if (this.isAtStartWindowCap(eligibility)) {
            const { habitStartLimit, habitStartWindowDays } = eligibility;

            if (!isStorePlatform() && habitStartLimit && habitStartWindowDays) {
                return this.translate('pages.upgrade.startLimitSubtitleNoStore', {
                    limit: habitStartLimit, days: habitStartWindowDays,
                });
            }

            return typeof habitStartLimit === 'number' && typeof habitStartWindowDays === 'number'
                ? this.translate('pages.pacts.wizard.habitStartLimitBody', {
                    limit: habitStartLimit, days: habitStartWindowDays,
                })
                : this.translate('pages.pacts.wizard.habitStartLimitBodyGeneric');
        }

        const limit = typeof eligibility === 'number' ? eligibility : eligibility?.habitLimit;

        return typeof limit === 'number'
            ? this.translate('pages.pacts.wizard.habitLimitBody', { limit })
            : this.translate('pages.pacts.wizard.habitLimitBodyGeneric');
    };

    /**
     * "Track this on my own" — creates the habit goal and starts tracking it
     * with no pact attached. The server can refuse it two ways: 403 while the
     * user is short of the invite threshold, and 402 at the free-tier habit
     * cap, which routes to the paywall like the pact path does.
     */
    handleStartSolo = async () => {
        const { navigation, startUserHabit } = this.props;

        this.setState({ isStartingSolo: true });

        try {
            if (!(await this.confirmHabitCapacity())) {
                return;
            }

            const habitGoalId = await this.resolveHabitGoalId();

            if (!habitGoalId) {
                throw new Error('missing habitGoalId');
            }

            await startUserHabit({ habitGoalId });

            // Solo tracking is activation too. Without this event a user who
            // unlocks solo mode and starts tracking reads as never activated,
            // which understates exactly the outcome the solo unlock exists to
            // produce. Kept distinct from habit_pact_create because the pact is
            // the thing paid acquisition is judged on.
            logAppEvent('habit_solo_start', {
                userId: this.props.user?.details?.id,
            });

            // The first session's first habit goes straight to its first check-in: the win comes
            // before the ask for a friend (#3010). `replace` so back from there does not land on a
            // wizard that has already done its job.
            if (this.isFirstSession()) {
                const { habitName, habitEmoji } = this.getSelectedHabitDisplay();
                navigation.replace('FirstCheckin', { habitGoalId, habitName, habitEmoji });
                return;
            }

            Toast.show({
                type: 'success',
                text1: this.translate('pages.pacts.wizard.soloSuccess'),
            });

            navigation.navigate('HabitsDashboard');
        } catch (err: any) {
            if (!this.handlePossibleSoloLock(err) && !this.handlePossiblePaywall(err)) {
                Toast.show({
                    type: 'error',
                    text1: this.translate('pages.pacts.wizard.soloError'),
                });
            }
        } finally {
            this.setState({ isStartingSolo: false });
        }
    };

    handleSend = async () => {
        const { bulkInvitePact, navigation } = this.props;
        const { selectedPartnerIds } = this.state;
        const isOpenPact = this.isOpenPactChosen();

        this.setState({ isSending: true });

        try {
            if (!(await this.confirmHabitCapacity())) {
                return;
            }

            const habitGoalId = await this.resolveHabitGoalId();

            if (!habitGoalId) throw new Error('missing habitGoalId');

            // Single bulk-invite request: one pact + N pending member invites.
            // Replaces the prior Promise.all loop over createPact, which had
            // partial-failure exposure (some pacts created, others not).
            await bulkInvitePact({
                habitGoalId,
                partnerUserIds: selectedPartnerIds,
                pactType: 'accountability',
                durationDays: DEFAULT_PACT_DURATION_DAYS,
                ...(isOpenPact ? { isOpen: true } : {}),
            });

            // THE activation event. `_rule_app_activation` in
            // scripts/google-ads judges the whole PRODUCT question on the rate
            // of this against profile_create_start; until it existed the
            // analyzer fell back to connection_invites_sent, which is a
            // strictly weaker claim (an invite is not a pact).
            //
            // Fired after bulkInvitePact resolves, never before: the server
            // refuses this with a 402 at the free-tier habit cap, and counting
            // an attempt as an activation would report the paywall as success.
            logAppEvent('habit_pact_create', {
                userId: this.props.user?.details?.id,
                partnerCount: selectedPartnerIds.length,
                pactType: 'accountability',
                isOpen: isOpenPact,
            });

            // Separate from the pact because the solo-tracking unlock counts
            // distinct people invited, not pacts created — one bulk invite can
            // move that counter by several.
            logAppEvent('habit_invite_sent', {
                userId: this.props.user?.details?.id,
                partnerCount: selectedPartnerIds.length,
            });

            const successKey = selectedPartnerIds.length > 1
                ? 'pages.pacts.wizard.sendMultipleSuccess'
                : 'pages.pacts.wizard.sendSuccess';
            Toast.show({
                type: 'success',
                text1: this.translate(successKey, { count: selectedPartnerIds.length }),
            });

            permissions.requestIfAppropriate('notifications', { trigger: 'pactCreate' });

            navigation.navigate('HabitsDashboard');
        } catch (err: any) {
            // A 402 means the free-tier habit cap, not a failure — send the
            // user somewhere they can do something about it.
            if (!this.handlePossiblePaywall(err)) {
                Toast.show({
                    type: 'error',
                    text1: this.translate('pages.pacts.wizard.sendingError'),
                });
            }
        } finally {
            this.setState({ isSending: false });
        }
    };

    /**
     * An open pact with nobody invited: `POST /habits/pacts` with no partner and `isOpen`, which
     * the server lists for people on the same habit to ask to join. Navigates to the new pact,
     * where its join requests are answered.
     */
    handlePostOpenPact = async () => {
        const { createPact, navigation } = this.props;

        this.setState({ isSending: true });

        try {
            if (!(await this.confirmHabitCapacity())) {
                return;
            }

            const habitGoalId = await this.resolveHabitGoalId();

            if (!habitGoalId) throw new Error('missing habitGoalId');

            const pact = await createPact({
                habitGoalId,
                pactType: 'accountability',
                durationDays: DEFAULT_PACT_DURATION_DAYS,
                isOpen: true,
            });

            // Same activation event as an invited pact (see handleSend), told apart by
            // partnerCount 0 and isOpen.
            logAppEvent('habit_pact_create', {
                userId: this.props.user?.details?.id,
                partnerCount: 0,
                pactType: 'accountability',
                isOpen: true,
            });

            Toast.show({
                type: 'success',
                text1: this.translate('pages.pacts.openPact.postedToast'),
                text2: this.translate('pages.pacts.openPact.postedToastHint'),
            });

            permissions.requestIfAppropriate('notifications', { trigger: 'pactCreate' });

            if (pact?.id) {
                navigation.replace('PactDetail', { pactId: pact.id });
            } else {
                navigation.navigate('HabitsDashboard');
            }
        } catch (err: any) {
            if (!this.handlePossiblePaywall(err)) {
                Toast.show({
                    type: 'error',
                    text1: this.translate('pages.pacts.openPact.postError'),
                });
            }
        } finally {
            this.setState({ isSending: false });
        }
    };

    /**
     * The running pact this user already hosts on the habit the wizard was opened on, if any. A
     * link shared from there belongs to that pact; a second one would split the habit in two.
     */
    getHostedPactOnExistingHabit = (): IPact | undefined => {
        const habitGoalId = this.getExistingHabit()?.habitGoalId;
        const currentUserId = this.props.user?.details?.id;
        if (!habitGoalId || !currentUserId) {
            return undefined;
        }
        const { pacts, activePacts } = this.props.habits;

        return [...(activePacts || []), ...(pacts || [])].find((pact) => pact.habitGoalId === habitGoalId
            && pact.creatorUserId === currentUserId
            && (pact.status === 'active' || pact.status === 'pending')
            && !isPactRenewable(pact));
    };

    /** Creates the pact a link will lead to. Resolves undefined when the user was sent elsewhere. */
    createPactForLink = async (): Promise<string | undefined> => {
        const { createPact } = this.props;
        const existingHabit = this.getExistingHabit();

        if (!(await this.confirmHabitCapacity())) {
            return undefined;
        }

        const habitGoalId = await this.resolveHabitGoalId();

        if (!habitGoalId) throw new Error('missing habitGoalId');

        try {
            const pact = await createPact({
                habitGoalId,
                pactType: 'accountability',
                durationDays: DEFAULT_PACT_DURATION_DAYS,
            });

            if (!pact?.id) throw new Error('missing pactId');

            // Same activation event as every other pact the wizard creates, told apart by `via`.
            logAppEvent('habit_pact_create', {
                userId: this.props.user?.details?.id,
                partnerCount: 0,
                pactType: 'accountability',
                via: 'link',
            });

            return pact.id;
        } catch (err: any) {
            // The server lets a pact on a tracked habit through the cap, so this is a habit
            // archived since the wizard opened, or a server older than that rule. Their own invite
            // link still brings the friend in, and keeps a first solo habit (#3267), so it beats a
            // paywall here.
            if (existingHabit && readApiError(err).status === 402) {
                this.onShareLink();
                return undefined;
            }
            throw err;
        }
    };

    /**
     * "Invite with a link": creates the pact, then shares the link that puts the first friend to
     * open it into that pact (#3009). Lands on the pact whatever happens to the share, because the
     * pact exists by then and is where the link is shared again.
     */
    handleCreateLinkPact = async () => {
        const { navigation, user } = this.props;

        this.setState({ isSending: true });

        try {
            const pactId = this.getHostedPactOnExistingHabit()?.id || await this.createPactForLink();

            if (!pactId) {
                return;
            }

            try {
                const isShared = await sharePactLink({
                    pactId,
                    habitName: this.getSelectedHabitDisplay().habitName,
                    locale: user.settings?.locale || 'en-us',
                    translate: this.translate,
                });

                if (isShared) {
                    logAppEvent('habit_invite_sent', {
                        userId: user?.details?.id,
                        partnerCount: 1,
                        via: 'link',
                    });
                }

                Toast.show({
                    type: 'success',
                    text1: this.translate('pages.pacts.linkInvite.readyToast'),
                    text2: this.translate('pages.pacts.linkInvite.readyToastHint'),
                });
            } catch {
                Toast.show({
                    type: 'error',
                    text1: this.translate('pages.pacts.linkInvite.linkError'),
                    text2: this.translate('pages.pacts.linkInvite.linkErrorHint'),
                });
            }

            // The link counts toward the solo unlock as soon as the server has made it.
            Promise.resolve(this.props.getUserHabitEligibility()).catch(() => {});
            permissions.requestIfAppropriate('notifications', { trigger: 'pactCreate' });
            navigation.replace('PactDetail', { pactId });
        } catch (err: any) {
            if (!this.handlePossiblePaywall(err)) {
                Toast.show({
                    type: 'error',
                    text1: this.translate('pages.pacts.linkInvite.createError'),
                });
            }
        } finally {
            this.setState({ isSending: false });
        }
    };

    /**
     * "Find me a pact buddy": `POST /habits/pacts/buddies`. Either someone was already waiting on
     * this habit and the user is now in their pact (`matched`), or nobody was and the user waits in
     * a pact of their own for the next person (`searching`). Both land on the pact.
     */
    handleFindPactBuddy = async () => {
        const { navigation } = this.props;

        this.setState({ isSending: true });

        try {
            if (!(await this.confirmHabitCapacity())) {
                return;
            }

            const habitGoalId = await this.resolveHabitGoalId();

            if (!habitGoalId) throw new Error('missing habitGoalId');

            const { data } = await PactsService.findPactBuddy({
                habitGoalId,
                pactType: 'accountability',
                durationDays: DEFAULT_PACT_DURATION_DAYS,
            });
            const isMatched = data?.status === 'matched';

            // Same activation event as every other pact the wizard creates, told apart by `buddy`.
            logAppEvent('habit_pact_create', {
                userId: this.props.user?.details?.id,
                partnerCount: isMatched ? 1 : 0,
                pactType: 'accountability',
                buddy: isMatched ? 'matched' : 'searching',
            });

            if (isMatched) {
                Toast.show({
                    type: 'success',
                    text1: this.translate('pages.pacts.buddy.matchedToast', { userName: data?.buddy?.userName || '' }),
                    text2: this.translate('pages.pacts.buddy.matchedToastHint'),
                });
            } else {
                Toast.show({
                    type: 'success',
                    text1: this.translate('pages.pacts.buddy.searchingToast'),
                    text2: this.translate('pages.pacts.buddy.searchingToastHint'),
                });
            }

            permissions.requestIfAppropriate('notifications', { trigger: 'pactCreate' });

            if (data?.pact?.id) {
                navigation.replace('PactDetail', { pactId: data.pact.id });
            } else {
                navigation.navigate('HabitsDashboard');
            }
        } catch (err: any) {
            if (!this.handlePossiblePaywall(err)) {
                // A 409 is either a busy slot (asking again is safe) or `reason: 'unavailable'`: the
                // person waiting on this habit cannot be paired with this user, and a retry gets the
                // same answer for as long as they wait — so point at the other routes instead.
                const { status, body } = readApiError(err);
                let errorKey = 'pages.pacts.buddy.findError';
                if (status === 409) {
                    errorKey = body?.reason === 'unavailable'
                        ? 'pages.pacts.buddy.unavailableError'
                        : 'pages.pacts.buddy.busyError';
                }
                Toast.show({
                    type: 'error',
                    text1: this.translate(errorKey),
                });
            }
        } finally {
            this.setState({ isSending: false });
        }
    };

    /**
     * The savings target block — amount, and who the target belongs to.
     *
     * Only rendered once the composed habit is actually a savings goal, so an ordinary
     * habit's create flow is unchanged.
     *
     * The scope choice is the one control here that changes behaviour rather than
     * display: it decides whether the pact finishes when *each* member reaches the
     * number or when the group reaches it between them, and those complete on very
     * different days. It is therefore two labelled options with explanatory copy rather
     * than a bare switch — the wording is what makes the choice meaningful.
     */
    renderSavingsTarget = () => {
        const { savingsTargetText, savingsTargetScope } = this.state;

        if (!this.getIsSavingsSelection()) {
            return null;
        }

        const scopeOptions: { value: SavingsTargetScope; labelKey: string; hintKey: string }[] = [
            {
                value: SavingsTargetScopes.PER_MEMBER,
                labelKey: 'pages.pacts.wizard.savingsScopePerMemberLabel',
                hintKey: 'pages.pacts.wizard.savingsScopePerMemberHint',
            },
            {
                value: SavingsTargetScopes.GROUP,
                labelKey: 'pages.pacts.wizard.savingsScopeGroupLabel',
                hintKey: 'pages.pacts.wizard.savingsScopeGroupHint',
            },
        ];

        return (
            <View style={this.themeHabits.styles.cadenceSection}>
                <Text style={[this.themeHabits.styles.cadenceSectionLabel, { marginTop: 8 }]}>
                    {this.translate('pages.pacts.wizard.savingsSectionTitle')}
                </Text>
                <View style={{ marginHorizontal: -10 }}>
                    <SavingsAmountInput
                        value={savingsTargetText}
                        onChangeText={(text) => this.setState({ savingsTargetText: text })}
                        onValueChange={(amount) => this.setState({ savingsTargetAmount: amount })}
                        currencyCode={this.getSavingsCurrencyCode()}
                        label={this.translate('pages.pacts.wizard.savingsTargetLabel')}
                        hint={this.translate('pages.pacts.wizard.savingsTargetHint')}
                        translate={this.translate}
                        colors={this.theme.colors}
                    />
                </View>
                <View accessibilityRole="radiogroup">
                    {scopeOptions.map((option) => {
                        const isSelected = savingsTargetScope === option.value;

                        return (
                            <Pressable
                                key={option.value}
                                onPress={() => this.setState({ savingsTargetScope: option.value })}
                                accessibilityRole="radio"
                                accessibilityState={{ selected: isSelected }}
                                style={[
                                    this.themeHabits.styles.choiceCard,
                                    isSelected && this.themeHabits.styles.choiceCardSelected,
                                ]}
                            >
                                <View
                                    style={[
                                        this.themeHabits.styles.choiceRadio,
                                        isSelected && this.themeHabits.styles.choiceRadioSelected,
                                    ]}
                                >
                                    {isSelected && <View style={this.themeHabits.styles.choiceRadioDot} />}
                                </View>
                                <View style={{ flex: 1 }}>
                                    <Text
                                        style={[
                                            this.themeHabits.styles.choiceCardLabel,
                                            isSelected && this.themeHabits.styles.cadenceOptionTextSelected,
                                        ]}
                                    >
                                        {this.translate(option.labelKey)}
                                    </Text>
                                    <Text style={this.themeHabits.styles.habitCardSubtitle}>
                                        {this.translate(option.hintKey)}
                                    </Text>
                                </View>
                            </Pressable>
                        );
                    })}
                </View>
            </View>
        );
    };

    /**
     * The free-tier cap, stated before the user builds a habit they cannot start
     * (#2922). Shown on the pick view, before any work is put in, and again on the review,
     * right above the create button. It offers two ways out side by side.
     * Archiving comes first because it is free and loses nothing: check-ins,
     * streaks and journal entries all stay. The upgrade button only shows when
     * the paywall route is registered and this platform can sell something there.
     *
     * Not shown for a habit the user already tracks, which takes no slot.
     *
     * This notice does not block anything. The create button still works, and
     * `confirmHabitCapacity` re-checks with a fresh fetch at that point, so a
     * stale cache (say, a habit archived since mount) cannot lock the user out.
     */
    renderHabitLimitNotice = () => {
        if (this.getExistingHabit() || !this.isAtHabitCap()) {
            return null;
        }

        const eligibility = this.props.habits.userHabitEligibility;
        // Archiving frees a slot; it does nothing for a spent start window.
        const canArchiveToMakeRoom = !this.isAtStartWindowCap(eligibility);

        return (
            <View
                style={[
                    this.themeHabits.styles.habitCardContainer,
                    { borderWidth: 1, borderColor: this.theme.colors.primary3 },
                ]}
                accessibilityRole="alert"
            >
                <Text style={this.themeHabits.styles.habitCardTitle}>
                    {this.getHabitLimitTitle(eligibility)}
                </Text>
                <Text style={[this.themeHabits.styles.habitCardSubtitle, { marginTop: 4 }]}>
                    {this.getHabitLimitBody(eligibility)}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 }}>
                    {canArchiveToMakeRoom && (
                        <Pressable
                            onPress={this.openArchiveHabits}
                            accessibilityRole="button"
                            style={{ paddingVertical: 8, paddingRight: 16 }}
                        >
                            <Text style={this.themeButtons.styles.btnTitleBlack}>
                                {this.translate('pages.pacts.wizard.habitLimitArchive')}
                            </Text>
                        </Pressable>
                    )}
                    {isHabitCapPaywallAvailable() && isStorePlatform() && (
                        <Pressable
                            onPress={() => this.openHabitCapOffer()}
                            accessibilityRole="button"
                            style={{ paddingVertical: 8 }}
                        >
                            <Text style={this.themeButtons.styles.btnTitleBlack}>
                                {this.translate('pages.pacts.wizard.habitLimitUpgrade')}
                            </Text>
                        </Pressable>
                    )}
                </View>
            </View>
        );
    };

    /** A template, or the "Create your own" entry, as a row on the pick view. */
    renderPickRow = ({
        key, emoji, title, subtitle, isSelected, onPress, accessibilityHint,
    }: {
        key: string;
        emoji: string;
        title: string;
        subtitle?: string;
        isSelected: boolean;
        onPress: () => void;
        accessibilityHint?: string;
    }) => (
        <Pressable
            key={key}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected }}
            accessibilityHint={accessibilityHint}
            style={[
                this.themeHabits.styles.habitCardContainer,
                isSelected && this.themeHabits.styles.habitPickRowSelected,
            ]}
        >
            <View style={[this.themeHabits.styles.habitCardHeader, { marginBottom: 0 }]}>
                <View style={this.themeHabits.styles.habitCardEmojiContainer}>
                    <Text style={this.themeHabits.styles.habitCardEmojiContained}>{emoji}</Text>
                </View>
                <View style={this.themeHabits.styles.habitCardTitleContainer}>
                    <Text style={this.themeHabits.styles.habitCardTitle}>{title}</Text>
                    {!!subtitle && (
                        <Text style={this.themeHabits.styles.habitCardSubtitle}>{subtitle}</Text>
                    )}
                </View>
                {/* A chevron rather than a checkmark: the row opens the next view, it does not toggle. */}
                <Text style={this.themeHabits.styles.habitPickRowChevron}>{'›'}</Text>
            </View>
        </Pressable>
    );

    /**
     * What the habit is — nothing else. Every setting lives on the configure view,
     * which a tap on any row opens, so there is no longer a form below the fold for
     * the user to scroll past without noticing.
     */
    renderPickStep = () => {
        const { habits } = this.props;
        const {
            selectedTemplateId, isCustomHabit, customHabitName, isLoadingTemplates, templateCategory,
        } = this.state;
        const templates = habits.templates || [];
        const showCategories = templates.length > MIN_TEMPLATES_FOR_CATEGORIES;
        const categories = showCategories ? getTemplateCategories(templates) : [];
        // A category can vanish between renders (templates refetched); fall back to Popular
        // rather than an empty list.
        const activeCategory = categories.includes(templateCategory) ? templateCategory : POPULAR_CATEGORY;
        const visibleTemplates = showCategories ? getTemplatesForCategory(templates, activeCategory) : templates;
        const customDraftName = customHabitName.trim();
        const customizeHint = this.translate('pages.pacts.wizard.pickRowHint');

        return (
            <View>
                <Text style={[this.themeHabits.styles.dashboardSubtitle, { paddingHorizontal: 20 }]}>
                    {this.translate('pages.pacts.wizard.step1Subtitle')}
                </Text>
                {/* Says up front that a friend comes next, so the partner step is the plan rather
                    than a wall met after the user has already invested in a habit. Omitted where
                    that step will be skipped. */}
                {getNextStep('configure', this.getWizardContext()) === 'partners' && (
                    <Text style={[this.themeHabits.styles.habitCardSubtitle, { paddingHorizontal: 20, marginTop: 4 }]}>
                        {this.translate('pages.pacts.wizard.nextInviteHint')}
                    </Text>
                )}

                {this.renderHabitLimitNotice()}

                {isLoadingTemplates && (
                    <View style={{ padding: 20, alignItems: 'center' }}>
                        <ActivityIndicator />
                    </View>
                )}

                {!isLoadingTemplates && templates.length === 0 && (
                    <Text style={[this.themeHabits.styles.streakMilestoneText, { padding: 20 }]}>
                        {this.translate('pages.pacts.wizard.templatesEmpty')}
                    </Text>
                )}

                {showCategories && (
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={this.themeHabits.styles.templateCategoryRow}
                        accessibilityRole="tablist"
                    >
                        {categories.map((category) => {
                            const isActive = category === activeCategory;
                            return (
                                <Pressable
                                    key={category}
                                    accessibilityRole="tab"
                                    accessibilityState={{ selected: isActive }}
                                    onPress={() => this.setState({ templateCategory: category })}
                                    style={[
                                        this.themeHabits.styles.templateCategoryChip,
                                        isActive && this.themeHabits.styles.templateCategoryChipSelected,
                                    ]}
                                >
                                    <Text
                                        style={[
                                            this.themeHabits.styles.templateCategoryChipText,
                                            isActive && this.themeHabits.styles.templateCategoryChipTextSelected,
                                        ]}
                                    >
                                        {getTemplateCategoryLabel(category, this.translate)}
                                    </Text>
                                </Pressable>
                            );
                        })}
                    </ScrollView>
                )}

                {visibleTemplates.map((t: IHabitGoal) => {
                    const { name, description } = localizeTemplate(t, this.translate);
                    return this.renderPickRow({
                        key: t.id,
                        emoji: t.emoji || this.translate('pages.pacts.wizard.habitDefaultEmoji'),
                        title: name,
                        subtitle: description,
                        isSelected: !isCustomHabit && selectedTemplateId === t.id,
                        onPress: () => this.selectTemplate(t.id),
                        accessibilityHint: customizeHint,
                    });
                })}

                {!isLoadingTemplates && (
                    <>
                        <Text style={[this.themeHabits.styles.cadenceSectionLabel, { paddingHorizontal: 20, marginTop: 16 }]}>
                            {this.translate('pages.pacts.wizard.customHabitLabel')}
                        </Text>
                        {this.renderPickRow({
                            key: 'custom',
                            emoji: '✏️',
                            // A name typed earlier is shown back, so the row reads as "your draft"
                            // rather than as a fresh start that would discard it.
                            title: isCustomHabit && customDraftName
                                ? customDraftName
                                : this.translate('pages.pacts.wizard.customHabitRowTitle'),
                            subtitle: this.translate('pages.pacts.wizard.customHabitRowSubtitle'),
                            isSelected: isCustomHabit,
                            onPress: this.startCustomHabit,
                            accessibilityHint: customizeHint,
                        })}
                    </>
                )}
            </View>
        );
    };

    /**
     * The habit chosen on the pick view, at the top of the configure view: the
     * template's card with a way back to change it, or the name field for a custom
     * habit.
     */
    renderConfigureHabitCard = () => {
        const { habits } = this.props;
        const { selectedTemplateId, customHabitName, isSavingsHabit } = this.state;
        const template = selectedTemplateId
            ? habits.templates?.find((t) => t.id === selectedTemplateId)
            : undefined;

        if (template) {
            const { name, description } = localizeTemplate(template, this.translate);

            return (
                <View style={this.themeHabits.styles.habitCardContainer}>
                    <View style={[this.themeHabits.styles.habitCardHeader, { marginBottom: 0 }]}>
                        <View style={this.themeHabits.styles.habitCardEmojiContainer}>
                            <Text style={this.themeHabits.styles.habitCardEmojiContained}>
                                {template.emoji || this.translate('pages.pacts.wizard.habitDefaultEmoji')}
                            </Text>
                        </View>
                        <View style={this.themeHabits.styles.habitCardTitleContainer}>
                            <Text style={this.themeHabits.styles.habitCardTitle}>{name}</Text>
                            {!!description && (
                                <Text style={this.themeHabits.styles.habitCardSubtitle}>{description}</Text>
                            )}
                        </View>
                        <Pressable
                            onPress={this.handleBack}
                            accessibilityRole="button"
                            accessibilityLabel={this.translate('pages.pacts.wizard.changeHabitAccessibility')}
                            style={this.themeHabits.styles.cadenceRowEditButton}
                        >
                            <Text style={this.themeHabits.styles.cadenceRowEditText}>
                                {this.translate('pages.pacts.wizard.changeHabit')}
                            </Text>
                        </Pressable>
                    </View>
                </View>
            );
        }

        return (
            <View style={this.themeHabits.styles.cadenceSection}>
                <Text style={this.themeHabits.styles.cadenceSectionLabel}>
                    {this.translate('pages.pacts.wizard.customHabitNameLabel')}
                </Text>
                <TextInput
                    value={customHabitName}
                    onChangeText={this.setCustomName}
                    placeholder={this.translate('pages.pacts.wizard.customHabitNamePlaceholder')}
                    // Opening "Create your own" is a request to type, so the keyboard comes
                    // with it — but not when returning to a name already written.
                    autoFocus={!customHabitName}
                    returnKeyType="done"
                    maxLength={100}
                    accessibilityLabel={this.translate('pages.pacts.wizard.customHabitNameLabel')}
                    style={this.themeHabits.styles.wizardTextInput}
                    placeholderTextColor={this.theme.colors.textGray}
                />
                {/*
                  * Offered only on the custom path. A template already declares its own
                  * `goalType`, and letting the toggle override it would let a user turn
                  * "Read 20 pages" into a savings habit by accident.
                  */}
                <Pressable
                    onPress={() => this.setState({ isSavingsHabit: !isSavingsHabit })}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: isSavingsHabit }}
                    style={[
                        this.themeHabits.styles.choiceCard,
                        { alignItems: 'center', marginTop: 12 },
                        isSavingsHabit && this.themeHabits.styles.choiceCardSelected,
                    ]}
                >
                    <Text style={[this.themeHabits.styles.choiceCardLabel, { flex: 1 }]}>
                        {this.translate('pages.pacts.wizard.savingsToggleLabel')}
                    </Text>
                    {/* The whole row is the control for screen readers; the switch is its visual. */}
                    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                        <Switch
                            value={isSavingsHabit}
                            onValueChange={(value) => this.setState({ isSavingsHabit: value })}
                            color={this.theme.colors.brand}
                        />
                    </View>
                </Pressable>
            </View>
        );
    };

    /**
     * Everything that makes the habit the user's own, on a view of its own. Opened
     * with the template's defaults already filled in, so the common case is a glance
     * and Next — but the choices are the first thing on the screen rather than
     * something discovered by scrolling past the template list.
     */
    renderConfigureStep = () => {
        const { cadence } = this.state;

        return (
            <View>
                <Text style={[this.themeHabits.styles.dashboardSubtitle, { paddingHorizontal: 20 }]}>
                    {this.translate(this.state.isCustomHabit
                        ? 'pages.pacts.wizard.configureSubtitleCustom'
                        : 'pages.pacts.wizard.configureSubtitle')}
                </Text>

                {this.renderConfigureHabitCard()}

                <CadencePicker
                    value={cadence}
                    onChange={this.setCadence}
                    themeHabits={this.themeHabits}
                    translate={this.translate}
                />

                {this.renderSavingsTarget()}

                {!this.getIsSavingsSelection() && (
                    <AmountTrackingPicker
                        value={this.state.amountTracking}
                        onChange={(amountTracking) => this.setState({ amountTracking })}
                        themeHabits={this.themeHabits}
                        translate={this.translate}
                        showUnitError={this.state.showAmountUnitError}
                    />
                )}
            </View>
        );
    };

    renderPartnerRow = (partner: IConnectionDetails, isFriend: boolean) => {
        const partnerId = partner.id;
        if (!partnerId) return null;
        const isSelected = this.state.selectedPartnerIds.includes(partnerId);
        return (
            <Pressable
                key={partnerId}
                onPress={() => this.togglePartner(partnerId, partner)}
                style={[
                    this.themeHabits.styles.habitCardContainer,
                    { flexDirection: 'row', alignItems: 'center' },
                    isSelected && { borderWidth: 2, borderColor: this.theme.colors.primary3 },
                ]}
            >
                <View style={this.themeHabits.styles.pactPartnerAvatar}>
                    <Text>{(partner.firstName?.[0] || partner.userName?.[0] || '?').toUpperCase()}</Text>
                </View>
                <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={this.themeHabits.styles.pactPartnerName}>
                        {partnerDisplayName(partner, this.translate('pages.pacts.partnerFallback'))}
                    </Text>
                    {isFriend && (
                        <Text style={this.themeHabits.styles.habitCardSubtitle}>
                            {this.translate('pages.pacts.wizard.friendBadge')}
                        </Text>
                    )}
                </View>
                {isSelected && <Text style={{ fontSize: 20 }}>{'✅'}</Text>}
            </Pressable>
        );
    };

    /**
     * The solo branch at the foot of the partner step: an unlocked shortcut, or
     * the progress that gets the user there.
     */
    renderSoloSection = (isStartingSolo: boolean) => {
        const { isUnlocked, hasProgress, invitedCount, requiredCount, remaining } = this.getSoloProgress();

        if (!isUnlocked) {
            // Nothing to promise without counts — say nothing rather than
            // dangling a feature with no stated price.
            if (!hasProgress) {
                return null;
            }

            return (
                <View style={{ paddingHorizontal: 20, marginTop: 8, paddingBottom: 16 }}>
                    <Text style={[this.themeHabits.styles.habitCardSubtitle, { textAlign: 'center', fontWeight: '600' }]}>
                        {this.translate('pages.pacts.wizard.soloLockedTitle', { remaining })}
                    </Text>
                    <Text style={[this.themeHabits.styles.streakMilestoneText, { textAlign: 'center', marginTop: 4 }]}>
                        {this.translate('pages.pacts.wizard.soloLockedProgress', {
                            invited: invitedCount,
                            required: requiredCount,
                        })}
                    </Text>
                </View>
            );
        }

        return (
            <View style={{ paddingHorizontal: 20, marginTop: 8, paddingBottom: 16 }}>
                <Text style={[this.themeHabits.styles.habitCardSubtitle, { textAlign: 'center' }]}>
                    {this.translate('pages.pacts.wizard.soloHint')}
                </Text>
                <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: isStartingSolo }}
                    disabled={isStartingSolo}
                    onPress={this.handleStartSolo}
                    style={{ marginTop: 8, paddingVertical: 12, opacity: isStartingSolo ? 0.6 : 1 }}
                >
                    <Text style={[this.themeButtons.styles.btnTitleBlack, { textAlign: 'center' }]}>
                        {isStartingSolo
                            ? this.translate('pages.pacts.wizard.soloStarting')
                            : this.translate('pages.pacts.wizard.soloCta')}
                    </Text>
                </Pressable>
            </View>
        );
    };

    /** The link route on the partner step, first: a friend beats a stranger, on the app or not. */
    renderShareLinkOption = () => (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={this.translate('pages.pacts.linkInvite.wizardOptionTitle')}
            accessibilityHint={this.translate('pages.pacts.linkInvite.wizardOptionHint')}
            onPress={this.chooseShareLink}
            style={({ pressed }) => [
                this.themeHabits.styles.habitCardContainer,
                { flexDirection: 'row', alignItems: 'center' },
                pressed && this.themeHabits.styles.pactPressedSurface,
            ]}
        >
            <MaterialIcon name="link" size={24} color={this.themeHabits.colors.brand} />
            <View style={{ flex: 1, marginLeft: 12, marginRight: 8 }}>
                <Text style={this.themeHabits.styles.pactPartnerName}>
                    {this.translate('pages.pacts.linkInvite.wizardOptionTitle')}
                </Text>
                <Text style={this.themeHabits.styles.habitCardSubtitle}>
                    {this.translate('pages.pacts.linkInvite.wizardOptionHint')}
                </Text>
            </View>
            <MaterialIcon
                name="chevron-right"
                size={24}
                color={this.themeHabits.colors.primary3}
            />
        </Pressable>
    );

    /**
     * The open-pact route on the partner step, near the top so it is seen before the list: for
     * someone with nobody to invite, it is the way to find a partner at all.
     */
    renderPostOpenPactOption = () => {
        if (!this.state.isOpenPactSupported) {
            return null;
        }

        // Below the pact-buddy row it reads as the second of two answers to "no one to invite?";
        // on an existing habit that row is not offered, so it asks the question itself.
        const titleKey = this.getExistingHabit()
            ? 'pages.pacts.openPact.wizardOptionTitle'
            : 'pages.pacts.openPact.wizardOptionTitleAfterBuddy';

        return (
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={this.translate(titleKey)}
                accessibilityHint={this.translate('pages.pacts.openPact.wizardOptionHint')}
                onPress={this.choosePostOpenPact}
                style={({ pressed }) => [
                    this.themeHabits.styles.habitCardContainer,
                    { flexDirection: 'row', alignItems: 'center' },
                    pressed && this.themeHabits.styles.pactPressedSurface,
                ]}
            >
                <Text style={{ fontSize: 24 }}>{'🌍'}</Text>
                <View style={{ flex: 1, marginLeft: 12, marginRight: 8 }}>
                    <Text style={this.themeHabits.styles.pactPartnerName}>
                        {this.translate(titleKey)}
                    </Text>
                    <Text style={this.themeHabits.styles.habitCardSubtitle}>
                        {this.translate('pages.pacts.openPact.wizardOptionHint')}
                    </Text>
                </View>
                <MaterialIcon
                    name="chevron-right"
                    size={24}
                    color={this.themeHabits.colors.primary3}
                />
            </Pressable>
        );
    };

    /**
     * The pact-buddy route on the partner step, above the open-pact row: it asks nothing of the user
     * beyond the tap, where an open pact waits for strangers to ask and for the user to answer them.
     * Not offered on a habit the user already tracks — they are in a pact on it, which the server
     * refuses to pair.
     */
    renderFindPactBuddyOption = () => {
        if (this.getExistingHabit()) {
            return null;
        }

        return (
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={this.translate('pages.pacts.buddy.wizardOptionTitle')}
                accessibilityHint={this.translate('pages.pacts.buddy.wizardOptionHint')}
                onPress={this.chooseFindPactBuddy}
                style={({ pressed }) => [
                    this.themeHabits.styles.habitCardContainer,
                    { flexDirection: 'row', alignItems: 'center' },
                    pressed && this.themeHabits.styles.pactPressedSurface,
                ]}
            >
                <HabitGlyph name="handshake" size={22} color={this.themeHabits.colors.brand} />
                <View style={{ flex: 1, marginLeft: 12, marginRight: 8 }}>
                    <Text style={this.themeHabits.styles.pactPartnerName}>
                        {this.translate('pages.pacts.buddy.wizardOptionTitle')}
                    </Text>
                    <Text style={this.themeHabits.styles.habitCardSubtitle}>
                        {this.translate('pages.pacts.buddy.wizardOptionHint')}
                    </Text>
                </View>
                <MaterialIcon
                    name="chevron-right"
                    size={24}
                    color={this.themeHabits.colors.primary3}
                />
            </Pressable>
        );
    };

    renderStep2 = () => {
        const { user, userConnections } = this.props;
        const {
            selectedPartnerIds, searchQuery, isSearching, isStartingSolo,
        } = this.state;
        const currentUserId = user.details?.id || '';
        const friends: IConnectionDetails[] = getPactConnectionPartners(userConnections, currentUserId);
        const friendsById: { [id: string]: IConnectionDetails } = {};
        friends.forEach((f) => { friendsById[f.id] = f; });

        const usersMap = ((this.props.user as any).users || {}) as { [id: string]: IConnectionDetails };
        const searchResults: IConnectionDetails[] = Object.values(usersMap)
            .filter((u) => u?.id && u.id !== currentUserId && !friendsById[u.id]);

        const q = searchQuery.trim().toLowerCase();
        const visibleFriends = q
            ? friends.filter((f) => {
                const haystack = `${f.firstName || ''} ${f.lastName || ''} ${f.userName || ''}`.toLowerCase();
                return haystack.includes(q);
            })
            : friends;

        const contactMatchCount = !q && this.state.contactMatches ? this.state.contactMatches.length : 0;
        const hasAnyResults = visibleFriends.length > 0 || searchResults.length > 0 || contactMatchCount > 0;

        return (
            <View>
                <Text style={[this.themeHabits.styles.dashboardSubtitle, { paddingHorizontal: 20 }]}>
                    {this.translate('pages.pacts.wizard.step2Subtitle')}
                </Text>
                <Text style={[this.themeHabits.styles.streakMilestoneText, { paddingHorizontal: 20, marginTop: 8 }]}>
                    {this.translate('pages.pacts.wizard.multiSelectCounter', { count: selectedPartnerIds.length })}
                </Text>

                {offersNoInviteeRoutes(selectedPartnerIds.length) && this.renderShareLinkOption()}
                {offersNoInviteeRoutes(selectedPartnerIds.length) && this.renderFindPactBuddyOption()}
                {offersNoInviteeRoutes(selectedPartnerIds.length) && this.renderPostOpenPactOption()}

                <View style={{ paddingHorizontal: 20, marginTop: 12 }}>
                    <TextInput
                        value={searchQuery}
                        onChangeText={this.onChangeSearchQuery}
                        placeholder={this.translate('pages.pacts.wizard.searchPeoplePlaceholder')}
                        style={{
                            borderWidth: 1,
                            borderColor: this.theme.colorVariations.textGrayFade || '#ccc',
                            borderRadius: 8,
                            padding: 12,
                            color: this.theme.colors.accentTextBlack,
                        }}
                        placeholderTextColor={this.theme.colors.textGray}
                        autoCorrect={false}
                        autoCapitalize="none"
                    />
                </View>

                {visibleFriends.length > 0 && (
                    <>
                        <Text style={[this.themeHabits.styles.habitCardSubtitle, { paddingHorizontal: 20, marginTop: 16, fontWeight: '600' }]}>
                            {this.translate('pages.pacts.wizard.friendsSectionTitle')}
                        </Text>
                        {visibleFriends.map((p) => this.renderPartnerRow(p, true))}
                    </>
                )}

                {!q && this.renderContactsSection()}

                {(searchResults.length > 0 || isSearching) && (
                    <>
                        <Text style={[this.themeHabits.styles.habitCardSubtitle, { paddingHorizontal: 20, marginTop: 16, fontWeight: '600' }]}>
                            {q
                                ? this.translate('pages.pacts.wizard.searchResultsTitle')
                                : this.translate('pages.pacts.wizard.suggestedTitle')}
                        </Text>
                        {isSearching && (
                            <View style={{ padding: 12, alignItems: 'center' }}>
                                <ActivityIndicator />
                            </View>
                        )}
                        {searchResults.map((p) => this.renderPartnerRow(p, false))}
                    </>
                )}

                {!isSearching && !hasAnyResults && (
                    <View style={[this.themeHabits.styles.emptyStateContainer, { paddingTop: 24 }]}>
                        <HabitGlyph name="handshake" size={32} color={this.themeHabits.colors.brand} />
                        <Text style={this.themeHabits.styles.emptyStateTitle}>
                            {q
                                ? this.translate('pages.pacts.wizard.noPeopleFound')
                                : this.translate('pages.pacts.onboarding.title')}
                        </Text>
                        <Text style={this.themeHabits.styles.emptyStateSubtitle}>
                            {this.translate('pages.pacts.wizard.searchHelp')}
                        </Text>
                    </View>
                )}

                {/*
                  * The referral offer, at the moment of inviting. Until now it showed only on My Habits
                  * and the paywall, so the person picking a partner never saw that bringing three
                  * friends who stick unlocks the app free. Renders nothing when the offer does not
                  * apply (already paid or earned, offer off, read failed).
                  */}
                <View style={{ paddingHorizontal: 20, paddingTop: 16 }}>
                    <ReferralRewardCard
                        navigation={this.props.navigation}
                        themeHabits={this.themeHabits}
                        translate={this.translate as any}
                        source="pact-invite"
                        userId={user.details?.id}
                        variant="inline"
                    />
                </View>

                {/*
                  * Non-default by design: the app is called Friends with Habits,
                  * so the solo route sits below the partner list rather than
                  * alongside it. While locked this is the one place in the flow
                  * that explains what the invites are *for*, so it renders the
                  * progress rather than hiding — a requirement nobody can see is
                  * indistinguishable from a broken screen.
                  */}
                {this.renderSoloSection(isStartingSolo)}
            </View>
        );
    };

    /** The name and emoji of the habit being reviewed or started, as the user saw them. */
    getSelectedHabitDisplay = (): { habitName: string; habitEmoji: string } => {
        const { selectedTemplateId, customHabitName } = this.state;
        const template = selectedTemplateId
            ? this.props.habits.templates?.find((t) => t.id === selectedTemplateId)
            : undefined;

        return {
            habitName: (template && localizeTemplate(template, this.translate).name) || customHabitName.trim(),
            habitEmoji: template?.emoji
                || this.getExistingHabit()?.habitEmoji
                || this.translate('pages.pacts.wizard.habitDefaultEmoji'),
        };
    };

    renderStep3 = () => {
        const { selectedPartnerIds, cadence } = this.state;
        const { habitName, habitEmoji } = this.getSelectedHabitDisplay();
        const partnerCount = selectedPartnerIds.length;
        const isSolo = this.isSoloReview();
        const isOpenOnly = this.isOpenOnlyReview();
        const isBuddy = this.isBuddyReview();
        const isLink = this.getReviewAction() === 'shareLink';
        let subtitleKey = 'pages.pacts.wizard.step3Subtitle';
        let membersKey = 'pages.pacts.wizard.multiSelectCounter';
        if (isLink) {
            subtitleKey = 'pages.pacts.linkInvite.reviewSubtitle';
            membersKey = 'pages.pacts.linkInvite.reviewMembers';
        } else if (isBuddy) {
            subtitleKey = 'pages.pacts.buddy.reviewSubtitle';
            membersKey = 'pages.pacts.buddy.reviewMembers';
        } else if (isOpenOnly) {
            subtitleKey = 'pages.pacts.openPact.reviewSubtitle';
            membersKey = 'pages.pacts.openPact.reviewMembers';
        } else if (isSolo) {
            subtitleKey = 'pages.pacts.wizard.soloReviewSubtitle';
            membersKey = 'pages.pacts.wizard.soloJustYou';
        }
        // The switch, wherever turning it off leaves a way forward: with partners (the invites
        // still go) or with the solo unlock (it becomes a solo habit). A locked user who reached
        // this review from "post an open pact" has no third option, so it stays on and Back is
        // how they change their mind.
        const showOpenPactSwitch = this.state.isOpenPactSupported
            && !isBuddy
            && !isLink
            && (partnerCount > 0 || (this.getSoloProgress().isUnlocked && !this.getExistingHabit()));

        return (
            <View>
                <Text style={[this.themeHabits.styles.dashboardSubtitle, { paddingHorizontal: 20 }]}>
                    {this.translate(subtitleKey)}
                </Text>
                {this.renderHabitLimitNotice()}
                <View style={this.themeHabits.styles.habitCardContainer}>
                    <View style={this.themeHabits.styles.habitCardHeader}>
                        <Text style={this.themeHabits.styles.habitCardEmoji}>{habitEmoji}</Text>
                        <View style={this.themeHabits.styles.habitCardTitleContainer}>
                            <Text style={this.themeHabits.styles.habitCardTitle}>{habitName}</Text>
                            <Text style={this.themeHabits.styles.habitCardSubtitle}>
                                {this.translate(membersKey, { count: partnerCount })}
                            </Text>
                        </View>
                    </View>
                </View>
                {/*
                  * Open pacts. Directly under the pact it changes rather than below the fine print,
                  * where it used to sit unseen. Off by default: it only widens who may *ask* to
                  * join — the creator still answers each request.
                  */}
                {showOpenPactSwitch && (
                    <View style={[this.themeHabits.styles.habitNotificationPrefsRow, { paddingHorizontal: 20, marginTop: 12 }]}>
                        <View style={this.themeHabits.styles.habitNotificationPrefsLabelContainer}>
                            <Text style={this.themeHabits.styles.habitNotificationPrefsLabel}>
                                {this.translate('pages.pacts.openPact.toggleLabel')}
                            </Text>
                            <Text style={this.themeHabits.styles.habitNotificationPrefsHint}>
                                {this.translate('pages.pacts.openPact.toggleHint')}
                            </Text>
                        </View>
                        <Switch
                            accessibilityLabel={this.translate('pages.pacts.openPact.toggleLabel')}
                            color={this.themeHabits.colors.primary3}
                            value={this.state.isOpenPact}
                            onValueChange={(isOpenPact) => this.setState({ isOpenPact })}
                        />
                    </View>
                )}
                {/*
                  * The cadence, restated on the last screen before the habit exists. It is the
                  * other half of the agreement the freeze rule below describes — a rule about
                  * "a day your habit asked for" only means something once the user can see
                  * which days those are.
                  *
                  * Not for an existing habit: the wizard skipped the configure step, so `cadence`
                  * is the daily default rather than the habit's own schedule.
                  */}
                {!this.getExistingHabit() && (
                    <Text style={[this.themeHabits.styles.streakMilestoneText, { paddingHorizontal: 20, marginTop: 12 }]}>
                        {this.translate('pages.pacts.wizard.cadenceReview', {
                            cadence: this.describeCadence(cadence),
                        })}
                    </Text>
                )}
                {isSolo && (
                    <Text style={[this.themeHabits.styles.streakMilestoneText, { paddingHorizontal: 20, marginTop: 12 }]}>
                        {this.translate('pages.pacts.wizard.soloAddPartnersLater')}
                    </Text>
                )}
                {/*
                  * State the streak-freeze allowance on the last screen before
                  * the habit exists. "Build in the miss" is explicitly a rule
                  * agreed in advance — a net the user only discovers after
                  * their first bad day cannot change what they do on it, and
                  * this is the last moment it is still in advance.
                  */}
                <Text style={[this.themeHabits.styles.streakMilestoneText, { paddingHorizontal: 20, marginTop: 12 }]}>
                    {this.translate('pages.pacts.wizard.freezeRule', streakFreezeRuleParams)}
                </Text>
            </View>
        );
    };

    renderStepContent = () => {
        switch (this.state.step) {
            case 'pick': return this.renderPickStep();
            case 'configure': return this.renderConfigureStep();
            case 'partners': return this.renderStep2();
            case 'review':
            default: return this.renderStep3();
        }
    };

    renderFooter = () => {
        const { step, isSending, isStartingSolo, selectedPartnerIds } = this.state;
        const isFinalStep = step === 'review';
        // With nobody selected the final action starts a personal habit rather
        // than sending invites, so the label and the handler move together —
        // a "Send invite" button that sends none reads as a broken button.
        const finalAction = this.getReviewAction();
        const sendKey = selectedPartnerIds.length > 1
            ? 'pages.pacts.wizard.sendMultiple'
            : 'pages.pacts.wizard.send';
        let primaryTitle = this.translate('pages.pacts.wizard.next');
        let onPrimaryPress = this.handleNext;
        if (isFinalStep) {
            if (finalAction === 'startSolo') {
                primaryTitle = this.translate('pages.pacts.wizard.soloCta');
                onPrimaryPress = this.handleStartSolo;
            } else if (finalAction === 'postOpen') {
                primaryTitle = this.translate('pages.pacts.openPact.postCta');
                onPrimaryPress = this.handlePostOpenPact;
            } else if (finalAction === 'findBuddy') {
                primaryTitle = this.translate('pages.pacts.buddy.findCta');
                onPrimaryPress = this.handleFindPactBuddy;
            } else if (finalAction === 'shareLink') {
                primaryTitle = this.translate('pages.pacts.linkInvite.createCta');
                onPrimaryPress = this.handleCreateLinkPact;
            } else {
                primaryTitle = this.translate(sendKey, { count: selectedPartnerIds.length });
                onPrimaryPress = this.handleSend;
            }
        }
        const isBusy = isSending || isStartingSolo;

        return (
            <SafeAreaInsetsContext.Consumer>
                {(insets) => {
                    const bottomInset = insets?.bottom ?? bottomSafeAreaInset;
                    return (
                        <WizardFooter
                            bottomInset={bottomInset}
                            backgroundColor={this.theme.colors.surface}
                            shadowColor={this.theme.colors.textBlack}
                            onLayout={this.onFooterLayout}
                        >
                            <Pressable
                                onPress={this.handleBack}
                                disabled={isBusy}
                                style={{ paddingVertical: 12, paddingHorizontal: 16 }}
                            >
                                <Text style={this.themeButtons.styles.btnTitleBlack}>
                                    {step === 'pick'
                                        ? this.translate('pages.pacts.wizard.cancel')
                                        : this.translate('pages.pacts.wizard.back')}
                                </Text>
                            </Pressable>
                            <View style={{ flex: 1 }}>
                                <Button
                                    buttonStyle={[this.themeButtons.styles.btnLargeWithText, { width: '100%' }]}
                                    titleStyle={this.themeButtons.styles.btnLargeTitle}
                                    title={primaryTitle}
                                    onPress={onPrimaryPress}
                                    disabled={isBusy}
                                />
                            </View>
                        </WizardFooter>
                    );
                }}
            </SafeAreaInsetsContext.Consumer>
        );
    };

    onFooterLayout = (event: LayoutChangeEvent) => {
        const { height } = event.nativeEvent.layout;

        if (height > 0 && Math.round(height) !== Math.round(this.state.footerHeight)) {
            this.setState({ footerHeight: height });
        }
    };

    render() {
        const { user } = this.props;
        const { footerHeight } = this.state;

        return (
            <>
                <BaseStatusBar therrThemeName={user.settings?.mobileThemeName} />
                <SafeAreaView
                    edges={[]}
                    style={[this.theme.styles.safeAreaView, this.themeHabits.styles.dashboardContainer]}
                >
                    <SafeAreaInsetsContext.Consumer>
                        {(insets) => {
                            const bottomInset = insets?.bottom ?? bottomSafeAreaInset;
                            return (
                                /* `bottomOffset` keeps the focused input (the custom-habit
                                 * name on the configure view, the people search on the partner step) clear of the
                                 * action bar that sticks to the top of the keyboard. */
                                <KeyboardAwareScrollView
                                    bottomOffset={footerHeight}
                                    keyboardShouldPersistTaps="handled"
                                    contentContainerStyle={{ paddingBottom: footerHeight + 24 + bottomInset }}
                                >
                                    {this.renderStepContent()}
                                </KeyboardAwareScrollView>
                            );
                        }}
                    </SafeAreaInsetsContext.Consumer>
                    {this.renderFooter()}
                </SafeAreaView>
            </>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(CreatePactInvite);
