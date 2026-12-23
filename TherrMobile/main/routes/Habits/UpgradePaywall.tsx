import React from 'react';
import {
    ActivityIndicator,
    Pressable,
    ScrollView,
    Text,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import FontAwesome5Icon from 'react-native-vector-icons/FontAwesome5';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { HabitActions } from 'therr-react/redux/actions';
import { IHabitsState, IUserState } from 'therr-react/types';
import UsersActions from '../../redux/actions/UsersActions';
import BaseStatusBar from '../../components/BaseStatusBar';
import ReferralRewardCard from '../../components/Habits/ReferralRewardCard';
import { shouldShowFounderCta } from '../../components/Habits/founderCtaState';
import translator from '../../utilities/translator';
import { showToast } from '../../utilities/toasts';
import { readApiError } from '../../utilities/apiErrorMessage';
import { clearPendingStreakRepair, isNothingToRepairError, requestStreakRepair } from '../../utilities/streakRepair';
import { logAppEvent } from '../../utilities/analyticsEvents';
import { buildStyles } from '../../styles';
import { buildStyles as buildHabitStyles } from '../../styles/habits';
import {
    formatSeatCount,
    getFounderUnavailableKey,
    getFounderValueAnchorMonths,
    getSeatFillRatio,
    getPaywallLimitSubtitleKey,
    getPaywallSubtitleKey,
} from './paywallPresentation';
import {
    canManageSubscription,
    endBilling,
    finishPurchase,
    fetchFounderProduct,
    fetchPremiumProduct,
    getOwnedFounderPurchase,
    getOwnedSubscription,
    IPlusPlan,
    PLUS_BASE_PLAN_ANNUAL,
    PURCHASE_PENDING_CODE,
    formatMonthlyEquivalent,
    initBilling,
    isBillingSupported,
    isUserCancelledPurchase,
    listPlusPlans,
    openManageSubscription,
    requestFounderPurchase,
    requestSubscriptionPurchase,
    resolvePurchaseValue,
    PURCHASE_TIMEOUT_CODE,
} from '../../utilities/habitsBilling';

interface IUpgradePaywallDispatchProps {
    getLifetimeOffer: Function;
    verifyLifetimePurchase: Function;
    getPremiumOffer: Function;
    verifyPremiumPurchase: Function;
    getMe: Function;
}

interface IStoreProps extends IUpgradePaywallDispatchProps {
    habits: IHabitsState;
    user: IUserState;
}

export interface IUpgradePaywallProps extends IStoreProps {
    navigation: any;
    route: any;
}

interface IUpgradePaywallState {
    isLoading: boolean;
    isPurchasing: boolean;
    isSubscribing: boolean;
    localizedPrice: string | null;
    /** One per base plan, annual first (`listPlusPlans`). Empty until Play answers. */
    plusPlans: IPlusPlan[];
    selectedBasePlanId: string | null;
}

const mapStateToProps = (state) => ({
    habits: state.habits,
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    getLifetimeOffer: HabitActions.getLifetimeOffer,
    verifyLifetimePurchase: HabitActions.verifyLifetimePurchase,
    getPremiumOffer: HabitActions.getPremiumOffer,
    verifyPremiumPurchase: HabitActions.verifyPremiumPurchase,
    getMe: UsersActions.getMe,
}, dispatch);

const FOUNDER_BENEFIT_KEYS = [
    'unlimitedHabits',
    'unlimitedPacts',
    'allFutureFeatures',
    'foundersBadge',
    'noSubscription',
];

// Only perks that exist (#3275): unlimited habits and starts, and both halves of
// Streak Shield — the automatic freezes and the 48-hour repair of a broken streak
// (`POST /habits/streaks/:id/repair`, offered from the dashboard's repair card, #3312).
// Nothing here promises a feature not yet built.
const PREMIUM_BENEFIT_KEYS = [
    'unlimitedHabits',
    'unlimitedPacts',
    'streakShield',
    'streakRepair',
    'cancelAnytime',
];

/**
 * Which "you already have this" line to show an entitled account.
 *
 * Decided from evidence of what was bought, not from `isEntitled`: both offer
 * endpoints compute `isEntitled` from the same `hasHabitsPremiumEntitlement`,
 * which is true for a founder AND for a monthly subscriber, so the lifetime
 * offer's flag cannot tell the two apart — reading it told every subscriber
 * they had lifetime access. A founder is identified by the recorded purchase, a
 * subscriber by the active subscription row; an account entitled without either
 * (an admin) gets the generic line.
 */
export const getOwnedCopy = (
    lifetimeOffer: any,
    premiumOffer: any,
): { key: string; params?: Record<string, any> } => {
    const founderNumber = lifetimeOffer?.purchase?.founderNumber;

    if (founderNumber) {
        return { key: 'pages.upgrade.ownedWithNumber', params: { number: founderNumber } };
    }

    if (lifetimeOffer?.purchase) {
        return { key: 'pages.upgrade.owned' };
    }

    if (premiumOffer?.subscription) {
        return { key: 'pages.upgrade.premium.owned' };
    }

    return { key: 'pages.upgrade.owned' };
};

/**
 * The two ways to lift the free-tier limits, on one screen:
 *   - the founder offer — one payment, premium for life, for the first N
 *     accounts (Google Play in-app product); and
 *   - Plus, annual (default) or monthly, one Google Play subscription product
 *     with two base plans (#3275).
 *
 * Both grant `HABITS_PREMIUM`/`HABITS_LIFETIME` server-side, so a single
 * `isEntitled` (from either offer) hides every CTA once the account is paid. Each
 * CTA has its own gate: the store module must be present and Android (iOS has no
 * server-side receipt verification yet), the server must report Play credentials
 * configured, and — for the founder offer — seats must remain, while the
 * subscribe button additionally waits for an offer token to resolve.
 *
 * The screen is reachable both from a 402 (`habit-limit-reached`) and from a
 * direct tap, so it reads `route.params.reason` to decide whether to lead with
 * the limit or with the offer.
 */
export class UpgradePaywall extends React.Component<IUpgradePaywallProps, IUpgradePaywallState> {
    private translate: Function;

    private theme = buildStyles();

    private themeHabits = buildHabitStyles();

    /**
     * The store products, kept off state on purpose: they are read back within
     * the same call stack that recovery sets them in, and `setState` does not
     * update `this.state` synchronously. State carries the display strings and
     * readiness flag, which is all the render needs.
     */
    private founderProduct: any = null;

    private premiumProduct: any = null;


    constructor(props: IUpgradePaywallProps) {
        super(props);

        this.state = {
            isLoading: true,
            isPurchasing: false,
            isSubscribing: false,
            localizedPrice: null,
            plusPlans: [],
            selectedBasePlanId: null,
        };

        const themeName = props.user.settings?.mobileThemeName;
        this.theme = buildStyles(themeName);
        this.themeHabits = buildHabitStyles(themeName);

        this.translate = (key: string, params: any) => translator(
            props.user.settings?.locale || 'en-us',
            key,
            params,
        );
    }

    componentDidMount() {
        // The denominator for the purchase events below. Without it a zero
        // purchase count is unreadable: it cannot distinguish "nobody is
        // reaching the paywall" from "everybody reaches it and nobody buys",
        // which are opposite problems with opposite fixes.
        //
        // `source` is which door they came through (see `PaywallSource`) and
        // `reason` whether a wall sent them. Together they turn one view count
        // into a per-surface funnel: nudge impression → this → purchase.
        logAppEvent('habits_paywall_view', {
            userId: this.props.user?.details?.id,
            source: this.getSource(),
            reason: this.props.route?.params?.reason,
            // Set only when the streak-repair card sent them (#3494); dropped otherwise.
            streakLength: this.props.route?.params?.repairStreakBefore,
        });

        Promise.all([
            this.props.getLifetimeOffer().catch(() => null),
            this.props.getPremiumOffer().catch(() => null),
        ])
            .then(([lifetimeOffer, premiumOffer]) => this.prepareStore(lifetimeOffer, premiumOffer))
            .catch(() => null)
            .finally(() => {
                this.setState({ isLoading: false });
            });
    }

    componentWillUnmount() {
        // The billing connection is a native resource; leaving it open holds a
        // service binding for the rest of the app session.
        endBilling();
    }

    /**
     * The entry point, for analytics. A 402 that arrived without a named source
     * (an older call site) is still distinguishable from a deliberate visit.
     */
    getSource = (): string => {
        const { route } = this.props;

        if (route?.params?.source) {
            return route.params.source;
        }

        return route?.params?.reason ? 'habit-limit' : 'direct';
    };

    /**
     * Open the store connection and read the real localized prices.
     *
     * Also recovers a purchase that completed but was never verified — if the
     * verify call failed (offline, server restart) the user is charged and
     * unentitled, and the only way back is to notice the owned purchase here.
     */
    prepareStore = async (lifetimeOffer: any, premiumOffer: any) => {
        if (!isBillingSupported()) {
            return;
        }

        const isEntitled = !!lifetimeOffer?.isEntitled || !!premiumOffer?.isEntitled;

        if (!lifetimeOffer?.productId && !premiumOffer?.productId) {
            return;
        }

        const connected = await initBilling();

        if (!connected) {
            return;
        }

        if (lifetimeOffer?.productId) {
            const product = await fetchFounderProduct(lifetimeOffer.productId);

            if (product) {
                this.founderProduct = product;
                this.setState({
                    localizedPrice: product.displayPrice || product.localizedPrice || null,
                });
            }
        }

        if (premiumOffer?.productId) {
            const product = await fetchPremiumProduct(premiumOffer.productId);

            if (product) {
                this.premiumProduct = product;
                const plusPlans = listPlusPlans(product);
                this.setState({
                    plusPlans,
                    // Annual is the default when Play returns it.
                    selectedBasePlanId: plusPlans[0]?.basePlanId || null,
                });
            }
        }

        if (!isEntitled) {
            // Recover a purchase whose verification never landed. Founder first
            // — a lifetime unlock supersedes the need for a subscription — then
            // the subscription.
            if (lifetimeOffer?.productId && !lifetimeOffer?.purchase) {
                const recovered = await this.recoverOwnedFounderPurchase(lifetimeOffer.productId);

                if (recovered) {
                    return;
                }
            }

            if (premiumOffer?.productId && !premiumOffer?.subscription) {
                await this.recoverOwnedSubscription(premiumOffer.productId);
            }
        }
    };

    /**
     * Verify a founder purchase the store says the account already owns. Returns
     * whether anything was recovered so callers know whether they still owe the
     * user a message.
     */
    recoverOwnedFounderPurchase = async (productId: string): Promise<boolean> => {
        const owned = await getOwnedFounderPurchase(productId);

        if (!owned) {
            return false;
        }

        await this.verifyAndFinish(owned, { isSilent: true });

        return true;
    };

    recoverOwnedSubscription = async (productId: string): Promise<boolean> => {
        const owned = await getOwnedSubscription(productId);

        if (!owned) {
            return false;
        }

        await this.verifyPremiumAndFinish(owned, { isSilent: true });

        return true;
    };

    verifyAndFinish = async (purchase: any, options: { isSilent?: boolean } = {}) => {
        const { navigation } = this.props;

        try {
            const verified = await this.props.verifyLifetimePurchase({
                platform: 'android',
                purchaseToken: purchase.purchaseToken,
                orderId: purchase.orderId,
            });

            // Acknowledged only after the server recorded the purchase — see
            // the note in `habitsBilling.finishPurchase`.
            await finishPurchase(purchase.rawPurchase);

            const purchaseValue = resolvePurchaseValue(verified?.purchase, this.founderProduct);

            logAppEvent('habits_founder_unlock_purchase', {
                userId: this.props.user?.details?.id,
                value: purchaseValue?.value,
                currency: purchaseValue?.currency,
                isRecovery: !!options.isSilent,
                source: this.getSource(),
            });

            // The entitlement lives on the user record, not in habits state, so
            // the user has to be refreshed or every gate keeps reading stale
            // access levels until the next sign-in.
            await this.props.getMe().catch(() => null);

            if (!await this.repairStreakAfterPurchase()) {
                showToast.success({
                    text1: this.translate('pages.upgrade.success.title'),
                    text2: this.translate('pages.upgrade.success.message'),
                });
            }

            navigation.goBack();
        } catch {
            // Silent on the recovery path — the user did not ask for this, and
            // a toast about a purchase they made days ago would be confusing.
            if (!options.isSilent) {
                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                    text2: this.translate('pages.upgrade.errors.verifyFailed'),
                });
            }
        }
    };

    verifyPremiumAndFinish = async (purchase: any, options: { isSilent?: boolean } = {}) => {
        const { navigation } = this.props;

        try {
            const verified = await this.props.verifyPremiumPurchase({
                platform: 'android',
                purchaseToken: purchase.purchaseToken,
                orderId: purchase.orderId,
            });

            // A subscription is acknowledged, never consumed — same call as the
            // founder unlock, after the server has recorded it.
            await finishPurchase(purchase.rawPurchase);

            // The verify response does not carry a subscription price, so the
            // store product (its recurring pricing phase) is the source of the
            // conversion value. Reported after the SERVER recorded the purchase,
            // so a failed verification never counts as a conversion.
            const purchaseValue = resolvePurchaseValue(verified?.subscription, this.getSelectedPlan()?.recurringPhase, this.premiumProduct);

            logAppEvent('habits_premium_subscription_purchase', {
                userId: this.props.user?.details?.id,
                basePlanId: verified?.subscription?.basePlanId || this.getSelectedPlan()?.basePlanId,
                offerId: verified?.subscription?.offerId || this.getSelectedPlan()?.offerId,
                value: purchaseValue?.value,
                currency: purchaseValue?.currency,
                isRecovery: !!options.isSilent,
                source: this.getSource(),
            });

            await this.props.getMe().catch(() => null);

            if (!await this.repairStreakAfterPurchase()) {
                showToast.success({
                    text1: this.translate('pages.upgrade.premium.success.title'),
                    text2: this.translate('pages.upgrade.premium.success.message'),
                });
            }

            navigation.goBack();
        } catch (err: any) {
            if (!options.isSilent) {
                // The Play account this phone pays with already holds a Plus subscription
                // that another Friends with Habits account verified. Saying "could not
                // verify" sends the user to retry something that cannot work; this says
                // what is actually going on and what to do about it.
                const isClaimedElsewhere = readApiError(err).body?.error === 'subscription-already-claimed';
                showToast.error({
                    text1: this.translate(isClaimedElsewhere
                        ? 'pages.upgrade.errors.claimedElsewhereTitle'
                        : 'alertTitles.backendErrorMessage'),
                    text2: this.translate(isClaimedElsewhere
                        ? 'pages.upgrade.errors.claimedElsewhere'
                        : 'pages.upgrade.errors.verifyFailed'),
                });
            }
        }
    };

    /**
     * Opened from the streak-repair card: the purchase was made to get a broken
     * streak back, so do that now rather than sending the user back to tap again.
     * Returns whether it repaired (the caller then skips the generic success toast).
     * Never throws — the purchase has already succeeded.
     */
    repairStreakAfterPurchase = async (): Promise<boolean> => {
        const streakId = this.props.route?.params?.repairStreakId;
        if (!streakId) {
            return false;
        }

        try {
            const restored = await requestStreakRepair(streakId);
            clearPendingStreakRepair().catch(() => null);
            logAppEvent('habits_streak_repair', {
                userId: this.props.user?.details?.id,
                streakBefore: this.props.route?.params?.repairStreakBefore,
                source: 'paywall',
            });
            showToast.success({
                text1: this.translate('pages.habits.streakRepair.successTitle'),
                text2: this.translate('pages.habits.streakRepair.successBody', {
                    count: restored?.currentStreak ?? this.props.route?.params?.repairStreakBefore ?? '',
                }),
            });
            return true;
        } catch (err: any) {
            if (isNothingToRepairError(err)) {
                clearPendingStreakRepair().catch(() => null);
            }
            return false;
        }
    };

    handlePurchase = async () => {
        const { habits } = this.props;
        const offer = habits.lifetimeOffer;

        if (!offer?.productId) {
            return;
        }

        this.setState({ isPurchasing: true });

        try {
            const connected = await initBilling();

            if (!connected) {
                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                    text2: this.translate('pages.upgrade.errors.storeUnavailable'),
                });
                return;
            }

            this.logPurchaseEvent('habits_purchase_start', 'founder');
            const purchase = await requestFounderPurchase(offer.productId);
            await this.verifyAndFinish(purchase);
        } catch (err: any) {
            this.handlePurchaseError(err, 'founder', () => this.recoverOwnedFounderPurchase(offer.productId));
        } finally {
            this.setState({ isPurchasing: false });
        }
    };

    handleSubscribe = async () => {
        const { habits } = this.props;
        const offer = habits.premiumOffer;

        if (!offer?.productId) {
            return;
        }

        this.setState({ isSubscribing: true });

        try {
            const connected = await initBilling();

            if (!connected) {
                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                    text2: this.translate('pages.upgrade.errors.storeUnavailable'),
                });
                return;
            }

            // Bought against the selected base plan's offer — never "whichever offer
            // Play returned first" (#3275).
            const plan = this.getSelectedPlan();

            if (!plan?.offerToken) {
                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                    text2: this.translate('pages.upgrade.errors.storeUnavailable'),
                });
                return;
            }

            this.logPurchaseEvent('habits_purchase_start', 'premium');
            const purchase = await requestSubscriptionPurchase(offer.productId, plan.offerToken);
            await this.verifyPremiumAndFinish(purchase);
        } catch (err: any) {
            this.handlePurchaseError(err, 'premium', () => this.recoverOwnedSubscription(offer.productId));
        } finally {
            this.setState({ isSubscribing: false });
        }
    };

    /**
     * Shared purchase-error handling for both flows. A user cancelling out of the
     * Play sheet is the second most common outcome of tapping buy and is not
     * worth a toast; a timeout may still land, so it triggers recovery and never
     * claims failure; anything else is a real error.
     */
    handlePurchaseError = async (err: any, product: 'founder' | 'premium', recover: () => Promise<boolean>) => {
        // Every outcome is logged (#3277): without cancel/error/pending a price test
        // cannot tell "nobody opened the sheet" from "everybody backed out of it".
        if (isUserCancelledPurchase(err)) {
            this.logPurchaseEvent('habits_purchase_cancel', product, err?.code);
            return;
        }

        if (err?.code === PURCHASE_PENDING_CODE) {
            // A deferred payment. It is verified by the app-start recovery listener
            // when Play reports it complete, wherever the user is by then.
            this.logPurchaseEvent('habits_purchase_pending', product, err?.code);
            showToast.info({
                text1: this.translate('pages.upgrade.errors.purchasePending'),
            });
            return;
        }

        if (err?.code === PURCHASE_TIMEOUT_CODE) {
            this.logPurchaseEvent('habits_purchase_pending', product, err?.code);
            const recovered = await recover();

            if (!recovered) {
                showToast.info({
                    text1: this.translate('pages.upgrade.errors.purchasePending'),
                });
            }
            return;
        }

        this.logPurchaseEvent('habits_purchase_error', product, err?.code || err?.message);
        showToast.error({
            text1: this.translate('alertTitles.backendErrorMessage'),
            text2: this.translate('pages.upgrade.errors.purchaseFailed'),
        });
    };

    logPurchaseEvent = (name: string, product: 'founder' | 'premium', code?: string) => {
        const plan = product === 'premium' ? this.getSelectedPlan() : null;
        logAppEvent(name, {
            userId: this.props.user?.details?.id,
            product,
            basePlanId: plan?.basePlanId,
            offerId: plan?.offerId || undefined,
            source: this.getSource(),
            code: code ? `${code}`.slice(0, 80) : undefined,
        });
    };

    getSelectedPlan = (): IPlusPlan | null => {
        const { plusPlans, selectedBasePlanId } = this.state;
        return plusPlans.find((plan) => plan.basePlanId === selectedBasePlanId) || plusPlans[0] || null;
    };

    getMonthlyPlan = (): IPlusPlan | null => this.state.plusPlans.find((plan) => plan.basePlanId !== PLUS_BASE_PLAN_ANNUAL) || null;

    getLocale = (): string => this.props.user.settings?.locale || 'en-us';

    handleNotNow = () => {
        this.props.navigation.goBack();
    };

    handleManageSubscription = () => {
        const premiumOffer = this.props.habits.premiumOffer;

        logAppEvent('habits_manage_subscription_open', {
            source: 'paywall',
            userId: this.props.user.details?.id,
        });
        openManageSubscription(premiumOffer?.subscription?.productId || premiumOffer?.productId);
    };

    /**
     * "Manage subscription in Google Play", for an account holding a Plus subscription.
     * Cancelling or changing plan happens only in Play's subscription center, so this
     * is the subscriber's way out. Shown even when the account is also a founder: someone
     * who bought the Founder Pass while subscribed is still being billed and needs this link most.
     */
    renderManageSubscriptionLink = () => {
        const { styles } = this.themeHabits;

        if (!this.props.habits.premiumOffer?.subscription || !canManageSubscription()) {
            return null;
        }

        return (
            <Pressable
                accessibilityRole="link"
                style={({ pressed }) => [
                    styles.paywallTextLink,
                    pressed && styles.pressedOpacity,
                ]}
                onPress={this.handleManageSubscription}
            >
                <Text style={styles.paywallTextLinkLabel}>
                    {this.translate('pages.upgrade.premium.manageSubscription')}
                </Text>
            </Pressable>
        );
    };

    renderBenefit = (label: string, iconStyle: any, textStyle: any) => (
        <View key={label} style={this.themeHabits.styles.paywallBenefitRow}>
            <FontAwesome5Icon name="check-circle" solid size={16} style={iconStyle} />
            <Text style={textStyle}>{label}</Text>
        </View>
    );

    /**
     * The header: what the user is being told and why they are here. From a 402
     * it leads with the limit — and shows it, as a full row of pips — so the
     * offer below reads as the way past something concrete rather than as an
     * ad. Arriving by choice, it leads with the offer.
     */
    renderHeader = () => {
        const { route, habits } = this.props;
        const lifetimeOffer = habits.lifetimeOffer;
        const premiumOffer = habits.premiumOffer;
        const isFounderOffered = shouldShowFounderCta(lifetimeOffer);
        const isEntitled = !!lifetimeOffer?.isEntitled || !!premiumOffer?.isEntitled;
        // Without a store, an owner is not told how Plus is paid for.
        const subtitleKey = isBillingSupported()
            ? getPaywallSubtitleKey({
                ownsFounderPass: !!lifetimeOffer?.purchase,
                isEntitled,
                isFounderOffered,
            })
            : 'pages.upgrade.subtitlePlus';
        const reason = route?.params?.reason;
        const isLimit = reason === 'habit-limit-reached';
        // The start window: slots are free but the next start was refused.
        // No pips — there is no row of slots to show full — just the reason.
        const isStartLimit = reason === 'habit-start-limit-reached';
        const limit = Number(route?.params?.limit);
        const hasLimit = Number.isFinite(limit) && limit > 0 && limit <= 12;
        const startLimit = route?.params?.startLimit;
        const startWindowDays = route?.params?.startWindowDays;
        const repairStreakBefore = Number(route?.params?.repairStreakBefore);
        // Without a store the limit is explained with its free way out, and Plus is not named.
        const canBuy = isBillingSupported();
        const limitSubtitle = canBuy
            ? this.translate(getPaywallLimitSubtitleKey(isFounderOffered), { limit: route?.params?.limit ?? '' })
            : this.translate(hasLimit
                ? 'pages.pacts.wizard.habitLimitBody'
                : 'pages.pacts.wizard.habitLimitBodyGeneric', { limit });
        const startLimitSubtitle = canBuy
            ? this.translate('pages.upgrade.startLimitSubtitle', { limit: startLimit ?? '', days: startWindowDays ?? '' })
            : !!startLimit && !!startWindowDays
                && this.translate('pages.upgrade.startLimitSubtitleNoStore', { limit: startLimit, days: startWindowDays });
        const isStreakRepair = route?.params?.source === 'streak-repair'
            && Number.isFinite(repairStreakBefore) && repairStreakBefore > 0;

        // Nothing to sell and nothing owned: the status card below says it all.
        if (!canBuy && !isEntitled && !isLimit && !isStartLimit) {
            return null;
        }

        return (
            <View style={this.themeHabits.styles.paywallHeader}>
                {isLimit && hasLimit && (
                    <View
                        style={this.themeHabits.styles.paywallLimitMeter}
                        accessibilityRole="text"
                        accessibilityLabel={this.translate('pages.upgrade.limitMeterLabel', { limit })}
                    >
                        {Array.from({ length: limit }, (_, index) => (
                            <View key={index} style={this.themeHabits.styles.paywallLimitPip} />
                        ))}
                        <Text style={this.themeHabits.styles.paywallLimitMeterLabel}>
                            {this.translate('pages.upgrade.limitMeterLabel', { limit })}
                        </Text>
                    </View>
                )}
                <Text style={this.themeHabits.styles.dashboardGreeting}>
                    {isLimit && this.translate('pages.upgrade.limitTitle')}
                    {isStartLimit && this.translate('pages.upgrade.startLimitTitle')}
                    {!isLimit && !isStartLimit && this.translate('pages.upgrade.title')}
                </Text>
                <Text style={this.themeHabits.styles.dashboardSubtitle}>
                    {isLimit && limitSubtitle}
                    {isStartLimit && startLimitSubtitle}
                    {!isLimit && !isStartLimit && (isStreakRepair
                        ? this.translate('pages.upgrade.streakRepairSubtitle', { count: repairStreakBefore })
                        : this.translate(subtitleKey))}
                </Text>
            </View>
        );
    };

    /**
     * The founder offer, as the one thing on the screen that looks like a
     * product. Rendered whenever the offer exists — sold out included, since a
     * user who has seen the offer advertised deserves to be told it is gone
     * rather than to find it silently missing.
     */
    renderFounderCard = (canPurchase: boolean) => {
        const { habits } = this.props;
        const { isPurchasing, localizedPrice } = this.state;
        const lifetimeOffer = habits.lifetimeOffer;
        const { styles } = this.themeHabits;

        if (!lifetimeOffer) {
            return null;
        }

        const locale = this.getLocale();
        const seatFill = getSeatFillRatio(lifetimeOffer);

        return (
            <LinearGradient
                colors={this.themeHabits.paywallHeroGradientColors}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.paywallHeroCard}
            >
                <View style={styles.paywallEyebrowRow}>
                    <View style={styles.paywallEyebrowChip}>
                        <FontAwesome5Icon name="star" solid size={11} style={styles.paywallEyebrowIcon} />
                        <Text style={styles.paywallEyebrowText}>
                            {this.translate('pages.upgrade.eyebrow')}
                        </Text>
                    </View>
                    <Text style={styles.paywallEyebrowAside}>
                        {this.translate('pages.upgrade.oneTime')}
                    </Text>
                </View>

                <View style={styles.paywallPriceRow}>
                    {!!localizedPrice && (
                        <Text style={styles.paywallPrice}>{localizedPrice}</Text>
                    )}
                    <Text style={styles.paywallPriceCaption}>
                        {this.translate('pages.upgrade.priceCaption')}
                    </Text>
                </View>

                <Text style={styles.paywallHeroSubtitle}>
                    {this.translate('pages.upgrade.benefitsTitle')}
                </Text>
                <View style={styles.paywallBenefitList}>
                    {FOUNDER_BENEFIT_KEYS.map((key) => this.renderBenefit(
                        this.translate(`pages.upgrade.benefits.${key}`),
                        styles.paywallBenefitIcon,
                        styles.paywallBenefitText,
                    ))}
                </View>

                {/* Scarcity is only credible if it is real, so the remaining
                    count comes from the server rather than from a hardcoded
                    number — and the bar is drawn from the same figures. */}
                <View
                    style={styles.paywallSeatTrack}
                    accessibilityRole="progressbar"
                    accessibilityValue={{ min: 0, max: 100, now: Math.round(seatFill * 100) }}
                >
                    <View style={[styles.paywallSeatFill, { width: `${Math.round(seatFill * 100)}%` }]} />
                </View>
                <Text style={styles.paywallSeatCaption}>
                    {lifetimeOffer.isSoldOut
                        ? this.translate(getFounderUnavailableKey(lifetimeOffer.endsAt))
                        : this.translate('pages.upgrade.seatsRemaining', {
                            remaining: formatSeatCount(lifetimeOffer.remaining, locale),
                            total: formatSeatCount(lifetimeOffer.total, locale),
                        })}
                </Text>

                {canPurchase && (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ disabled: isPurchasing, busy: isPurchasing }}
                        disabled={isPurchasing}
                        style={({ pressed }) => [
                            styles.paywallHeroCta,
                            (pressed || isPurchasing) && styles.pressedOpacity,
                        ]}
                        onPress={this.handlePurchase}
                    >
                        {isPurchasing && (
                            <ActivityIndicator
                                size="small"
                                color={this.themeHabits.colors.brandDark}
                                style={styles.paywallCtaSpinner}
                            />
                        )}
                        <Text style={styles.paywallHeroCtaText}>
                            {isPurchasing
                                ? this.translate('pages.upgrade.purchasing')
                                : (localizedPrice
                                    ? this.translate('pages.upgrade.buyCta', { price: localizedPrice })
                                    : this.translate('pages.upgrade.buyCtaNoPrice'))}
                        </Text>
                    </Pressable>
                )}

                {/* Under a button: how it is billed. With no button (store not
                    configured, or a platform without receipt verification):
                    why there is none, in place of a promise about billing. */}
                <Text style={styles.paywallHeroFootnote}>
                    {canPurchase || lifetimeOffer.isSoldOut
                        ? this.translate('pages.upgrade.billingFootnote')
                        : this.translate('pages.upgrade.unavailable')}
                </Text>
            </LinearGradient>
        );
    };

    /**
     * Plus: one row per base plan Play returned (annual first, selected by default),
     * each with its own price and, for annual, the per-month equivalent and the
     * free-trial badge when Play offers this user the trial (#3275). Prices are
     * always Play's own strings, so they are in the buyer's currency.
     *
     * Quieter than the Founder Pass card while that is on sale; the only thing for
     * sale once it ends.
     */
    renderPlanOption = (plan: IPlusPlan, isSelected: boolean) => {
        const { styles } = this.themeHabits;
        const isAnnual = plan.basePlanId === PLUS_BASE_PLAN_ANNUAL;
        const price = plan.recurringPhase?.formattedPrice || null;
        const perMonth = formatMonthlyEquivalent(plan, this.getLocale());

        return (
            <Pressable
                key={plan.basePlanId}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected }}
                onPress={() => this.setState({ selectedBasePlanId: plan.basePlanId })}
                style={[styles.paywallPlanOption, isSelected && styles.paywallPlanOptionSelected]}
            >
                {plan.hasFreeTrial && (
                    <View style={styles.paywallPlanBadge}>
                        <Text style={styles.paywallPlanBadgeText}>
                            {this.translate('pages.upgrade.premium.trialBadge')}
                        </Text>
                    </View>
                )}
                <View style={styles.paywallPlanHeader}>
                    <Text style={styles.paywallPlanName}>
                        {this.translate(isAnnual ? 'pages.upgrade.premium.annualName' : 'pages.upgrade.premium.planName')}
                    </Text>
                    {!!price && (
                        <View style={styles.paywallPlanPriceRow}>
                            <Text style={styles.paywallPlanPrice}>{price}</Text>
                            <Text style={styles.paywallPlanPriceSuffix}>
                                {this.translate(isAnnual ? 'pages.upgrade.premium.annualPriceSuffix' : 'pages.upgrade.premium.priceSuffix')}
                            </Text>
                        </View>
                    )}
                </View>
                {!!perMonth && (
                    <Text style={styles.paywallPlanFootnote}>
                        {this.translate('pages.upgrade.premium.perMonth', { price: perMonth })}
                    </Text>
                )}
            </Pressable>
        );
    };

    getSubscribeCtaLabel = (): string => {
        const plan = this.getSelectedPlan();
        const price = plan?.recurringPhase?.formattedPrice;

        if (this.state.isSubscribing) {
            return this.translate('pages.upgrade.premium.subscribing');
        }
        if (plan?.hasFreeTrial) {
            return this.translate('pages.upgrade.premium.trialCta');
        }
        if (price) {
            return this.translate('pages.upgrade.premium.buyCta', { price });
        }
        return this.translate('pages.upgrade.premium.buyCtaNoPrice');
    };

    renderMonthlyCard = (canSubscribe: boolean, isFounderAvailable: boolean) => {
        const { habits } = this.props;
        const { isSubscribing, plusPlans } = this.state;
        const premiumOffer = habits.premiumOffer;
        const { styles } = this.themeHabits;

        if (!premiumOffer) {
            return null;
        }

        const isStoreReachable = premiumOffer.isStoreConfigured && isBillingSupported();
        const selected = this.getSelectedPlan();
        // Anchored on the monthly plan: "the Founder Pass costs less than N months".
        const monthlyPlan = this.getMonthlyPlan();
        const anchorMonths = isFounderAvailable && monthlyPlan
            ? getFounderValueAnchorMonths(this.founderProduct, monthlyPlan.recurringPhase)
            : null;

        return (
            <>
                {isFounderAvailable && (
                    <View style={styles.paywallDividerRow}>
                        <View style={styles.paywallDividerLine} />
                        <Text style={styles.paywallDividerText}>
                            {this.translate('pages.upgrade.orDivider')}
                        </Text>
                        <View style={styles.paywallDividerLine} />
                    </View>
                )}
                <View style={[styles.paywallPlanCard, !isFounderAvailable && styles.paywallPlanCardStandalone]}>
                    <Text style={styles.paywallPlanName}>
                        {this.translate('pages.upgrade.premium.sectionTitle')}
                    </Text>
                    <Text style={styles.paywallPlanSubtitle}>
                        {this.translate('pages.upgrade.premium.subtitle')}
                    </Text>
                    <View style={styles.paywallBenefitList}>
                        {PREMIUM_BENEFIT_KEYS.map((key) => this.renderBenefit(
                            this.translate(`pages.upgrade.premium.benefits.${key}`),
                            styles.paywallPlanBenefitIcon,
                            styles.paywallPlanBenefitText,
                        ))}
                    </View>

                    {canSubscribe && (
                        <View accessibilityRole="radiogroup">
                            {plusPlans.map((plan) => this.renderPlanOption(plan, plan.basePlanId === selected?.basePlanId))}
                        </View>
                    )}

                    {canSubscribe && (
                        <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ disabled: isSubscribing, busy: isSubscribing }}
                            disabled={isSubscribing}
                            style={({ pressed }) => [
                                styles.paywallSecondaryCta,
                                !isFounderAvailable && styles.paywallSecondaryCtaFilled,
                                (pressed || isSubscribing) && styles.pressedOpacity,
                            ]}
                            onPress={this.handleSubscribe}
                        >
                            {isSubscribing && (
                                <ActivityIndicator
                                    size="small"
                                    color={isFounderAvailable
                                        ? this.themeHabits.colors.brand
                                        : this.themeHabits.colors.onBrand}
                                    style={styles.paywallCtaSpinner}
                                />
                            )}
                            <Text style={[
                                styles.paywallSecondaryCtaText,
                                !isFounderAvailable && styles.paywallSecondaryCtaTextFilled,
                            ]}>
                                {this.getSubscribeCtaLabel()}
                            </Text>
                        </Pressable>
                    )}

                    {/* Play's own subscription terms for the selected plan: a trial
                        converts to the plan's price unless cancelled. */}
                    {canSubscribe && !!selected?.hasFreeTrial && !!selected.recurringPhase?.formattedPrice && (
                        <Text style={styles.paywallPlanFootnote}>
                            {this.translate(selected.basePlanId === PLUS_BASE_PLAN_ANNUAL
                                ? 'pages.upgrade.premium.trialTermsAnnual'
                                : 'pages.upgrade.premium.trialTermsMonthly', { price: selected.recurringPhase.formattedPrice })}
                        </Text>
                    )}

                    {!canSubscribe && isStoreReachable && (
                        <Text style={styles.paywallPlanFootnote}>
                            {this.translate('pages.upgrade.premium.unavailable')}
                        </Text>
                    )}

                    {canSubscribe && !!anchorMonths && (
                        <Text style={styles.paywallPlanFootnote}>
                            {this.translate('pages.upgrade.valueAnchor', { months: anchorMonths })}
                        </Text>
                    )}
                </View>
            </>
        );
    };

    renderStatusCard = (title: string, body: string, buttonLabel: string) => {
        const { styles } = this.themeHabits;

        return (
            <View style={styles.paywallStatusCard}>
                <View style={styles.paywallStatusIconCircle}>
                    <FontAwesome5Icon name="check" size={26} style={styles.paywallStatusIcon} />
                </View>
                <Text style={styles.paywallStatusTitle}>{title}</Text>
                <Text style={styles.paywallStatusBody}>{body}</Text>
                <Pressable
                    accessibilityRole="button"
                    style={({ pressed }) => [
                        styles.emptyStateActionButton,
                        pressed && styles.pressedOpacity,
                    ]}
                    onPress={this.handleNotNow}
                >
                    <Text style={styles.emptyStateActionLabel}>{buttonLabel}</Text>
                </Pressable>
            </View>
        );
    };

    render() {
        const { habits } = this.props;
        const { isLoading, plusPlans } = this.state;
        const lifetimeOffer = habits.lifetimeOffer;
        const premiumOffer = habits.premiumOffer;
        const { styles } = this.themeHabits;

        const isEntitled = !!lifetimeOffer?.isEntitled || !!premiumOffer?.isEntitled;
        // Plans no one can buy here are not offers. On a platform without a store the
        // cards would be a price list with no button and Google Play terms.
        const canBuy = isBillingSupported();
        const hasAnyOffer = canBuy && (!!lifetimeOffer || !!premiumOffer);
        // A refusal at the free limit still has something to say there: the header explains it.
        const isLimitOnly = !canBuy && `${this.props.route?.params?.reason || ''}`.endsWith('-limit-reached');

        const canPurchase = !!lifetimeOffer
            && !isEntitled
            && !lifetimeOffer.isSoldOut
            && lifetimeOffer.isStoreConfigured
            && isBillingSupported();

        const canSubscribe = !!premiumOffer
            && !isEntitled
            && premiumOffer.isStoreConfigured
            && plusPlans.length > 0
            && isBillingSupported();

        return (
            <>
                <BaseStatusBar therrThemeName={this.props.user.settings?.mobileThemeName} />
                <SafeAreaView edges={[]} style={[this.theme.styles.safeAreaView, { backgroundColor: this.theme.colors.backgroundGray }]}>
                    <ScrollView contentContainerStyle={styles.paywallScrollContent}>
                        {this.renderHeader()}

                        {isLoading && (
                            <View style={styles.paywallLoading}>
                                <ActivityIndicator size="large" color={this.themeHabits.colors.primary} />
                            </View>
                        )}

                        {/* Both offer calls can fail — offline, or an app build
                            that reached Play ahead of the backend. Without this
                            branch the screen renders a title and nothing else,
                            including no way back, which strands anyone the 402
                            sent here. */}
                        {!isLoading && !hasAnyOffer && !isEntitled && !isLimitOnly && this.renderStatusCard(
                            this.translate(canBuy ? 'pages.upgrade.unavailableTitle' : 'pages.upgrade.noStoreTitle'),
                            this.translate(canBuy ? 'pages.upgrade.unavailable' : 'pages.upgrade.noStoreBody'),
                            this.translate('pages.upgrade.notNow'),
                        )}

                        {!isLoading && isEntitled && this.renderStatusCard(
                            this.translate('pages.upgrade.entitledTitle'),
                            (() => {
                                const owned = getOwnedCopy(lifetimeOffer, premiumOffer);
                                return this.translate(owned.key, owned.params);
                            })(),
                            this.translate('pages.upgrade.done'),
                        )}

                        {!isLoading && isEntitled && this.renderManageSubscriptionLink()}

                        {!isLoading && canBuy && !isEntitled && this.renderFounderCard(canPurchase)}

                        {!isLoading && canBuy && !isEntitled && this.renderMonthlyCard(canSubscribe, canPurchase)}

                        {/* The founder unlock can also be earned by bringing friends who stay. The
                            card hides itself unless that offer applies to this account. */}
                        {!isLoading && !isEntitled && (
                            <ReferralRewardCard
                                navigation={this.props.navigation}
                                themeHabits={this.themeHabits}
                                translate={this.translate as any}
                                source="paywall"
                                userId={this.props.user.details?.id}
                                style={styles.paywallReferralCard}
                            />
                        )}

                        {!isLoading && (hasAnyOffer || isLimitOnly) && !isEntitled && (
                            <Pressable
                                accessibilityRole="button"
                                style={({ pressed }) => [
                                    styles.paywallTextLink,
                                    pressed && styles.pressedOpacity,
                                ]}
                                onPress={this.handleNotNow}
                            >
                                <Text style={styles.paywallTextLinkLabel}>
                                    {this.translate('pages.upgrade.notNow')}
                                </Text>
                            </Pressable>
                        )}
                    </ScrollView>
                </SafeAreaView>
            </>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(UpgradePaywall);

