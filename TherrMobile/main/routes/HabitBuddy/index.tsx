import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import Color from 'color';
import FontAwesome5Icon from 'react-native-vector-icons/FontAwesome5';
import { IUserState } from 'therr-react/types';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';
import BaseStatusBar from '../../components/BaseStatusBar';
import MainButtonMenu from '../../components/ButtonMenu/MainButtonMenu';
import PixelChameleon from '../../components/HabitCompanion/PixelChameleon';
import SpriteLayer, { getSnappedPixelSize } from '../../components/HabitCompanion/SpriteLayer';
import {
    BRANCH_ROWS,
    COMPANION_SPRITES,
    getCompanionPalette,
    getCreatureRows,
    getSilhouettePalette,
    SPRITE_SIZE,
} from '../../components/HabitCompanion/sprites';
import UsersActions from '../../redux/actions/UsersActions';
import { buildStyles } from '../../styles';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { buildStyles as buildHabitBuddyStyles } from '../../styles/habitBuddy';
import { COMPANION_STAGES, getCompanionGrowth, hasCompanionStartDate } from '../../utilities/companionGrowth';
import { getQuestRecords, IQuestRecords } from '../../utilities/buddyQuestScores';
import { getTreatsGiven, saveTreatsGiven } from '../../utilities/companionTreats';
import {
    COMPANION_JINGLE_COUNT,
    getCompanionJingleDurationMs,
    triggerCompanionJingleFeedback,
    triggerCompanionTreatFeedback,
} from '../../utilities/rewardFeedback';
import translator from '../../utilities/translator';

const HERO_SPRITE_SIZE = 192;
const PATH_SPRITE_SIZE = 48;
// How long the buddy keeps smiling after a treat, and how long its reaction stays up.
const HAPPY_AFTER_TREAT_MS = 2400;
const REACTION_VISIBLE_MS = 2600;
const PARTICLE_RISE_MS = 1300;
// A burst of taps should not pile up hundreds of floating views.
const MAX_PARTICLES = 16;
// The en-us/es/fr-ca dictionaries each carry this many lines per reaction.
const TREAT_REACTION_COUNT = 4;
const JINGLE_REACTION_COUNT = 3;

const localStyles = StyleSheet.create({
    particle: {
        position: 'absolute',
    },
    branchLayer: {
        position: 'absolute',
        top: 0,
        left: 0,
    },
});

type ParticleKind = 'heart' | 'music' | 'star';

interface IParticle {
    id: number;
    kind: ParticleKind;
    // Horizontal start offset from center, and drift while rising, in dp.
    offsetX: number;
    driftX: number;
    delayMs: number;
}

interface IFloatingParticleProps {
    particle: IParticle;
    color: string;
    onDone: (id: number) => void;
}

/** One heart / note / star that floats up out of the buddy and fades. */
const FloatingParticle = ({ particle, color, onDone }: IFloatingParticleProps) => {
    const progress = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        const animation = Animated.sequence([
            Animated.delay(particle.delayMs),
            Animated.timing(progress, { toValue: 1, duration: PARTICLE_RISE_MS, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        ]);
        animation.start(({ finished }) => { if (finished) onDone(particle.id); });
        return () => animation.stop();
    }, [particle, progress, onDone]);

    return (
        <Animated.View
            pointerEvents="none"
            style={[localStyles.particle, {
                opacity: progress.interpolate({ inputRange: [0, 0.15, 0.7, 1], outputRange: [0, 1, 1, 0] }),
                transform: [
                    { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [particle.offsetX, particle.offsetX + particle.driftX] }) },
                    { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [10, -HERO_SPRITE_SIZE * 0.7] }) },
                    { scale: progress.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0.4, 1.1, 0.9] }) },
                ],
            }]}
        >
            <FontAwesome5Icon name={particle.kind} size={particle.kind === 'heart' ? 22 : 18} color={color} solid />
        </Animated.View>
    );
};

interface IStaticSpriteProps {
    rows: ReadonlyArray<string>;
    palette: { [key: string]: string };
    branchPalette: { [key: string]: string };
    size: number;
}

/** A still sprite with its branch — the small portraits on the growth path. */
const StaticSprite = ({ rows, palette, branchPalette, size }: IStaticSpriteProps) => {
    const renderSize = getSnappedPixelSize(size) * SPRITE_SIZE;
    return (
        <View style={{ width: renderSize, height: renderSize }}>
            <SpriteLayer rows={BRANCH_ROWS} palette={branchPalette} renderSize={renderSize} style={localStyles.branchLayer} />
            <SpriteLayer rows={rows} palette={palette} renderSize={renderSize} />
        </View>
    );
};

interface IHabitBuddyDispatchProps {
    getMe: Function;
    getMyAchievements: Function;
}

interface IStoreProps extends IHabitBuddyDispatchProps {
    user: IUserState;
}

export interface IHabitBuddyProps extends IStoreProps {
    navigation: any;
}

const mapStateToProps = (state: any) => ({
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    getMe: UsersActions.getMe,
    getMyAchievements: UsersActions.getMyAchievements,
}, dispatch);

/**
 * Habit Buddy — the user's growing chameleon on a page of its own (Friends with Habits).
 *
 * Shows the buddy big, how far it has grown and what the next stage needs, and the whole
 * growth path ahead (stages not yet reached are silhouettes). The toys — a treat that makes
 * it smile, a jingle it dances to — are just for fun: nothing here changes growth, which is
 * derived from achievements and account age in utilities/companionGrowth.ts. Below them,
 * Buddy Quest (routes/BuddyQuest) is a mini game starring the buddy.
 */
export const HabitBuddy = ({ getMe, getMyAchievements, navigation, user }: IHabitBuddyProps) => {
    const themeName = user.settings?.mobileThemeName;
    const locale = user.settings?.locale || 'en-us';
    const userId = user.details?.id;
    const theme = useMemo(() => buildStyles(themeName), [themeName]);
    const themeMenu = useMemo(() => buildMenuStyles(themeName), [themeName]);
    const themeBuddy = useMemo(() => buildHabitBuddyStyles(themeName), [themeName]);
    const { styles, colors } = themeBuddy;
    const translate = useCallback((key: string, params?: any) => translator(locale, key, params), [locale]);

    const [isHappy, setIsHappy] = useState(false);
    const [hopSignal, setHopSignal] = useState(0);
    const [danceSignal, setDanceSignal] = useState(0);
    const [jingleIndex, setJingleIndex] = useState(0);
    const [danceDurationMs, setDanceDurationMs] = useState(1600);
    const [reaction, setReaction] = useState<string | null>(null);
    const [particles, setParticles] = useState<IParticle[]>([]);
    const [treatsGiven, setTreatsGiven] = useState(0);
    const [questRecords, setQuestRecords] = useState<IQuestRecords>({ top: [], wins: 0 });
    const [isReduceMotion, setIsReduceMotion] = useState(false);
    const happyTimeoutId = useRef<ReturnType<typeof setTimeout> | null>(null);
    const reactionTimeoutId = useRef<ReturnType<typeof setTimeout> | null>(null);
    const cancelTreatHaptics = useRef<(() => void) | null>(null);
    const nextParticleId = useRef(1);

    const growth = getCompanionGrowth({
        achievements: user.achievements,
        accountCreatedAt: user.details?.createdAt,
        brandMemberships: user.details?.brandVariations,
        brandVariation: CURRENT_BRAND_VARIATION,
    });
    const { stage, stageIndex, stageCount, nextStage, nextAchievements, nextAccountAge, progressToNext } = growth;
    const isEgg = stage.id === 'egg';
    const stageName = translate(`components.habitCompanion.stages.${stage.id}.name`);

    useEffect(() => {
        navigation.setOptions({ title: translate('pages.habitBuddy.headerTitle') });
    }, [navigation, translate]);

    useEffect(() => {
        getMyAchievements()?.catch?.((err) => console.log(`Failed to fetch achievements: ${err?.message}`));
        // "Days together" counts from this app's first-seen date in user.details.brandVariations.
        // Older sessions lack it, and the login response is read before the login records it.
        if (!user.details?.createdAt || !hasCompanionStartDate(user.details?.brandVariations, CURRENT_BRAND_VARIATION)) {
            getMe()?.catch?.((err) => console.log(`Failed to fetch me: ${err?.message}`));
        }
        // Fetch once on open; the store updates re-render the page.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        let isMounted = true;
        // A new account starts from its own count, never the previous one's.
        setTreatsGiven(0);
        getTreatsGiven(userId).then((count) => {
            if (!isMounted) return;
            // Merge rather than replace: a treat tapped before this read resolved was counted
            // from 0 and saved over the stored total, so add the taps made meanwhile and save again.
            setTreatsGiven((prev) => {
                const merged = count + prev;
                if (prev > 0) saveTreatsGiven(userId, merged);
                return merged;
            });
        });
        return () => { isMounted = false; };
    }, [userId]);

    // Buddy Quest keeps its records on this device (utilities/buddyQuestScores.ts). Read them again
    // each time the page regains focus, so a high score set in the game shows on the way back.
    useEffect(() => {
        let isMounted = true;
        const loadQuestRecords = () => {
            getQuestRecords(userId).then((stored) => { if (isMounted) setQuestRecords(stored); });
        };
        setQuestRecords({ top: [], wins: 0 });
        loadQuestRecords();
        const unsubscribeFocus = navigation.addListener?.('focus', loadQuestRecords);
        return () => {
            isMounted = false;
            unsubscribeFocus?.();
        };
    }, [navigation, userId]);

    useEffect(() => {
        let isMounted = true;
        AccessibilityInfo.isReduceMotionEnabled()
            .then((enabled) => { if (isMounted) setIsReduceMotion(!!enabled); })
            .catch(() => { /* Treat an unanswered query as motion allowed. */ });
        const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
            setIsReduceMotion(!!enabled);
        });
        return () => {
            isMounted = false;
            subscription?.remove();
        };
    }, []);

    useEffect(() => () => {
        if (happyTimeoutId.current) clearTimeout(happyTimeoutId.current);
        if (reactionTimeoutId.current) clearTimeout(reactionTimeoutId.current);
        cancelTreatHaptics.current?.();
    }, []);

    const smileFor = (ms: number) => {
        setIsHappy(true);
        if (happyTimeoutId.current) clearTimeout(happyTimeoutId.current);
        happyTimeoutId.current = setTimeout(() => setIsHappy(false), ms);
    };

    const say = (text: string) => {
        setReaction(text);
        // Android reads the bubble through its accessibilityLiveRegion; announcing it too made
        // TalkBack say every reaction twice. iOS ignores live regions, so it needs the announce.
        if (Platform.OS === 'ios') {
            AccessibilityInfo.announceForAccessibility(text);
        }
        if (reactionTimeoutId.current) clearTimeout(reactionTimeoutId.current);
        reactionTimeoutId.current = setTimeout(() => setReaction(null), REACTION_VISIBLE_MS);
    };

    const burst = (kind: ParticleKind, count: number) => {
        if (isReduceMotion) return;
        const added: IParticle[] = Array.from({ length: count }, (_, i) => ({
            id: nextParticleId.current++,
            kind,
            offsetX: (Math.random() - 0.5) * HERO_SPRITE_SIZE * 0.6,
            driftX: (Math.random() - 0.5) * 40,
            delayMs: i * 120,
        }));
        setParticles((prev) => [...prev, ...added].slice(-MAX_PARTICLES));
    };

    const removeParticle = useCallback((id: number) => {
        setParticles((prev) => prev.filter((p) => p.id !== id));
    }, []);

    const pickLine = (prefix: string, count: number) => translate(`${prefix}${1 + Math.floor(Math.random() * count)}`);

    const giveTreat = () => {
        cancelTreatHaptics.current?.();
        cancelTreatHaptics.current = triggerCompanionTreatFeedback();
        smileFor(HAPPY_AFTER_TREAT_MS);
        setHopSignal((n) => n + 1);
        burst('heart', 4);
        say(isEgg
            ? translate('pages.habitBuddy.reactions.eggTreat')
            : pickLine('pages.habitBuddy.reactions.treat', TREAT_REACTION_COUNT));
        setTreatsGiven((prev) => {
            const next = prev + 1;
            saveTreatsGiven(userId, next);
            return next;
        });
    };

    const playJingle = () => {
        const durationMs = getCompanionJingleDurationMs(jingleIndex);
        triggerCompanionJingleFeedback(jingleIndex);
        setJingleIndex((prev) => (prev + 1) % COMPANION_JINGLE_COUNT);
        setDanceDurationMs(durationMs);
        setDanceSignal((n) => n + 1);
        smileFor(durationMs + 400);
        burst('music', 5);
        say(isEgg
            ? translate('pages.habitBuddy.reactions.eggJingle')
            : pickLine('pages.habitBuddy.reactions.jingle', JINGLE_REACTION_COUNT));
    };

    const silhouetteTone = useMemo(
        () => new Color(colors.onSurfaceMuted).mix(new Color(colors.surface), 0.55).hex(),
        [colors],
    );
    const branchPalette = useMemo(() => getCompanionPalette(colors), [colors]);
    const silhouettePalette = useMemo(() => getSilhouettePalette(colors, silhouetteTone), [colors, silhouetteTone]);

    // `isOutlined` is the quieter third style, for the game below the two toys.
    const renderAction = (label: string, icon: string, onPress: () => void, isSecondary = false, isOutlined = false) => (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={onPress}
            style={({ pressed }) => [
                styles.actionButton,
                isSecondary && styles.actionButtonSecondary,
                isOutlined && styles.actionButtonOutlined,
                pressed && styles.actionButtonPressed,
            ]}
        >
            <FontAwesome5Icon
                name={icon}
                size={16}
                color={(isSecondary && colors.onAccent) || (isOutlined && colors.brand) || colors.onBrand}
                solid
            />
            <Text
                style={[
                    styles.actionButtonText,
                    isSecondary && styles.actionButtonTextSecondary,
                    isOutlined && styles.actionButtonTextOutlined,
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
            >
                {label}
            </Text>
        </Pressable>
    );

    const renderStat = (value: number, label: string) => (
        <View style={styles.stat} accessible accessibilityLabel={`${value} ${label}`}>
            <Text style={styles.statValue}>{value}</Text>
            <Text style={styles.statLabel} numberOfLines={2}>{label}</Text>
        </View>
    );

    return (
        <>
            <BaseStatusBar therrThemeName={themeName} />
            <SafeAreaView edges={[]} style={[theme.styles.safeAreaView, { backgroundColor: theme.colors.backgroundGray }]}>
                <ScrollView
                    style={[theme.styles.body, { backgroundColor: theme.colors.backgroundGray }]}
                    contentContainerStyle={styles.scrollContent}
                >
                    <View style={styles.heroCard}>
                        <View style={styles.speechBubbleSlot} accessibilityLiveRegion="polite">
                            {!!reaction && (
                                <View style={styles.speechBubble}>
                                    <Text style={styles.speechBubbleText}>{reaction}</Text>
                                </View>
                            )}
                        </View>
                        <View style={styles.spriteStage}>
                            <PixelChameleon
                                stageId={stage.id}
                                themeColors={colors}
                                size={HERO_SPRITE_SIZE}
                                expression={isHappy ? 'happy' : 'neutral'}
                                hopSignal={hopSignal}
                                danceSignal={danceSignal}
                                danceDurationMs={danceDurationMs}
                                accessibilityLabel={translate('components.habitCompanion.a11yLabel', {
                                    stageName,
                                    stage: stageIndex + 1,
                                    total: stageCount,
                                })}
                                accessibilityHint={translate('components.habitCompanion.tapHint')}
                            />
                            <View style={styles.particleLayer} pointerEvents="none">
                                {particles.map((particle) => (
                                    <FloatingParticle
                                        key={particle.id}
                                        particle={particle}
                                        color={particle.kind === 'heart' ? colors.accentRed : colors.brand}
                                        onDone={removeParticle}
                                    />
                                ))}
                            </View>
                        </View>
                        <Text style={styles.tapHint}>{translate('components.habitCompanion.tapHint')}</Text>
                        <Text style={styles.heroOverline}>{translate('components.habitCompanion.overline')}</Text>
                        <Text style={styles.heroStageName}>{stageName}</Text>
                        <Text style={styles.heroStageOf}>
                            {translate('components.habitCompanion.stageOf', { stage: stageIndex + 1, total: stageCount })}
                        </Text>
                        <Text style={styles.heroCaption}>
                            {nextStage
                                ? translate(`components.habitCompanion.stages.${stage.id}.caption`)
                                : translate('components.habitCompanion.fullyGrown')}
                        </Text>
                    </View>

                    <View style={styles.actionsRow}>
                        {renderAction(translate('pages.habitBuddy.actions.giveTreat'), 'cookie-bite', giveTreat)}
                        {renderAction(translate('pages.habitBuddy.actions.playJingle'), 'music', playJingle, true)}
                    </View>
                    <View style={styles.actionsRow}>
                        {renderAction(translate('pages.habitBuddy.actions.playQuest'), 'gamepad', () => navigation.navigate('BuddyQuest'), false, true)}
                    </View>
                    <Text style={styles.questRecord}>
                        {questRecords.top[0]
                            ? translate('pages.habitBuddy.quest.record', { score: questRecords.top[0].score, wins: questRecords.wins })
                            : translate('pages.habitBuddy.quest.noWins')}
                    </Text>

                    <View style={styles.statsRow}>
                        {renderStat(growth.completedAchievements, translate('pages.habitBuddy.stats.achievements'))}
                        <View style={styles.statDivider} />
                        {renderStat(growth.accountAgeDays, translate('pages.habitBuddy.stats.daysTogether'))}
                        <View style={styles.statDivider} />
                        {renderStat(treatsGiven, translate('pages.habitBuddy.stats.treatsGiven'))}
                    </View>

                    <View style={styles.card}>
                        <Text style={styles.cardTitle}>{translate('pages.habitBuddy.nextStageTitle')}</Text>
                        {nextStage && nextAchievements && nextAccountAge ? (
                            <>
                                <Text style={styles.nextStageName}>
                                    {translate(`components.habitCompanion.stages.${nextStage.id}.name`)}
                                </Text>
                                <View
                                    style={styles.progressTrack}
                                    accessibilityRole="progressbar"
                                    accessibilityValue={{ min: 0, max: 100, now: Math.round(progressToNext * 100) }}
                                >
                                    <View style={[styles.progressFill, { width: `${progressToNext * 100}%` }]} />
                                </View>
                                <Text style={[styles.requirement, nextAchievements.isMet && styles.requirementMet]}>
                                    {translate('components.habitCompanion.achievementsProgress', {
                                        count: Math.min(nextAchievements.current, nextAchievements.required),
                                        total: nextAchievements.required,
                                    })}
                                </Text>
                                {nextAccountAge.required > 0 && (
                                    <Text style={[styles.requirement, nextAccountAge.isMet && styles.requirementMet]}>
                                        {translate('components.habitCompanion.daysProgress', {
                                            count: Math.min(nextAccountAge.current, nextAccountAge.required),
                                            total: nextAccountAge.required,
                                        })}
                                    </Text>
                                )}
                            </>
                        ) : (
                            <Text style={styles.fullyGrownText}>{translate('components.habitCompanion.fullyGrown')}</Text>
                        )}
                    </View>

                    <View style={styles.card}>
                        <Text style={styles.cardTitle}>{translate('pages.habitBuddy.growthPathTitle')}</Text>
                        {COMPANION_STAGES.map((pathStage, index) => {
                            const isReached = index <= stageIndex;
                            const isCurrent = index === stageIndex;
                            const rows = getCreatureRows(COMPANION_SPRITES[pathStage.id]);
                            let detail = translate('pages.habitBuddy.path.reached');
                            if (!isReached) {
                                detail = pathStage.minAccountAgeDays > 0
                                    ? translate('pages.habitBuddy.path.requirements', {
                                        achievements: pathStage.minAchievements,
                                        days: pathStage.minAccountAgeDays,
                                    })
                                    : translate('pages.habitBuddy.path.requirementsAchievementsOnly', {
                                        achievements: pathStage.minAchievements,
                                    });
                            }
                            return (
                                <View
                                    key={pathStage.id}
                                    style={[styles.pathRow, index > 0 && styles.pathRowDivider]}
                                >
                                    <View style={[styles.pathSpriteWell, isCurrent && styles.pathSpriteWellCurrent]}>
                                        <StaticSprite
                                            rows={rows}
                                            palette={isReached ? branchPalette : silhouettePalette}
                                            branchPalette={branchPalette}
                                            size={PATH_SPRITE_SIZE}
                                        />
                                    </View>
                                    <View style={styles.pathText}>
                                        <Text style={[styles.pathName, !isReached && styles.pathNameLocked]}>
                                            {translate(`components.habitCompanion.stages.${pathStage.id}.name`)}
                                        </Text>
                                        <Text style={styles.pathDetail}>{detail}</Text>
                                    </View>
                                    {isCurrent && (
                                        <View style={styles.pathBadge}>
                                            <Text style={styles.pathBadgeText}>{translate('pages.habitBuddy.path.now')}</Text>
                                        </View>
                                    )}
                                </View>
                            );
                        })}
                    </View>

                    <Pressable
                        accessibilityRole="link"
                        onPress={() => navigation.navigate('Achievements')}
                        style={({ pressed }) => [styles.achievementsLink, pressed && { opacity: 0.7 }]}
                    >
                        <Text style={styles.achievementsLinkText}>{translate('pages.habitBuddy.viewAchievements')}</Text>
                        <FontAwesome5Icon name="chevron-right" size={14} color={colors.brand} />
                    </Pressable>
                </ScrollView>
            </SafeAreaView>
            <MainButtonMenu
                navigation={navigation}
                translate={translate}
                user={user}
                themeMenu={themeMenu}
            />
        </>
    );
};

export default connect(mapStateToProps, mapDispatchToProps)(HabitBuddy);
