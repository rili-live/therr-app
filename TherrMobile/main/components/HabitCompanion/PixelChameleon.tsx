import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import { CompanionStageId } from '../../utilities/companionGrowth';
import { triggerCompanionTapFeedback } from '../../utilities/rewardFeedback';
import SpriteLayer, { getSnappedPixelSize } from './SpriteLayer';
import {
    BRANCH_ROWS,
    COMPANION_SKIN_COUNT,
    COMPANION_SPRITES,
    getCompanionPalette,
    getCreatureRows,
    getHappyRows,
    ICompanionThemeColors,
    SPRITE_SIZE,
} from './sprites';

// The egg pivots on its base where it rests on the branch (row 21 of 24), not on its
// middle, so the wobble rocks it in place instead of swinging it through the bough.
const EGG_PIVOT = `50% ${(21 / SPRITE_SIZE) * 100}%`;

const styles = StyleSheet.create({
    branchLayer: {
        position: 'absolute',
        top: 0,
        left: 0,
    },
});

interface IPixelChameleonProps {
    stageId: CompanionStageId;
    themeColors: ICompanionThemeColors;
    // Rendered edge length in dp; snapped down to whole device pixels per sprite pixel.
    size: number;
    accessibilityLabel: string;
    accessibilityHint?: string;
    // 'happy' closes its eyes into a contented squint and blushes its cheeks.
    expression?: 'neutral' | 'happy';
    // Bump to make it hop once (e.g. when it is given a treat).
    hopSignal?: number;
    // Bump to make it dance, side to side with little hops, for `danceDurationMs`.
    danceSignal?: number;
    danceDurationMs?: number;
    // False when a parent owns the tap (the Achievements card navigates to the Habit Buddy
    // screen): the sprite then neither recolors nor exposes a button of its own.
    isInteractive?: boolean;
}

// One dance step: a shuffle to one side with a small hop, in ms.
const DANCE_STEP_MS = 320;

/**
 * The habit companion's sprite. Idles with a slow bob (the egg wobbles instead); a tap
 * makes it hop and change color — it is a chameleon. The color is session-only and
 * deliberately not persisted: it is a toy, not a setting. The Habit Buddy screen can also
 * make it smile (`expression`), hop (`hopSignal`) and dance (`danceSignal`).
 */
const PixelChameleon = ({
    stageId,
    themeColors,
    size,
    accessibilityLabel,
    accessibilityHint,
    expression = 'neutral',
    hopSignal = 0,
    danceSignal = 0,
    danceDurationMs = 1600,
    isInteractive = true,
}: IPixelChameleonProps) => {
    const [skinIndex, setSkinIndex] = useState(0);
    const [isReduceMotion, setIsReduceMotion] = useState(false);
    const idle = useRef(new Animated.Value(0)).current;
    const hop = useRef(new Animated.Value(0)).current;
    const sway = useRef(new Animated.Value(0)).current;

    const pixelSize = getSnappedPixelSize(size);
    const renderSize = pixelSize * SPRITE_SIZE;
    const isEgg = stageId === 'egg';

    const creatureRows = useMemo(() => {
        const rows = getCreatureRows(COMPANION_SPRITES[stageId] || COMPANION_SPRITES.egg);
        return expression === 'happy' ? getHappyRows(rows) : rows;
    }, [stageId, expression]);
    const creaturePalette = useMemo(() => getCompanionPalette(themeColors, skinIndex), [themeColors, skinIndex]);
    const branchPalette = useMemo(() => getCompanionPalette(themeColors), [themeColors]);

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
        if (isReduceMotion) {
            idle.setValue(0);
            return undefined;
        }
        // The egg rests most of the cycle and then gives a quick wobble, as if something
        // inside is stirring; everything that has hatched breathes with a slow, even bob.
        const loop = isEgg
            ? Animated.loop(Animated.sequence([
                Animated.delay(1800),
                Animated.timing(idle, { toValue: 1, duration: 140, easing: Easing.linear, useNativeDriver: true }),
                Animated.timing(idle, { toValue: -1, duration: 220, easing: Easing.linear, useNativeDriver: true }),
                Animated.timing(idle, { toValue: 0, duration: 140, easing: Easing.linear, useNativeDriver: true }),
            ]))
            : Animated.loop(Animated.sequence([
                Animated.timing(idle, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
                Animated.timing(idle, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
            ]));
        // Restart from rest: a stage change (egg → hatchling) swaps the loop mid-cycle.
        idle.setValue(0);
        loop.start();
        return () => loop.stop();
    }, [idle, isEgg, isReduceMotion]);

    const playHop = () => {
        if (isReduceMotion) return;
        hop.setValue(0);
        Animated.sequence([
            Animated.timing(hop, { toValue: 1, duration: 140, easing: Easing.out(Easing.quad), useNativeDriver: true }),
            Animated.timing(hop, { toValue: 0, duration: 220, easing: Easing.bounce, useNativeDriver: true }),
        ]).start();
    };

    const onPress = () => {
        triggerCompanionTapFeedback();
        setSkinIndex((prev) => (prev + 1) % COMPANION_SKIN_COUNT);
        playHop();
    };

    useEffect(() => {
        if (hopSignal > 0) playHop();
        // Only a new signal should hop, not a re-render with the same one.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hopSignal]);

    useEffect(() => {
        if (danceSignal <= 0 || isReduceMotion) return undefined;
        // Left, right, left, right... each step with a little hop, ending back at rest.
        const stepCount = Math.max(2, Math.round(danceDurationMs / DANCE_STEP_MS));
        const steps: Animated.CompositeAnimation[] = [];
        for (let i = 0; i < stepCount; i += 1) {
            const side = i % 2 === 0 ? 1 : -1;
            steps.push(Animated.parallel([
                Animated.timing(sway, { toValue: side, duration: DANCE_STEP_MS, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
                Animated.sequence([
                    Animated.timing(hop, { toValue: 0.5, duration: DANCE_STEP_MS / 2, easing: Easing.out(Easing.quad), useNativeDriver: true }),
                    Animated.timing(hop, { toValue: 0, duration: DANCE_STEP_MS / 2, easing: Easing.in(Easing.quad), useNativeDriver: true }),
                ]),
            ]));
        }
        steps.push(Animated.timing(sway, { toValue: 0, duration: DANCE_STEP_MS / 2, useNativeDriver: true }));
        const dance = Animated.sequence(steps);
        dance.start();
        return () => {
            dance.stop();
            sway.setValue(0);
            hop.setValue(0);
        };
        // A new signal starts a new dance; the duration is read when it starts.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [danceSignal, isReduceMotion]);

    // Movement is in whole sprite pixels so the art never lands between device pixels.
    const transform = isEgg
        ? [
            { translateX: Animated.multiply(sway, pixelSize * 2) },
            { translateY: Animated.multiply(hop, -pixelSize * 3) },
            { rotate: idle.interpolate({ inputRange: [-1, 1], outputRange: ['-6deg', '6deg'] }) },
        ]
        : [
            { translateX: Animated.multiply(sway, pixelSize * 2) },
            { translateY: Animated.add(
                Animated.multiply(idle, -pixelSize),
                Animated.multiply(hop, -pixelSize * 4),
            ) },
        ];

    const sprite = (
        <View style={{ width: renderSize, height: renderSize }}>
            <SpriteLayer rows={BRANCH_ROWS} palette={branchPalette} renderSize={renderSize} style={styles.branchLayer} />
            <Animated.View
                style={{
                    width: renderSize,
                    height: renderSize,
                    transform,
                    ...(isEgg ? { transformOrigin: EGG_PIVOT } : {}),
                }}
            >
                <SpriteLayer rows={creatureRows} palette={creaturePalette} renderSize={renderSize} />
            </Animated.View>
        </View>
    );

    if (!isInteractive) {
        return sprite;
    }

    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityHint={accessibilityHint}
            onPress={onPress}
            hitSlop={8}
        >
            {sprite}
        </Pressable>
    );
};

export default PixelChameleon;
