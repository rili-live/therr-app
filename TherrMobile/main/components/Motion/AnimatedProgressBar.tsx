import React, { useEffect, useRef } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import Animated, {
    useAnimatedStyle,
    useSharedValue,
    withDelay,
    withSequence,
    withTiming,
} from 'react-native-reanimated';
import { ease, PROGRESS_FULL_HOLD_MS, PROGRESS_MS } from './motion';

const clampPercent = (percent: number) => Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));

interface IAnimatedProgressBarProps {
    /** 0–100. Out-of-range and non-finite values are clamped. */
    percent: number;
    /**
     * Identifies the cycle the bar is measuring, e.g. the milestone it is filling toward. When it
     * changes and the bar falls back (6/7 becomes 7/14), the bar fills to the end, holds, and
     * refills from empty, so crossing a milestone reads as completing one rather than as losing
     * ground.
     */
    cycleKey?: string | number | null;
    trackStyle?: StyleProp<ViewStyle>;
    fillStyle?: StyleProp<ViewStyle>;
}

/**
 * A progress bar whose fill eases to its new width when the value changes. It does not animate on
 * first mount: a screen opening is not progress. With reduced motion Reanimated's system default
 * applies, and the fill takes its new width at once.
 */
const AnimatedProgressBar = ({
    percent,
    cycleKey = null,
    trackStyle,
    fillStyle,
}: IAnimatedProgressBarProps) => {
    const target = clampPercent(percent);
    const width = useSharedValue(target);
    const previousRef = useRef({ target, cycleKey });

    useEffect(() => {
        const previous = previousRef.current;
        if (previous.target === target && previous.cycleKey === cycleKey) {
            return;
        }
        previousRef.current = { target, cycleKey };
        const timing = { duration: PROGRESS_MS, easing: ease.outCubic };
        const isRollover = cycleKey !== previous.cycleKey && target < previous.target;
        width.value = isRollover
            ? withSequence(
                withTiming(100, timing),
                withDelay(PROGRESS_FULL_HOLD_MS, withTiming(0, { duration: 0 })),
                withTiming(target, timing),
            )
            : withTiming(target, timing);
    }, [target, cycleKey, width]);

    const animatedFillStyle = useAnimatedStyle(() => ({
        width: `${width.value}%`,
    }));

    return (
        <View style={trackStyle}>
            <Animated.View style={[fillStyle, animatedFillStyle]} />
        </View>
    );
};

export default AnimatedProgressBar;
