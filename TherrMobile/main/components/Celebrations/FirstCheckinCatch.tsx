import React, { useEffect, useMemo, useRef } from 'react';
import {
    StyleSheet,
    Text,
    useWindowDimensions,
    View,
} from 'react-native';
import Animated, {
    cancelAnimation,
    Easing,
    ReduceMotion,
    useAnimatedStyle,
    useSharedValue,
    withDelay,
    withRepeat,
    withSequence,
    withSpring,
    withTiming,
} from 'react-native-reanimated';
import { ITherrThemeColors } from '../../styles/themes';
import useReduceMotion from '../Motion/useReduceMotion';
import { triggerClaimSuccessFeedback, triggerTongueFlickFeedback } from '../../utilities/rewardFeedback';
import { ChameleonBody, ChameleonLimbs, IRigValues } from './ChameleonCatch/ChameleonRig';
import {
    GAZE,
    LIMB_WIDTH_FAR,
    LIMB_WIDTH_NEAR,
    LIMBS_FAR,
    LIMBS_NEAR,
    MOUTH,
    SCENE_HEIGHT,
    SCENE_WIDTH,
    SCREEN_GUTTER,
    TONGUE,
} from './ChameleonCatch/geometry';
import * as motion from './ChameleonCatch/motion';
import { getScenePalette, GOLD_SKIN } from './ChameleonCatch/palette';
import { Branch, Hill } from './ChameleonCatch/Scenery';

/**
 * The first-session check-in as a moment (#3422): the daily-bonus chameleon, side on, idling on
 * its branch, with a single flame hovering where the rock would be and the habit's own emoji
 * sitting on the hill beside it. When the check-in lands, the chameleon flicks its tongue once,
 * catches the flame and turns gold. It is a one-tap preview of tomorrow's bonus reveal, without
 * promising a bonus (that is rolled on the server) and without a hatch (the egg hatches on the
 * first achievement, and `CompanionStageUpHero` already celebrates that).
 *
 * The catch plays only when `isCaught` turns true, which the screen sets once the check-in
 * resolves. A failed check-in never sets it, so the chameleon keeps idling.
 *
 * Built from the same rig, scenery, palette and timing as `ChameleonCatch`, so the two read as
 * one animal. Everything that moves runs on the UI thread; the JS side only fires the haptic and
 * sound cues on timers keyed to the same constants, so they land on the contact frame.
 */

/** The flame and the habit emoji, in scene coordinates (the rock's place in the bonus reveal). */
const FLAME_AT = TONGUE.target;
const FLAME_SIZE = 24;
const FLAME_BOB = 3;
const FLAME_BOB_MS = 1400;
const EMOJI_AT = [270, 130] as const;
const EMOJI_SIZE = 40;

/** The catch, from the moment `isCaught` turns true. */
const CATCH_CONTACT_MS = motion.CONTACT_AT_MS;
const CATCH_GOLD_AT_MS = motion.CONTACT_AT_MS + motion.HIT_STOP_MS;
/** The chameleon has its flame and has finished rising: the screen's result may come in. */
export const FIRST_CATCH_PAYOFF_MS = CATCH_GOLD_AT_MS + motion.RISE_MS + motion.LOOK_UP_HOLD_MS;
export const FIRST_CATCH_PAYOFF_REDUCED_MS = motion.REDUCED_REVEAL_MS;

/** The cross-fades kept with reduced motion are colour and opacity, not motion. */
const ALWAYS = ReduceMotion.Never;

const ease = {
    outQuad: Easing.out(Easing.quad),
    inCubic: Easing.in(Easing.cubic),
    inOutCubic: Easing.inOut(Easing.cubic),
    inOutSine: Easing.inOut(Easing.sin),
};

interface IFirstCheckinCatchProps {
    habitEmoji: string;
    /** True once the check-in has succeeded; plays the catch once. */
    isCaught: boolean;
    colors: ITherrThemeColors;
    /** Fired once, when the catch has paid off (see `FIRST_CATCH_PAYOFF_MS`). */
    onPaidOff?: () => void;
}

const FirstCheckinCatch = ({
    habitEmoji,
    isCaught,
    colors,
    onPaidOff,
}: IFirstCheckinCatchProps) => {
    const isReduceMotionEnabled = useReduceMotion();
    const palette = useMemo(() => getScenePalette(colors), [colors]);
    const { width: windowWidth } = useWindowDimensions();
    // Drawn at a fixed size so the geometry lines up, then scaled down on narrow phones.
    const sceneScale = Math.min(1, (windowWidth - SCREEN_GUTTER) / SCENE_WIDTH);
    const timeoutsRef = useRef<ReturnType<typeof setTimeout>[]>([]);
    const hasCaughtRef = useRef(false);
    const onPaidOffRef = useRef(onPaidOff);
    onPaidOffRef.current = onPaidOff;

    const skin = useSharedValue(0);
    const breath = useSharedValue(0);
    const coil = useSharedValue(-1);
    const squash = useSharedValue(0);
    const rise = useSharedValue(0);
    const headX = useSharedValue(0);
    const tilt = useSharedValue(0);
    const reach = useSharedValue(0);
    const contact = useSharedValue(0);
    const blink = useSharedValue(0);
    const gazeX = useSharedValue(GAZE.rest[0]);
    const gazeY = useSharedValue(GAZE.rest[1]);
    /** 0 while the flame hovers, 1 once the tongue has it (it then rides the tongue home). */
    const flameHeld = useSharedValue(0);
    const flameOpacity = useSharedValue(1);
    const flameBob = useSharedValue(0);

    const rig: IRigValues = useMemo(() => ({
        skin, breath, coil, squash, rise, headX, tilt, reach, contact, blink, gazeX, gazeY,
    }), [skin, breath, coil, squash, rise, headX, tilt, reach, contact, blink, gazeX, gazeY]);

    // ---- Idle: breathing, the coil, blinks, and the flame bobbing -----------------------------
    useEffect(() => {
        if (isReduceMotionEnabled) {
            return undefined;
        }
        const sine = (duration: number) => ({ duration, easing: ease.inOutSine });
        breath.value = withRepeat(withTiming(1, sine(motion.BREATH_MS / 2)), -1, true);
        coil.value = withDelay(motion.COIL_OFFSET_MS, withRepeat(withTiming(1, sine(motion.COIL_MS / 2)), -1, true));
        flameBob.value = withRepeat(withTiming(1, sine(FLAME_BOB_MS / 2)), -1, true);
        const blinks = motion.BLINK_GAPS_MS.flatMap((gap) => [
            withDelay(gap, withTiming(1, { duration: motion.BLINK_CLOSE_MS, easing: Easing.in(Easing.quad) })),
            withDelay(motion.BLINK_HOLD_MS, withTiming(0, { duration: motion.BLINK_OPEN_MS, easing: ease.outQuad })),
        ]);
        blink.value = withRepeat(withSequence(...blinks), -1, false);

        return () => {
            [breath, coil, blink, flameBob].forEach((value) => cancelAnimation(value));
        };
    }, [isReduceMotionEnabled, breath, coil, blink, flameBob]);

    useEffect(() => () => {
        timeoutsRef.current.forEach(clearTimeout);
        timeoutsRef.current = [];
    }, []);

    // ---- The catch -----------------------------------------------------------------------------
    useEffect(() => {
        if (!isCaught || hasCaughtRef.current) {
            return;
        }
        hasCaughtRef.current = true;
        const later = (delayMs: number, run: () => void) => {
            timeoutsRef.current.push(setTimeout(run, delayMs));
        };
        const payOff = () => {
            triggerClaimSuccessFeedback();
            onPaidOffRef.current?.();
        };

        if (isReduceMotionEnabled) {
            // No strike: the flame fades, the skin cross-fades to gold, and the haptics still fire.
            triggerTongueFlickFeedback(2);
            flameOpacity.value = withTiming(0, { duration: motion.REDUCED_REVEAL_MS, reduceMotion: ALWAYS });
            skin.value = withTiming(GOLD_SKIN, { duration: motion.REDUCED_COLOUR_MS, reduceMotion: ALWAYS });
            later(FIRST_CATCH_PAYOFF_REDUCED_MS, payOff);
            return;
        }

        // Eyes on the flame, then the anticipation: head back, body squashed, then the snap.
        cancelAnimation(blink);
        blink.value = withTiming(0, { duration: motion.BLINK_OPEN_MS });
        gazeX.value = withTiming(GAZE.rock[0], { duration: motion.GLANCE_MOVE_MS });
        gazeY.value = withTiming(GAZE.rock[1], { duration: motion.GLANCE_MOVE_MS });
        headX.value = withSequence(
            withTiming(-motion.HEAD_PULL[2], { duration: motion.ANTICIPATION_MS, easing: ease.outQuad }),
            withTiming(motion.HEAD_SNAP, { duration: motion.CATCH_STRIKE_MS, easing: ease.outQuad }),
            withTiming(0, { duration: motion.RECOIL_MS, easing: ease.inOutCubic }),
        );
        squash.value = withSequence(
            withTiming(motion.SQUASH[2], { duration: motion.ANTICIPATION_MS, easing: ease.outQuad }),
            withSpring(0, { damping: 9, stiffness: 420, mass: 0.6 }),
        );

        // Out, a short hold on the flame, and home with it.
        reach.value = withSequence(
            withDelay(motion.ANTICIPATION_MS, withTiming(1, { duration: motion.CATCH_STRIKE_MS, easing: ease.outQuad })),
            withDelay(motion.HIT_STOP_MS, withTiming(0, { duration: motion.RECOIL_MS, easing: ease.inCubic })),
        );
        contact.value = withSequence(
            withDelay(CATCH_CONTACT_MS, withTiming(1, { duration: motion.CONTACT_SQUASH_MS })),
            withTiming(0, { duration: motion.HIT_STOP_MS - motion.CONTACT_SQUASH_MS }),
        );
        cancelAnimation(flameBob);
        flameBob.value = withTiming(0, { duration: motion.ANTICIPATION_MS });
        flameHeld.value = withDelay(CATCH_CONTACT_MS, withTiming(1, { duration: 1 }));

        // The triumph: gold, a rise on the legs, the head up, then a look back at the viewer.
        skin.value = withDelay(CATCH_GOLD_AT_MS, withTiming(GOLD_SKIN, { duration: motion.GOLD_MS, easing: ease.inOutCubic }));
        rise.value = withDelay(CATCH_GOLD_AT_MS, withSequence(
            withTiming(1, { duration: motion.RISE_MS, easing: ease.outQuad }),
            withSpring(motion.RISE_REST, { damping: 8, stiffness: 160 }),
        ));
        tilt.value = withDelay(CATCH_GOLD_AT_MS, withSequence(
            withTiming(motion.HEAD_TILT_DEG, { duration: motion.RISE_MS, easing: ease.outQuad }),
            withDelay(motion.LOOK_UP_HOLD_MS, withTiming(0, { duration: motion.LOOK_BACK_MS, easing: ease.inOutCubic })),
        ));
        const lookUpThenBack = (axis: 0 | 1) => withDelay(CATCH_GOLD_AT_MS, withSequence(
            withTiming(GAZE.up[axis], { duration: motion.LOOK_UP_MS, easing: ease.outQuad }),
            withDelay(motion.LOOK_UP_HOLD_MS, withTiming(GAZE.viewer[axis], { duration: motion.LOOK_BACK_MS, easing: ease.inOutCubic })),
        ));
        gazeX.value = lookUpThenBack(0);
        gazeY.value = lookUpThenBack(1);

        later(CATCH_CONTACT_MS, () => triggerTongueFlickFeedback(2));
        later(FIRST_CATCH_PAYOFF_MS, payOff);
    }, [isCaught, isReduceMotionEnabled, blink, gazeX, gazeY, headX, squash, reach, contact, flameBob, flameHeld, flameOpacity, skin, rise, tilt]);

    // The flame hovers at the tongue's target; once caught it rides the tip back into the mouth,
    // shrinking as it goes, and is gone by the time the tongue is.
    const flameStyle = useAnimatedStyle(() => {
        const held = flameHeld.value >= 1;
        const shown = Math.max(0, Math.min(1, reach.value));
        const mouthX = MOUTH[0] + headX.value;
        const x = held ? mouthX + (FLAME_AT[0] - mouthX) * shown : FLAME_AT[0];
        const y = held ? MOUTH[1] + (FLAME_AT[1] - MOUTH[1]) * shown : FLAME_AT[1] - FLAME_BOB * flameBob.value;
        const scale = held ? 0.3 + 0.7 * shown : 1;
        return {
            opacity: held ? Math.min(1, shown * 3) * flameOpacity.value : flameOpacity.value,
            transform: [
                { translateX: x - FLAME_SIZE / 2 },
                { translateY: y - FLAME_SIZE / 2 },
                { scale },
            ],
        };
    });

    return (
        <View
            style={styles.container}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
        >
            <View
                style={[
                    styles.scene,
                    {
                        transform: [{ scale: sceneScale }],
                        marginVertical: (SCENE_HEIGHT * (sceneScale - 1)) / 2,
                        marginHorizontal: (SCENE_WIDTH * (sceneScale - 1)) / 2,
                    },
                ]}
            >
                <Hill palette={palette} />
                <Text style={styles.habitEmoji} allowFontScaling={false}>{habitEmoji}</Text>
                <ChameleonLimbs limbs={LIMBS_FAR} width={LIMB_WIDTH_FAR} colors={palette.shades} values={rig} />
                <Branch palette={palette} />
                <ChameleonBody palette={palette} values={rig} />
                <ChameleonLimbs limbs={LIMBS_NEAR} width={LIMB_WIDTH_NEAR} colors={palette.skins} values={rig} />
                <Animated.Text style={[styles.flame, flameStyle]} allowFontScaling={false}>{'🔥'}</Animated.Text>
            </View>
        </View>
    );
};

const styles = StyleSheet.create({
    container: {
        alignItems: 'center',
        marginBottom: 16,
    },
    scene: {
        width: SCENE_WIDTH,
        height: SCENE_HEIGHT,
    },
    habitEmoji: {
        position: 'absolute',
        left: EMOJI_AT[0] - EMOJI_SIZE / 2,
        top: EMOJI_AT[1] - EMOJI_SIZE / 2,
        width: EMOJI_SIZE,
        height: EMOJI_SIZE,
        fontSize: EMOJI_SIZE * 0.8,
        lineHeight: EMOJI_SIZE,
        textAlign: 'center',
    },
    flame: {
        position: 'absolute',
        left: 0,
        top: 0,
        width: FLAME_SIZE,
        height: FLAME_SIZE,
        fontSize: FLAME_SIZE * 0.8,
        lineHeight: FLAME_SIZE,
        textAlign: 'center',
    },
});

export default FirstCheckinCatch;
