import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    AccessibilityInfo,
    Animated,
    BackHandler,
    Easing,
    Pressable,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import LottieView from 'lottie-react-native';
import { FeatureFlags } from 'therr-js-utilities/constants';
import { HabitActions } from 'therr-react/redux/actions';
import { IHabitsLifetimeOffer, IHabitsPremiumOffer, IUserState } from 'therr-react/types';
import BaseStatusBar from '../../components/BaseStatusBar';
import { shouldShowFounderCta } from '../../components/Habits/founderCtaState';
import { isUpgradePurchasable } from '../../utilities/upgradeNudge';
import { requestUpsellSlot } from '../../utilities/upsellPolicy';
import getConfig from '../../utilities/getConfig';
import getBrandInitialRouteName from '../../utilities/brandLandingRoute';
import { logAppEvent } from '../../utilities/analyticsEvents';
import WeekStrip from '../../components/Celebrations/WeekStrip';
import { PlacementHero, StreakHero } from '../../components/Celebrations/CelebrationHero';
import ChameleonCatch, { isBigBonus } from '../../components/Celebrations/ChameleonCatch';
import celebrationQueue, { getPlacementLeagueMove, ICelebration } from '../../utilities/celebrationQueue';
import CompanionStageUpHero from '../../components/HabitCompanion/CompanionStageUpHero';
import { COMPANION_STAGES } from '../../utilities/companionGrowth';
import { markStageSeen } from '../../utilities/companionCelebration';
import { triggerRewardCelebration } from '../../utilities/rewardFeedback';
import translator from '../../utilities/translator';
import { buildStyles } from '../../styles';
import { buildStyles as buildCelebrationStyles } from '../../styles/celebrations';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';
import { getLeagueNameKey, resolveLeague } from '../Leaderboard/leagues';

const celebrationConfetti = require('../../assets/achievement-confetti-2.json');

/** Ordinals are locale-shaped, so they come from the dictionary rather than a suffix rule. */
const PLACEMENT_KEYS: Record<number, string> = {
    1: 'pages.celebration.placement.first',
    2: 'pages.celebration.placement.second',
    3: 'pages.celebration.placement.third',
};

/**
 * The bonus stage's heading, by the odds table the server rolled. `comeback` is the first
 * check-in after a lapse — the bonus the comeback push promised — so it is named as such.
 * Compared as a string: the server can add a tier before this build's types know it, and an
 * unknown one must fall back to the ordinary heading rather than to nothing.
 */
export const getBonusTitleKey = (tier: unknown): string => {
    if (tier === 'comeback') {
        return 'pages.celebration.bonus.titleComeback';
    }
    return tier === 'boosted' ? 'pages.celebration.bonus.titleBoosted' : 'pages.celebration.bonus.title';
};

interface ICelebrationProps {
    navigation: any;
    // `any` rather than `{ params: ICelebration }`: a narrower `route` makes the connected
    // component unassignable to React Navigation's ScreenComponentType. The params are read
    // through one typed local below instead.
    route: any;
    user: IUserState;
    /** Read, never fetched here: the dashboard that queued this screen loads it. */
    lifetimeOffer?: IHabitsLifetimeOffer | null;
    premiumOffer?: IHabitsPremiumOffer | null;
    markDailyStreakCelebrated: Function;
    acknowledgePlacement: Function;
}

const mapStateToProps = (state: any) => ({
    user: state.user,
    lifetimeOffer: state.habits?.lifetimeOffer,
    premiumOffer: state.habits?.premiumOffer,
});

/** Where the screen goes after recording the dismissal, if anywhere. */
type ICelebrationExit = 'leaderboard' | 'paywall';

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    markDailyStreakCelebrated: HabitActions.markDailyStreakCelebrated,
    acknowledgePlacement: HabitActions.acknowledgePlacement,
}, dispatch);

/**
 * The full-screen celebration: a streak day, a streak milestone, an end-of-period
 * leaderboard placement, or the habit companion reaching a new growth stage.
 *
 * It is only ever reached through `celebrationQueue`, never navigated to directly — the queue
 * is what keeps it from pre-empting the check-in toast and the note/photo screen, and what
 * orders a placement ahead of a streak when both are owed. The screen's own job on the way out
 * is to tell the server it was seen (so it is not shown again) and to release the queue.
 */
export const Celebration = ({
    navigation,
    route,
    user,
    lifetimeOffer,
    premiumOffer,
    markDailyStreakCelebrated,
    acknowledgePlacement,
}: ICelebrationProps) => {
    const celebration: ICelebration = route.params;
    // A streak day ends on the reveal of the daily bonus, its own stage after the streak so the
    // streak still gets its moment. The bonus was paid at check-in; the reveal is decoration, and
    // Continue skips it at any point without costing the user anything.
    const dailyBonus = celebration.type === 'streak' ? celebration.dailyBonus || null : null;
    const [stage, setStage] = useState<'celebration' | 'bonus'>('celebration');
    const [isBonusRevealed, setIsBonusRevealed] = useState(false);
    const [isCompanionRevealed, setIsCompanionRevealed] = useState(false);
    const [isReduceMotionEnabled, setIsReduceMotionEnabled] = useState(false);
    // The dismiss path is reachable from two buttons and the hardware back button; a ref rather
    // than state because the guard has to hold within a single tick, before a re-render. It
    // guards the server write only — never the exit itself (see `dismiss`).
    const hasAcknowledgedRef = useRef(false);
    const scaleAnim = useRef(new Animated.Value(0.6)).current;
    const fadeAnim = useRef(new Animated.Value(0)).current;

    const theme = useMemo(() => buildStyles(user.settings?.mobileThemeName), [user.settings?.mobileThemeName]);
    const themeCelebration = useMemo(
        () => buildCelebrationStyles(user.settings?.mobileThemeName),
        [user.settings?.mobileThemeName],
    );
    const translate = useCallback(
        (key: string, params?: any) => translator(user.settings?.locale || 'en-us', key, params),
        [user.settings?.locale],
    );

    const isMilestone = celebration.type === 'streak' && celebration.milestone;

    /**
     * A milestone (7, 30, 100 days…) is the high point of the whole loop, and the
     * one moment the founder offer reads as "lock in what you have built" rather
     * than as a wall. Streak-day and placement screens never carry it — daily is
     * too often to be asked. Fails closed on the same gate as every other door
     * (`shouldShowFounderCta`): no offer loaded, entitled, sold out, or store
     * unconfigured means no button.
     */
    const isOnFinalStage = !dailyBonus || stage === 'bonus';
    //
    // Offers Plus when the Founder Pass is not for sale (#3276), and asks the shared
    // upsell policy first (utilities/upsellPolicy.ts): at most one win-screen ask per
    // 7 days, none in the first 3 check-in days, none during a 30-day quiet period.
    const isUpsellEligible = !!isMilestone
        && isOnFinalStage
        && getConfig().featureFlags?.[FeatureFlags.ENABLE_HABITS_LIFETIME_OFFER] === true
        && isUpgradePurchasable(lifetimeOffer, premiumOffer);
    const isFounderOffer = shouldShowFounderCta(lifetimeOffer);
    const [isUpsellAllowed, setIsUpsellAllowed] = useState(false);
    useEffect(() => {
        let isActive = true;
        if (isUpsellEligible) {
            requestUpsellSlot('milestone')
                .then((allowed) => { if (isActive) { setIsUpsellAllowed(allowed); } })
                .catch(() => null);
        }
        return () => { isActive = false; };
    }, [isUpsellEligible]);
    const showFounderOffer = isUpsellEligible && isUpsellAllowed;

    // Once per mount: the impression is the screen, not a re-render. Keyed on the button
    // appearing rather than on mount, because the offer is fetched by the dashboard in parallel
    // with the celebration and can land after this screen is up — a button shown without its
    // impression would make this surface look infinitely effective.
    const hasLoggedFounderOfferRef = useRef(false);
    useEffect(() => {
        if (showFounderOffer && !hasLoggedFounderOfferRef.current) {
            hasLoggedFounderOfferRef.current = true;
            logAppEvent('habits_upgrade_nudge_view', {
                source: 'celebration-milestone',
                variant: isFounderOffer ? 'founder' : 'plus',
            });
        }
    }, [showFounderOffer, isFounderOffer]);

    // Once per mount, so the funnel can see how often the companion actually grows.
    useEffect(() => {
        if (celebration.type === 'companion') {
            logAppEvent('habits_companion_stage_up', {
                stage: celebration.stageId,
                stage_index: celebration.stageIndex,
                from_stage: celebration.fromStageId,
            });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        let isMounted = true;
        AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
            if (isMounted) {
                setIsReduceMotionEnabled(enabled);
            }
        }).catch(() => {
            // An unavailable accessibility bridge is not a reason to skip the celebration;
            // fall through to the animated path, which is the default experience.
        });

        const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
            if (isMounted) {
                setIsReduceMotionEnabled(enabled);
            }
        });

        return () => {
            isMounted = false;
            subscription?.remove?.();
        };
    }, []);

    // Haptics + entrance. `triggerRewardCelebration` returns its own cancel function, which has
    // to run on unmount or a queued haptic fires against a screen that is gone.
    useEffect(() => {
        const cancelHaptics = triggerRewardCelebration();

        return () => {
            cancelHaptics?.();
        };
    }, []);

    useEffect(() => {
        if (isReduceMotionEnabled) {
            scaleAnim.setValue(1);
            fadeAnim.setValue(1);
            return undefined;
        }

        const animation = Animated.parallel([
            Animated.spring(scaleAnim, {
                toValue: 1,
                friction: 5,
                tension: 80,
                useNativeDriver: true,
            }),
            Animated.timing(fadeAnim, {
                toValue: 1,
                duration: 320,
                delay: 180,
                easing: Easing.out(Easing.ease),
                useNativeDriver: true,
            }),
        ]);
        animation.start();

        return () => animation.stop();
    }, [isReduceMotionEnabled, scaleAnim, fadeAnim]);

    /**
     * Record that this celebration was seen, then leave. The write is fire-and-forget and its
     * local half is optimistic (see the action): the screen has already been shown, so a failed
     * request must not leave the queue believing it is still owed and re-showing it. The queue
     * is released in the unmount effect below rather than here, so the next celebration cannot
     * mount before this one is actually gone.
     *
     * The exit is deliberately NOT behind a one-shot latch. It used to be: the first press set a
     * flag and then called `goBack()`, and if that pop did not happen — `goBack` is a silent no-op
     * when this screen is the root of the stack, and a throw from the write skipped it entirely —
     * every later press of Continue *and* the hardware back returned early on the flag. The user
     * was left on a screen with no working way out until they killed the app. Now a press is only
     * ignored once the screen has actually lost focus (the pop landed and it is animating out, so
     * a second tap must not pop the screen underneath too).
     */
    const dismiss = useCallback((exit?: ICelebrationExit) => {
        if (hasAcknowledgedRef.current && !navigation.isFocused()) {
            return;
        }

        if (!hasAcknowledgedRef.current) {
            hasAcknowledgedRef.current = true;
            try {
                if (celebration.type === 'companion') {
                    // Remembered on the device, not the server — the companion's stage is
                    // derived there (see utilities/companionCelebration.ts).
                    markStageSeen(celebration.userId, celebration.stageIndex).catch(() => {});
                } else if (celebration.type === 'streak') {
                    // The device zone rides along, as it does on the fetch: the server clamps
                    // `date` to the user's local today and needs the zone to know which day that
                    // is when the account has none saved.
                    markDailyStreakCelebrated(
                        celebration.date,
                        Intl.DateTimeFormat().resolvedOptions().timeZone,
                    )?.catch?.(() => {});
                } else {
                    acknowledgePlacement(celebration.periodId)?.catch?.(() => {});
                }
            } catch {
                // Best-effort, like the rejected-promise case above: nothing about recording the
                // dismissal may keep the user on this screen.
            }
        }

        if (navigation.canGoBack()) {
            navigation.goBack();
        } else {
            // Nothing beneath to return to (the stack was reset under the queue). Land on the
            // brand's home rather than leaving the user here.
            navigation.reset({
                index: 0,
                routes: [{ name: getBrandInitialRouteName(user) || 'HabitsDashboard' }],
            });
        }
        if (exit === 'leaderboard') {
            navigation.navigate('Leaderboard');
        } else if (exit === 'paywall') {
            navigation.navigate('UpgradePaywall', { source: 'celebration-milestone' });
        }
    }, [celebration, markDailyStreakCelebrated, acknowledgePlacement, navigation, user]);

    // Hardware back must count as a dismissal, or the server is never told and the same screen
    // returns on the next foreground.
    useEffect(() => {
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            dismiss();
            return true;
        });

        return () => subscription.remove();
    }, [dismiss]);

    // One release per mount, whatever route the exit took (button, back, or a navigation the
    // user made some other way).
    useEffect(() => () => {
        celebrationQueue.onDismissed();
    }, []);

    const onBonusRevealed = useCallback(() => {
        setIsBonusRevealed(true);
        logAppEvent('habits_daily_bonus_reveal', {
            rarity: dailyBonus?.rarity,
            xp: dailyBonus?.bonusXp,
            tier: dailyBonus?.tier,
            streak: celebration.type === 'streak' ? celebration.streak : undefined,
        });
    }, [celebration, dailyBonus]);

    const onContinue = () => {
        if (dailyBonus && stage === 'celebration') {
            setStage('bonus');
            return;
        }
        dismiss();
    };

    // Centered in the space above the actions. The leaderboard line is always laid out and only
    // faded in on reveal, so the stack does not re-center (and jump) the moment the gems fly.
    const renderBonusStage = () => (dailyBonus ? (
        <View style={themeCelebration.styles.stageCentered}>
            <View style={themeCelebration.styles.center}>
                <Text style={themeCelebration.styles.label}>
                    {translate(getBonusTitleKey(dailyBonus.tier))}
                </Text>
            </View>
            <View style={themeCelebration.styles.hero}>
                <ChameleonCatch
                    bonus={dailyBonus}
                    isReduceMotionEnabled={isReduceMotionEnabled}
                    colors={theme.colors}
                    translate={translate}
                    onRevealed={onBonusRevealed}
                />
            </View>
            <View
                style={[themeCelebration.styles.center, !isBonusRevealed && themeCelebration.styles.hidden]}
                accessibilityElementsHidden={!isBonusRevealed}
                importantForAccessibility={isBonusRevealed ? 'auto' : 'no-hide-descendants'}
            >
                <Text style={themeCelebration.styles.copy}>
                    {translate('pages.celebration.bonus.addedToLeaderboard')}
                </Text>
            </View>
        </View>
    ) : null);

    const renderStreakBody = () => {
        if (celebration.type !== 'streak') {
            return null;
        }

        const frozenDay = celebration.week?.find((day) => day.status === 'frozen');
        let copy: string;
        if (celebration.perfectWeek) {
            copy = translate('pages.celebration.streak.perfectWeek');
        } else if (frozenDay) {
            copy = translate('pages.celebration.streak.freezeSaved', {
                day: translate(`pages.celebration.weekdaysLong.${frozenDay.dow}`),
            });
        } else {
            copy = translate('pages.celebration.streak.default');
        }

        const weekdayLabels = Array.from(
            { length: 7 },
            (_, index) => translate(`pages.celebration.weekdaysShort.${index}`),
        );

        return (
            <>
                <Text style={themeCelebration.styles.bigNumber}>{celebration.streak}</Text>
                <Text style={themeCelebration.styles.label}>
                    {translate('pages.celebration.streak.dayStreak', { count: celebration.streak })}
                </Text>
                {celebration.week?.length ? (
                    <WeekStrip
                        days={celebration.week}
                        dayLabels={weekdayLabels}
                        colors={theme.colors}
                        accessibilityLabel={translate('pages.celebration.streak.weekAccessibility')}
                    />
                ) : null}
                <Text style={themeCelebration.styles.copy}>{copy}</Text>
                {isMilestone ? (
                    <Text style={themeCelebration.styles.copy}>
                        {translate('pages.celebration.streak.milestoneBody', {
                            count: celebration.streak,
                            weeks: Math.round(celebration.streak / 7),
                        })}
                    </Text>
                ) : null}
                {celebration.newLongest ? (
                    <Text style={themeCelebration.styles.copyStrong}>
                        {translate('pages.celebration.streak.newPersonalBest')}
                    </Text>
                ) : null}
            </>
        );
    };

    const renderPlacementBody = () => {
        if (celebration.type !== 'placement') {
            return null;
        }
        const promotedTo = getPlacementLeagueMove(CURRENT_BRAND_VARIATION, celebration) === 'promoted'
            ? resolveLeague(CURRENT_BRAND_VARIATION, celebration.leagueTo)
            : undefined;

        return (
            <>
                <Text style={themeCelebration.styles.bigNumber}>
                    {translate(PLACEMENT_KEYS[celebration.placement] || PLACEMENT_KEYS[3])}
                </Text>
                <Text style={themeCelebration.styles.label}>
                    {translate('pages.celebration.placement.place')}
                </Text>
                <Text style={themeCelebration.styles.copy}>
                    {translate('pages.celebration.placement.subtitle', {
                        period: celebration.periodStart,
                        score: celebration.score,
                        participants: celebration.participants,
                    })}
                </Text>
                {/* A podium finish can only move a user up (or nowhere), so only promotion is
                    said here. Staying put, or a week closed without leagues, says nothing. */}
                {promotedTo ? (
                    <Text style={themeCelebration.styles.copyStrong}>
                        {translate('pages.celebration.placement.promoted', {
                            league: `${promotedTo.emoji} ${translate(getLeagueNameKey(CURRENT_BRAND_VARIATION, promotedTo.id))}`,
                        })}
                    </Text>
                ) : null}
            </>
        );
    };

    const renderCompanionBody = () => {
        if (celebration.type !== 'companion') {
            return null;
        }

        const nextStage = COMPANION_STAGES[celebration.stageIndex + 1];
        const stageName = translate(`components.habitCompanion.stages.${celebration.stageId}.name`);

        return (
            <>
                <Text style={themeCelebration.styles.label}>
                    {translate(celebration.fromStageId === 'egg'
                        ? 'components.habitCompanion.celebration.titleHatched'
                        : 'components.habitCompanion.celebration.title')}
                </Text>
                <Text style={themeCelebration.styles.companionStageName}>{stageName}</Text>
                <Text style={themeCelebration.styles.copy}>
                    {translate('components.habitCompanion.stageOf', {
                        stage: celebration.stageIndex + 1,
                        total: COMPANION_STAGES.length,
                    })}
                </Text>
                <Text style={themeCelebration.styles.copy}>
                    {translate(`components.habitCompanion.stages.${celebration.stageId}.caption`)}
                </Text>
                <Text style={themeCelebration.styles.copyStrong}>
                    {nextStage
                        ? translate('components.habitCompanion.nextStage', {
                            stageName: translate(`components.habitCompanion.stages.${nextStage.id}.name`),
                        })
                        : translate('components.habitCompanion.fullyGrown')}
                </Text>
            </>
        );
    };

    const renderCelebrationHero = () => {
        if (celebration.type === 'streak') {
            return (
                <StreakHero
                    size={isMilestone ? 220 : 160}
                    burst={isMilestone}
                    colors={theme.colors}
                />
            );
        }
        if (celebration.type === 'companion') {
            const stageName = translate(`components.habitCompanion.stages.${celebration.stageId}.name`);
            return (
                <CompanionStageUpHero
                    fromStageId={celebration.fromStageId}
                    stageId={celebration.stageId}
                    themeColors={theme.colors}
                    size={192}
                    isReduceMotionEnabled={isReduceMotionEnabled}
                    accessibilityLabel={translate('components.habitCompanion.a11yLabel', {
                        stageName,
                        stage: celebration.stageIndex + 1,
                        total: COMPANION_STAGES.length,
                    })}
                    accessibilityHint={translate('components.habitCompanion.tapHint')}
                    onRevealed={() => setIsCompanionRevealed(true)}
                />
            );
        }
        return <PlacementHero tier={celebration.placement} colors={theme.colors} />;
    };

    const renderCelebrationBody = () => {
        if (celebration.type === 'streak') return renderStreakBody();
        if (celebration.type === 'companion') return renderCompanionBody();
        return renderPlacementBody();
    };

    const isPlacement = celebration.type === 'placement';
    const isCompanion = celebration.type === 'companion';

    return (
        <>
            <BaseStatusBar therrThemeName={user.settings?.mobileThemeName} />
            <SafeAreaView style={[theme.styles.safeAreaView, { backgroundColor: theme.colors.backgroundGray }]}>
                <View style={themeCelebration.styles.root}>
                    {stage === 'bonus' ? renderBonusStage() : null}
                    {((stage === 'celebration' && (isMilestone || (isCompanion && isCompanionRevealed)))
                        || (stage === 'bonus' && isBonusRevealed && isBigBonus(dailyBonus?.rarity)))
                        && !isReduceMotionEnabled ? (
                        // Wrapped rather than given `pointerEvents` directly: LottieView does
                        // not accept it, and the confetti must not swallow taps on the CTA.
                            <View style={StyleSheet.absoluteFill} pointerEvents="none">
                                <LottieView
                                    source={celebrationConfetti}
                                    resizeMode="cover"
                                    speed={1}
                                    autoPlay
                                    loop={false}
                                    style={StyleSheet.absoluteFill}
                                />
                            </View>
                        ) : null}
                    {stage === 'celebration' ? (
                        <>
                            <Animated.View
                                style={[themeCelebration.styles.hero, { transform: [{ scale: scaleAnim }] }]}
                            >
                                {renderCelebrationHero()}
                            </Animated.View>
                            <Animated.View style={[themeCelebration.styles.center, { opacity: fadeAnim }]}>
                                {renderCelebrationBody()}
                            </Animated.View>
                        </>
                    ) : null}
                    <View style={themeCelebration.styles.actions}>
                        {isPlacement ? (
                            <Pressable
                                onPress={() => dismiss('leaderboard')}
                                accessibilityRole="button"
                                style={[themeCelebration.styles.button, themeCelebration.styles.buttonPrimary]}
                            >
                                <Text style={themeCelebration.styles.buttonPrimaryText}>
                                    {translate('pages.celebration.actions.seeLeaderboard')}
                                </Text>
                            </Pressable>
                        ) : null}
                        {showFounderOffer ? (
                            <Pressable
                                onPress={() => dismiss('paywall')}
                                accessibilityRole="button"
                                style={[themeCelebration.styles.button, themeCelebration.styles.buttonPrimary]}
                            >
                                <Text style={themeCelebration.styles.buttonPrimaryText}>
                                    {/* Names the user's own run (#2 of the 2026-12-09 subscriber
                                        review): "See Plus" asked for a product tour, while the
                                        streak on screen is the thing Plus actually protects. */}
                                    {isFounderOffer
                                        ? translate('pages.celebration.actions.lockInForLife')
                                        : translate('pages.celebration.actions.protectStreakPlus', { count: celebration.streak })}
                                </Text>
                            </Pressable>
                        ) : null}
                        <Pressable
                            onPress={onContinue}
                            accessibilityRole="button"
                            style={[
                                themeCelebration.styles.button,
                                isPlacement || showFounderOffer
                                    ? themeCelebration.styles.buttonSecondary
                                    : themeCelebration.styles.buttonPrimary,
                            ]}
                        >
                            <Text style={isPlacement || showFounderOffer
                                ? themeCelebration.styles.buttonSecondaryText
                                : themeCelebration.styles.buttonPrimaryText}
                            >
                                {translate(isPlacement
                                    ? 'pages.celebration.actions.done'
                                    : 'pages.celebration.actions.continue')}
                            </Text>
                        </Pressable>
                    </View>
                </View>
            </SafeAreaView>
        </>
    );
};

export default connect(mapStateToProps, mapDispatchToProps)(Celebration);
