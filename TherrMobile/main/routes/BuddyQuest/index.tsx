import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    AccessibilityInfo,
    AppState,
    LayoutChangeEvent,
    Pressable,
    Text,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { connect } from 'react-redux';
import FontAwesome5Icon from 'react-native-vector-icons/FontAwesome5';
import { IUserState } from 'therr-react/types';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';
import BaseStatusBar from '../../components/BaseStatusBar';
import { COMPANION_SPRITES, getCompanionPalette, getCreatureRows } from '../../components/HabitCompanion/sprites';
import { buildStyles } from '../../styles/buddyQuest';
import BuddyQuestService from '../../utilities/BuddyQuestService';
import { getQuestRecords, IQuestRecords, recordQuestWin } from '../../utilities/buddyQuestScores';
import { logQuestStarted, logQuestWon, QuestStartSource } from '../../utilities/buddyQuestAnalytics';
import { getCompanionGrowth } from '../../utilities/companionGrowth';
import getDeviceTimeZone from '../../utilities/deviceTimeZone';
import { triggerQuestFeedback } from '../../utilities/rewardFeedback';
import translator from '../../utilities/translator';
import { cropToSquare, QUEST_BIOME_COLORS, RELIC_ART } from './art';
import {
    computeQuestScore,
    createQuestState,
    IQuestScore,
    IQuestState,
    QUEST_START_HEARTS,
    QuestEvent,
    queueQuestInput,
    tickQuest,
} from './engine';
import { DIRECTION_DELTAS, generateQuestLevel, QUEST_RELIC_COUNT, QuestDirection } from './level';
import QuestBoard, { IQuestPoof } from './QuestBoard';
import { QuestActionButton, QuestDpad } from './QuestControls';
import PixelSprite from './PixelSprite';

// The game advances 20 times a second; movement glides between tiles, so this reads smooth.
const TICK_MS = 50;
const MESSAGE_VISIBLE_MS = 2400;
const BOARD_BORDER = 3;
const HUD_RELIC_SIZE = 22;
const READY_BUDDY_SIZE = 72;

type Phase = 'ready' | 'playing' | 'paused' | 'won' | 'lost';
type BonusStatus = 'idle' | 'pending' | 'awarded' | 'already' | 'failed';

interface IWinResult {
    score: IQuestScore;
    elapsedMs: number;
    enemiesDefeated: number;
    isNewBest: boolean;
}

const formatClock = (ms: number) => {
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
};

/** A fresh seed per play: the clock, stirred with Math.random so two quick taps differ too. */
// eslint-disable-next-line no-bitwise
const newSeed = () => ((Date.now() ^ Math.floor(Math.random() * 0xFFFFFFFF)) >>> 0);

interface IStoreProps {
    user: IUserState;
}

export interface IBuddyQuestProps extends IStoreProps {
    navigation: any;
}

const mapStateToProps = (state: any) => ({
    user: state.user,
});

/**
 * Buddy Quest — the habit buddy's mini game (Friends with Habits), opened from the Habit Buddy
 * screen.
 *
 * Every play is a new map (level.ts): find the three relics hidden in chests and carry them to
 * the Great Branch, past bad habits that wander, chase and pace the paths. The hero is the
 * user's own buddy at its current growth stage. A win scores points for speed and for each bad
 * habit beaten (high scores stay on the device), and earns one bonus XP on the weekly
 * leaderboard, once a day — the server decides whether today's is still to be had.
 */
export const BuddyQuest = ({ navigation, user }: IBuddyQuestProps) => {
    const themeName = user.settings?.mobileThemeName;
    const locale = user.settings?.locale || 'en-us';
    const userId = user.details?.id;
    const themeQuest = useMemo(() => buildStyles(themeName), [themeName]);
    const { styles, colors } = themeQuest;
    const translate = useCallback((key: string, params?: any) => translator(locale, key, params), [locale]);

    const growth = getCompanionGrowth({
        achievements: user.achievements,
        accountCreatedAt: user.details?.createdAt,
        brandMemberships: user.details?.brandVariations,
        brandVariation: CURRENT_BRAND_VARIATION,
    });
    const stageId = growth.stage.id;
    const heroRows = useMemo(() => cropToSquare(getCreatureRows(COMPANION_SPRITES[stageId] || COMPANION_SPRITES.egg)), [stageId]);
    const heroPalette = useMemo(() => getCompanionPalette(colors), [colors]);

    const stateRef = useRef<IQuestState | null>(null);
    const heldDirectionRef = useRef<QuestDirection | null>(null);
    const isMountedRef = useRef(true);
    const messageTimeoutId = useRef<ReturnType<typeof setTimeout> | null>(null);
    const poofTimeoutIds = useRef<ReturnType<typeof setTimeout>[]>([]);
    const cancelCelebration = useRef<(() => void) | null>(null);
    const nextPoofId = useRef(1);

    const [phase, setPhase] = useState<Phase>('ready');
    const phaseRef = useRef<Phase>(phase);
    phaseRef.current = phase;
    // Bumped by every tick that changed something; the board reads the state from the ref.
    const [, setFrame] = useState(0);
    const [message, setMessage] = useState<string | null>(null);
    const [records, setRecords] = useState<IQuestRecords>({ top: [], wins: 0 });
    const [result, setResult] = useState<IWinResult | null>(null);
    const [bonus, setBonus] = useState<BonusStatus>('idle');
    const [boardBox, setBoardBox] = useState({ width: 0, height: 0 });
    const [poofs, setPoofs] = useState<IQuestPoof[]>([]);
    const [jumpCount, setJumpCount] = useState(0);
    const [activeDirection, setActiveDirection] = useState<QuestDirection | null>(null);
    const [isReduceMotion, setIsReduceMotion] = useState(false);

    if (!stateRef.current) {
        stateRef.current = createQuestState(generateQuestLevel(newSeed()));
    }
    const state = stateRef.current;

    useEffect(() => {
        navigation.setOptions({ title: translate('pages.buddyQuest.headerTitle') });
    }, [navigation, translate]);

    useEffect(() => {
        let isMounted = true;
        getQuestRecords(userId).then((stored) => { if (isMounted) setRecords(stored); });
        return () => { isMounted = false; };
    }, [userId]);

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

    useEffect(() => {
        isMountedRef.current = true;
        // The same array for the screen's life: poofs push into it, so read it at cleanup.
        const pendingPoofs = poofTimeoutIds.current;
        return () => {
            isMountedRef.current = false;
            if (messageTimeoutId.current) clearTimeout(messageTimeoutId.current);
            pendingPoofs.forEach((timeoutId) => clearTimeout(timeoutId));
            cancelCelebration.current?.();
        };
    }, []);

    const releaseControls = () => {
        heldDirectionRef.current = null;
        setActiveDirection(null);
    };

    const pause = useCallback(() => {
        if (phaseRef.current === 'playing') {
            heldDirectionRef.current = null;
            setActiveDirection(null);
            setPhase('paused');
        }
    }, []);

    // Leaving the screen or the app pauses the game rather than letting the bad habits win.
    useEffect(() => {
        const appStateSubscription = AppState.addEventListener('change', (nextState) => {
            if (nextState !== 'active') pause();
        });
        const unsubscribeBlur = navigation.addListener?.('blur', pause);
        return () => {
            appStateSubscription?.remove();
            if (typeof unsubscribeBlur === 'function') unsubscribeBlur();
        };
    }, [navigation, pause]);

    const say = (text: string) => {
        setMessage(text);
        if (messageTimeoutId.current) clearTimeout(messageTimeoutId.current);
        messageTimeoutId.current = setTimeout(() => setMessage(null), MESSAGE_VISIBLE_MS);
    };

    const addPoof = (x: number, y: number) => {
        if (isReduceMotion) return;
        const id = nextPoofId.current++;
        setPoofs((prev) => [...prev, { id, x, y }]);
        poofTimeoutIds.current.push(setTimeout(() => {
            setPoofs((prev) => prev.filter((poof) => poof.id !== id));
        }, 450));
    };

    const finishWin = (finished: IQuestState) => {
        const score = computeQuestScore(finished);
        setResult({
            score,
            elapsedMs: finished.elapsedMs,
            enemiesDefeated: finished.enemiesDefeated,
            isNewBest: false,
        });
        setPhase('won');
        releaseControls();
        logQuestWon({
            score: score.total,
            durationMs: finished.elapsedMs,
            enemiesDefeated: finished.enemiesDefeated,
            heartsLeft: finished.player.hearts,
            biome: finished.level.biome,
            buddyStage: stageId,
        });
        cancelCelebration.current?.();
        cancelCelebration.current = triggerQuestFeedback('won');

        recordQuestWin(userId, {
            score: score.total,
            durationMs: Math.round(finished.elapsedMs),
            enemiesDefeated: finished.enemiesDefeated,
            at: new Date().toISOString(),
        }).then(({ records: next, isNewBest }) => {
            if (!isMountedRef.current) return;
            setRecords(next);
            setResult((prev) => (prev ? { ...prev, isNewBest } : prev));
        });

        setBonus('pending');
        BuddyQuestService.completeQuest({
            timeZone: getDeviceTimeZone(),
            score: score.total,
            durationMs: Math.round(finished.elapsedMs),
            enemiesDefeated: finished.enemiesDefeated,
        })
            .then((response) => {
                if (isMountedRef.current) setBonus(response?.data?.awarded ? 'awarded' : 'already');
            })
            .catch(() => {
                if (isMountedRef.current) setBonus('failed');
            });
    };

    const relicName = (relicIndex: number) => translate(`pages.buddyQuest.relics.${state.level.relics[relicIndex]}`);

    const handleEvents = (events: QuestEvent[]) => {
        const current = stateRef.current;
        if (!current) return;
        events.forEach((event) => {
            switch (event.type) {
                case 'fire':
                    triggerQuestFeedback('fire');
                    break;
                case 'jump':
                    triggerQuestFeedback('jump');
                    setJumpCount((n) => n + 1);
                    break;
                case 'burn':
                    addPoof(event.x, event.y);
                    break;
                case 'defeat':
                    triggerQuestFeedback('defeat');
                    addPoof(event.x, event.y);
                    say(translate('pages.buddyQuest.messages.defeated', {
                        enemy: translate(`pages.buddyQuest.enemies.${event.kind}`),
                    }));
                    break;
                case 'relic':
                    triggerQuestFeedback('relic');
                    say(event.collected >= QUEST_RELIC_COUNT
                        ? translate('pages.buddyQuest.messages.allRelics', { relic: relicName(event.relicIndex) })
                        : translate('pages.buddyQuest.messages.foundRelic', {
                            relic: relicName(event.relicIndex),
                            count: event.collected,
                            total: QUEST_RELIC_COUNT,
                        }));
                    break;
                case 'hurt':
                    triggerQuestFeedback('hurt');
                    if (event.hearts > 0) {
                        say(translate(event.hearts === 1 ? 'pages.buddyQuest.messages.lastHeart' : 'pages.buddyQuest.messages.hurt'));
                    }
                    break;
                case 'needRelics':
                    say(translate('pages.buddyQuest.messages.needRelics', { count: event.collected, total: QUEST_RELIC_COUNT }));
                    break;
                case 'won':
                    finishWin(current);
                    break;
                case 'lost':
                    triggerQuestFeedback('lost');
                    releaseControls();
                    setPhase('lost');
                    break;
                default:
                    break;
            }
        });
    };
    // The loop below lives across renders; it always calls the latest handler.
    const handleEventsRef = useRef(handleEvents);
    handleEventsRef.current = handleEvents;

    useEffect(() => {
        if (phase !== 'playing') return undefined;
        let last = Date.now();
        const intervalId = setInterval(() => {
            const current = stateRef.current;
            if (!current) return;
            const now = Date.now();
            const events = tickQuest(current, { heldDirection: heldDirectionRef.current }, now - last);
            last = now;
            if (events.length) handleEventsRef.current(events);
            setFrame((n) => n + 1);
        }, TICK_MS);
        return () => clearInterval(intervalId);
    }, [phase]);

    const startFirstRun = () => {
        logQuestStarted({ source: 'ready', biome: state.level.biome, buddyStage: stageId });
        setPhase('playing');
    };

    const startNewMap = (source: QuestStartSource) => {
        const next = createQuestState(generateQuestLevel(newSeed()));
        stateRef.current = next;
        logQuestStarted({ source, biome: next.level.biome, buddyStage: stageId });
        cancelCelebration.current?.();
        setResult(null);
        setBonus('idle');
        setMessage(null);
        setPoofs([]);
        releaseControls();
        setPhase('playing');
    };

    const onDirection = (direction: QuestDirection | null) => {
        if (direction === heldDirectionRef.current) return;
        heldDirectionRef.current = direction;
        setActiveDirection(direction);
        if (direction && phaseRef.current === 'playing' && stateRef.current) {
            queueQuestInput(stateRef.current, direction);
        }
    };

    const onStep = (direction: QuestDirection) => {
        if (phaseRef.current === 'playing' && stateRef.current) queueQuestInput(stateRef.current, direction);
    };

    const onButton = (button: 'fire' | 'action') => {
        if (phaseRef.current === 'playing' && stateRef.current) queueQuestInput(stateRef.current, button);
    };

    const onBoardLayout = (event: LayoutChangeEvent) => {
        const { width, height } = event.nativeEvent.layout;
        setBoardBox((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };

    const tileSize = Math.max(8, Math.floor(Math.min(
        (boardBox.width - (BOARD_BORDER * 2)) / state.level.width,
        (boardBox.height - (BOARD_BORDER * 2)) / state.level.height,
    )));

    const { player } = state;
    const front = { x: player.x + DIRECTION_DELTAS[player.facing].x, y: player.y + DIRECTION_DELTAS[player.facing].y };
    const isFacingChest = state.chests.some((chest) => !chest.isOpen && chest.x === front.x && chest.y === front.y);
    const actionLabel = translate(isFacingChest ? 'pages.buddyQuest.controls.open' : 'pages.buddyQuest.controls.jump');
    const biomeColors = QUEST_BIOME_COLORS[state.level.biome];
    const bestScore = records.top[0]?.score;
    const isRelicCollected = (relicIndex: number) => state.chests.some((chest) => chest.relicIndex === relicIndex && chest.isOpen);

    const renderButton = (label: string, onPress: () => void, isPrimary = true) => (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={onPress}
            style={({ pressed }) => [isPrimary ? styles.primaryButton : styles.secondaryButton, pressed && styles.buttonPressed]}
        >
            <Text style={isPrimary ? styles.primaryButtonText : styles.secondaryButtonText}>{label}</Text>
        </Pressable>
    );

    const backToBuddy = () => navigation.goBack();

    const renderScoreRow = (label: string, value: number) => (
        <View style={styles.scoreRow}>
            <Text style={styles.scoreLabel}>{label}</Text>
            <Text style={styles.scoreValue}>{value}</Text>
        </View>
    );

    const renderOverlay = () => {
        if (phase === 'playing') return null;
        let content: React.ReactNode = null;

        if (phase === 'ready') {
            content = (
                <>
                    <PixelSprite rows={heroRows} palette={heroPalette} size={READY_BUDDY_SIZE} />
                    <Text style={styles.cardTitle} accessibilityRole="header">{translate('pages.buddyQuest.ready.title')}</Text>
                    <Text style={styles.cardBody}>{translate('pages.buddyQuest.ready.body')}</Text>
                    <Text style={styles.cardHint}>{translate('pages.buddyQuest.ready.controls')}</Text>
                    <Text style={styles.cardHighlight}>{translate('pages.buddyQuest.ready.bonus')}</Text>
                    {bestScore !== undefined && (
                        <Text style={styles.cardHint}>{translate('pages.buddyQuest.ready.best', { score: bestScore })}</Text>
                    )}
                    <View style={styles.cardButtons}>
                        {renderButton(translate('pages.buddyQuest.ready.start'), startFirstRun)}
                    </View>
                </>
            );
        } else if (phase === 'paused') {
            content = (
                <>
                    <Text style={styles.cardTitle} accessibilityRole="header">{translate('pages.buddyQuest.paused.title')}</Text>
                    <View style={styles.cardButtons}>
                        {renderButton(translate('pages.buddyQuest.paused.resume'), () => setPhase('playing'))}
                        {renderButton(translate('pages.buddyQuest.paused.newMap'), () => startNewMap('new_map'), false)}
                    </View>
                </>
            );
        } else if (phase === 'won' && result) {
            const bonusKey = {
                idle: 'bonusPending',
                pending: 'bonusPending',
                awarded: 'bonusAwarded',
                already: 'bonusAlready',
                failed: 'bonusFailed',
            }[bonus];
            content = (
                <>
                    <PixelSprite rows={heroRows} palette={heroPalette} size={READY_BUDDY_SIZE} />
                    <Text style={styles.cardTitle} accessibilityRole="header">{translate('pages.buddyQuest.won.title')}</Text>
                    {renderScoreRow(translate('pages.buddyQuest.won.completion'), result.score.completion)}
                    {renderScoreRow(
                        translate('pages.buddyQuest.won.speed', { time: formatClock(result.elapsedMs) }),
                        result.score.speedBonus,
                    )}
                    {renderScoreRow(
                        translate('pages.buddyQuest.won.enemies', { count: result.enemiesDefeated }),
                        result.score.enemyBonus,
                    )}
                    <View style={[styles.scoreRow, styles.scoreTotalRow]}>
                        <Text style={styles.scoreTotal}>{translate('pages.buddyQuest.won.total')}</Text>
                        <Text style={styles.scoreTotal}>{result.score.total}</Text>
                    </View>
                    {result.isNewBest
                        ? <Text style={styles.newBest}>{translate('pages.buddyQuest.won.newBest')}</Text>
                        : bestScore !== undefined && (
                            <Text style={styles.cardHint}>{translate('pages.buddyQuest.won.best', { score: bestScore })}</Text>
                        )}
                    <Text
                        style={[styles.bonusText, bonus === 'awarded' && styles.bonusTextAwarded]}
                        accessibilityLiveRegion="polite"
                    >
                        {translate(`pages.buddyQuest.won.${bonusKey}`)}
                    </Text>
                    <View style={styles.cardButtons}>
                        {renderButton(translate('pages.buddyQuest.won.playAgain'), () => startNewMap('play_again'))}
                        {renderButton(translate('pages.buddyQuest.won.back'), backToBuddy, false)}
                    </View>
                </>
            );
        } else if (phase === 'lost') {
            content = (
                <>
                    <Text style={styles.cardTitle} accessibilityRole="header">{translate('pages.buddyQuest.lost.title')}</Text>
                    <Text style={styles.cardBody}>{translate('pages.buddyQuest.lost.body')}</Text>
                    <View style={styles.cardButtons}>
                        {renderButton(translate('pages.buddyQuest.lost.tryAgain'), () => startNewMap('try_again'))}
                        {renderButton(translate('pages.buddyQuest.lost.back'), backToBuddy, false)}
                    </View>
                </>
            );
        }

        return (
            <View style={styles.overlay}>
                <View style={styles.card}>{content}</View>
            </View>
        );
    };

    return (
        <>
            <BaseStatusBar therrThemeName={themeName} />
            {/* No bottom button menu on this screen, so it pads the bottom inset itself. */}
            <SafeAreaView edges={['bottom']} style={styles.container}>
                <View style={styles.hud}>
                    <View
                        style={styles.hudGroup}
                        accessible
                        accessibilityLabel={translate('pages.buddyQuest.hud.hearts', { count: player.hearts, total: QUEST_START_HEARTS })}
                    >
                        {Array.from({ length: QUEST_START_HEARTS }, (_, i) => (
                            <FontAwesome5Icon
                                key={`heart-${i}`}
                                name="heart"
                                size={18}
                                solid
                                color={i < player.hearts ? colors.accentRed : colors.border}
                            />
                        ))}
                    </View>
                    <View
                        style={styles.hudGroup}
                        accessible
                        accessibilityLabel={translate('pages.buddyQuest.hud.relics', { count: state.relicsCollected, total: QUEST_RELIC_COUNT })}
                    >
                        {state.level.relics.map((relicId, index) => (
                            <View key={relicId} style={[styles.relicSlot, !isRelicCollected(index) && styles.relicSlotMissing]}>
                                <PixelSprite rows={RELIC_ART[relicId].rows} palette={RELIC_ART[relicId].palette} size={HUD_RELIC_SIZE} />
                            </View>
                        ))}
                    </View>
                    <View style={styles.hudGroup}>
                        <Text style={styles.clock} accessibilityLabel={translate('pages.buddyQuest.hud.time', { time: formatClock(state.elapsedMs) })}>
                            {formatClock(state.elapsedMs)}
                        </Text>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={translate('pages.buddyQuest.hud.pause')}
                            onPress={pause}
                            disabled={phase !== 'playing'}
                            style={({ pressed }) => [styles.iconButton, pressed && styles.buttonPressed]}
                        >
                            <FontAwesome5Icon name="pause" size={14} color={colors.onSurface} />
                        </Pressable>
                    </View>
                </View>

                <View style={styles.messageSlot} accessibilityLiveRegion="polite">
                    {!!message && <Text style={styles.messageText} numberOfLines={1} adjustsFontSizeToFit>{message}</Text>}
                </View>

                <View style={styles.boardArea} onLayout={onBoardLayout}>
                    {boardBox.width > 0 && (
                        <View
                            style={[styles.board, { borderColor: biomeColors.border, backgroundColor: biomeColors.border }]}
                            accessible
                            accessibilityLabel={translate('pages.buddyQuest.a11yBoard', {
                                relics: state.relicsCollected,
                                total: QUEST_RELIC_COUNT,
                                hearts: player.hearts,
                            })}
                        >
                            <QuestBoard
                                // A new map remounts the board, so nothing glides in from the last one.
                                key={state.level.seed}
                                state={state}
                                tileSize={tileSize}
                                heroRows={heroRows}
                                heroPalette={heroPalette}
                                jumpCount={jumpCount}
                                poofs={poofs}
                                fireColor={colors.brandingOrange}
                                isReduceMotion={isReduceMotion}
                            />
                        </View>
                    )}
                    {renderOverlay()}
                </View>

                <View style={styles.controls}>
                    <QuestDpad
                        styles={styles}
                        iconColor={colors.onSurface}
                        activeDirection={activeDirection}
                        onDirection={onDirection}
                        onStep={onStep}
                        label={translate('pages.buddyQuest.controls.dpad')}
                        directionLabels={{
                            up: translate('pages.buddyQuest.controls.up'),
                            down: translate('pages.buddyQuest.controls.down'),
                            left: translate('pages.buddyQuest.controls.left'),
                            right: translate('pages.buddyQuest.controls.right'),
                        }}
                    />
                    <View style={styles.actionButtons}>
                        <QuestActionButton
                            styles={styles}
                            label={translate('pages.buddyQuest.controls.fire')}
                            icon="fire"
                            iconColor={colors.brandingWhite}
                            variant="fire"
                            onPress={() => onButton('fire')}
                        />
                        <QuestActionButton
                            styles={styles}
                            label={actionLabel}
                            icon={isFacingChest ? 'box-open' : 'arrow-up'}
                            iconColor={colors.onBrand}
                            variant="jump"
                            onPress={() => onButton('action')}
                        />
                    </View>
                </View>
            </SafeAreaView>
        </>
    );
};

export default connect(mapStateToProps)(BuddyQuest);
