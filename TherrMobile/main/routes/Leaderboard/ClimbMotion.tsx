import React, { createContext, useContext, useEffect, useState } from 'react';
import {
    LayoutChangeEvent, StyleProp, StyleSheet, TextStyle, View, ViewProps, ViewStyle,
} from 'react-native';
import Animated, {
    ReduceMotion,
    useAnimatedStyle,
    useSharedValue,
    withDelay,
    withSequence,
    withTiming,
} from 'react-native-reanimated';
import CountUpText from '../../components/Motion/CountUpText';
import useReduceMotion from '../../components/Motion/useReduceMotion';
import { ease, FADE_MS, getCountUpDuration } from '../../components/Motion/motion';

/**
 * The leaderboard climb (#3424): after a rank-up toast's tap, the user's row slides up from the
 * slot it climbed from, its points count up, and a highlight glows and fades once it settles.
 * With reduced motion the row is simply in place and only the highlight cross-fades.
 *
 * Every worklet is an inline `useAnimatedStyle` callback, never a factory-built closure (Habits
 * 1.7.0 crashed on its first frame on one).
 */

/** A row's height plus its vertical margins, in dp, until the row's own layout says otherwise. */
const ESTIMATED_SLOT_HEIGHT = 60;
const ROW_MARGIN_VERTICAL = 3;

/** The slide: a short climb still gets a visible beat, and a long one never drags. */
export const getClimbSlideDuration = (slots: number): number => (
    slots <= 0 ? 0 : Math.min(1100, 420 + (slots - 1) * 70)
);
const GLOW_PEAK_OPACITY = 0.45;
const GLOW_HOLD_MS = 160;
const GLOW_OUT_MS = 650;

/** How long the whole climb runs, after which the board drops the climb and renders settled. */
export const getClimbTotalDuration = (slots: number, pointsDelta: number): number => Math.max(
    getClimbSlideDuration(slots) + FADE_MS + GLOW_HOLD_MS + GLOW_OUT_MS,
    getCountUpDuration(pointsDelta),
) + 100;

/**
 * The index of the FlatList cell that is climbing, so that cell is raised above the rows it
 * slides over. A context, not a prop, because a FlatList remounts every cell when its
 * `CellRendererComponent` changes identity.
 */
export const ClimbingCellContext = createContext<number>(-1);

interface IClimbCellProps {
    index: number;
    style?: StyleProp<ViewStyle>;
    onLayout?: ViewProps['onLayout'];
    children?: React.ReactNode;
}

/**
 * A FlatList `CellRendererComponent` that raises the climbing row above its neighbours. Forwards
 * only what a View takes; the list also passes `item`, `cellKey` and web-only focus handlers.
 */
export const ClimbCell = ({
    index, style, onLayout, children,
}: IClimbCellProps) => {
    const climbingIndex = useContext(ClimbingCellContext);
    return (
        <View
            style={[style, index === climbingIndex ? styles.raised : null]}
            onLayout={onLayout}
        >
            {children}
        </View>
    );
};

interface IClimbSlideProps {
    /** Rows to slide up through; 0 holds the row in place. */
    slots: number;
    children: React.ReactNode;
}

/** Carries the row up from `slots` rows below its place, once, on mount. */
export const ClimbSlide = ({ slots, children }: IClimbSlideProps) => {
    const isReduceMotion = useReduceMotion();
    const isSliding = slots > 0 && !isReduceMotion;
    const offset = useSharedValue(isSliding ? slots * ESTIMATED_SLOT_HEIGHT : 0);
    const [hasStarted, setHasStarted] = useState(false);

    // The estimate keeps the first frame in the old slot; the row's own height corrects it before
    // the slide starts.
    const handleLayout = (event: LayoutChangeEvent) => {
        if (hasStarted) {
            return;
        }
        setHasStarted(true);
        if (!isSliding) {
            offset.value = 0;
            return;
        }
        const slotHeight = event.nativeEvent.layout.height + ROW_MARGIN_VERTICAL * 2;
        offset.value = slots * slotHeight;
        offset.value = withTiming(0, { duration: getClimbSlideDuration(slots), easing: ease.outCubic });
    };

    // Reduced motion turning on mid-slide lands the row at once.
    useEffect(() => {
        if (isReduceMotion) {
            offset.value = 0;
        }
    }, [isReduceMotion, offset]);

    const animatedStyle = useAnimatedStyle(() => ({
        transform: [{ translateY: offset.value }],
    }));

    return (
        <Animated.View onLayout={handleLayout} style={animatedStyle}>
            {children}
        </Animated.View>
    );
};

interface IClimbGlowProps {
    /** Starts once the slide has landed; 0 when there is no slide. */
    delayMs: number;
    color: string;
    style?: StyleProp<ViewStyle>;
}

/**
 * A highlight laid over the user's row that rises and fades out once, leaving the row's own
 * settled highlight behind. A fade, not motion, so it plays with reduced motion too.
 */
export const ClimbGlow = ({ delayMs, color, style }: IClimbGlowProps) => {
    const isReduceMotion = useReduceMotion();
    const opacity = useSharedValue(0);

    useEffect(() => {
        // Never: left to the system setting, reduced motion would skip to the faded-out end.
        opacity.value = withDelay(isReduceMotion ? 0 : delayMs, withSequence(
            withTiming(GLOW_PEAK_OPACITY, { duration: FADE_MS }),
            withDelay(GLOW_HOLD_MS, withTiming(0, { duration: GLOW_OUT_MS, easing: ease.outQuad })),
        ), ReduceMotion.Never);
        // Plays once per mount; the board remounts it for a new climb.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const animatedStyle = useAnimatedStyle(() => ({
        opacity: opacity.value,
    }));

    return (
        <Animated.View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[styles.fill, style, { backgroundColor: color }, animatedStyle]}
        />
    );
};

interface IClimbCountProps {
    fromValue: number;
    toValue: number;
    prefix?: string;
    suffix?: string;
    align?: 'left' | 'center' | 'right';
    style?: StyleProp<TextStyle>;
    testID?: string;
}

/**
 * A number that counts from `fromValue` to `toValue` once, on mount. `useCountUp` counts only on
 * a change, never on mount; here the mount *is* the change, because the board opens on the new
 * value. Reduced motion shows the final value at once.
 */
export const ClimbCount = ({
    fromValue, toValue, prefix, suffix, align, style, testID,
}: IClimbCountProps) => {
    const isReduceMotion = useReduceMotion();
    const value = useSharedValue(fromValue);
    const [isCounting, setIsCounting] = useState(fromValue !== toValue);

    useEffect(() => {
        if (fromValue === toValue || isReduceMotion) {
            value.value = toValue;
            setIsCounting(false);
            return undefined;
        }
        const duration = getCountUpDuration(toValue - fromValue);
        value.value = fromValue;
        value.value = withTiming(toValue, { duration, easing: ease.outCubic });
        const timeout = setTimeout(() => setIsCounting(false), duration);
        return () => clearTimeout(timeout);
        // Counts once per mount; the board remounts it for a new climb.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isReduceMotion]);

    return (
        <CountUpText
            value={value}
            finalValue={toValue}
            fromValue={fromValue}
            isCounting={isCounting && !isReduceMotion}
            prefix={prefix}
            suffix={suffix}
            align={align}
            style={style}
            testID={testID}
        />
    );
};

interface ILinePulseProps {
    /** Starts once the slide has landed. */
    delayMs: number;
    children: React.ReactNode;
}

/** The promotion line, pulsing once when a climb has just carried the user over it. */
export const LinePulse = ({ delayMs, children }: ILinePulseProps) => {
    const isReduceMotion = useReduceMotion();
    const scale = useSharedValue(1);
    const opacity = useSharedValue(1);

    useEffect(() => {
        if (isReduceMotion) {
            return;
        }
        scale.value = withDelay(delayMs, withSequence(
            withTiming(1.06, { duration: 180, easing: ease.outQuad }),
            withTiming(1, { duration: 320, easing: ease.outCubic }),
        ));
        opacity.value = withDelay(delayMs, withSequence(
            withTiming(0.35, { duration: 180 }),
            withTiming(1, { duration: 320 }),
        ));
        // Plays once per mount.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const animatedStyle = useAnimatedStyle(() => ({
        opacity: opacity.value,
        transform: [{ scale: scale.value }],
    }));

    return <Animated.View style={animatedStyle}>{children}</Animated.View>;
};

/**
 * The text either side of a number in a translated string ("{points} XP" → "", " XP"), so the
 * number can count while the words stay in the reader's language.
 */
export const splitAroundValue = (
    translate: (key: string, params?: any) => string,
    key: string,
    param: string,
): { prefix: string; suffix: string } => {
    const MARK = '⁣';
    const text = translate(key, { [param]: MARK });
    const at = text.indexOf(MARK);
    if (at < 0) {
        return { prefix: '', suffix: '' };
    }
    return { prefix: text.slice(0, at), suffix: text.slice(at + MARK.length) };
};

const styles = StyleSheet.create({
    fill: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
    },
    raised: {
        zIndex: 2,
        elevation: 2,
    },
});
