import React, { useEffect, useRef } from 'react';
import { ColorValue, StyleSheet, View } from 'react-native';
import Animated, {
    ReduceMotion,
    useAnimatedProps,
    useSharedValue,
    withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, G } from 'react-native-svg';
import { ease, FADE_MS, PROGRESS_MS } from './motion';
import useReduceMotion from './useReduceMotion';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const styles = StyleSheet.create({
    center: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        alignItems: 'center',
        justifyContent: 'center',
    },
});

const clampRatio = (ratio: number) => Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));

interface IProgressRingProps {
    /** 0–1. Out-of-range and non-finite values are clamped. */
    progress: number;
    /** Outer edge length in dp. */
    size: number;
    strokeWidth: number;
    color: ColorValue;
    trackColor: ColorValue;
    /** Drawn in the middle of the ring. */
    children?: React.ReactNode;
}

/**
 * A ring that fills clockwise from the top. Like `AnimatedProgressBar` it does not animate on first
 * mount: a screen opening is not progress.
 *
 * With reduced motion nothing sweeps. The new arc fades in over the old one instead, which is what
 * the second circle is for; a shrinking ring (a check-in rolled back) fades the old arc out.
 * Every value that places an arc is a shared value written in the same effect, so the two arcs can
 * never reach the screen a frame apart.
 */
const ProgressRing = ({
    progress,
    size,
    strokeWidth,
    color,
    trackColor,
    children,
}: IProgressRingProps) => {
    const isReduceMotion = useReduceMotion();
    const target = clampRatio(progress);
    const previousRef = useRef(target);
    const fill = useSharedValue(target);
    const fillOpacity = useSharedValue(1);
    /** The arc being faded away from; only ever visible with reduced motion. */
    const outgoing = useSharedValue(0);
    const outgoingOpacity = useSharedValue(0);

    const center = size / 2;
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;

    useEffect(() => {
        const previous = previousRef.current;
        if (previous === target) {
            return;
        }
        previousRef.current = target;

        if (!isReduceMotion) {
            outgoingOpacity.value = 0;
            fillOpacity.value = 1;
            fill.value = withTiming(target, { duration: PROGRESS_MS, easing: ease.outCubic });
            return;
        }

        // Opacity, so it runs even though the user asked for less motion. Only the longer arc fades,
        // in or out, over the shorter one: fading both would dim the part they share.
        const fade = { duration: FADE_MS, reduceMotion: ReduceMotion.Never };
        outgoing.value = previous;
        outgoingOpacity.value = 1;
        fill.value = target;
        if (target > previous) {
            fillOpacity.value = 0;
            fillOpacity.value = withTiming(1, fade);
        } else {
            fillOpacity.value = 1;
            outgoingOpacity.value = withTiming(0, fade);
        }
    }, [target, isReduceMotion, fill, fillOpacity, outgoing, outgoingOpacity]);

    // An empty arc is hidden outright: its round cap would still draw a dot at the top.
    const fillProps = useAnimatedProps(() => ({
        strokeDashoffset: circumference * (1 - fill.value),
        strokeOpacity: fill.value > 0 ? fillOpacity.value : 0,
    }));
    const outgoingProps = useAnimatedProps(() => ({
        strokeDashoffset: circumference * (1 - outgoing.value),
        strokeOpacity: outgoing.value > 0 ? outgoingOpacity.value : 0,
    }));

    const arc = {
        cx: center,
        cy: center,
        r: radius,
        fill: 'none',
        stroke: color,
        strokeWidth,
        strokeLinecap: 'round' as const,
        strokeDasharray: circumference,
    };

    return (
        <View style={{ width: size, height: size }}>
            <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
                <Circle cx={center} cy={center} r={radius} fill="none" stroke={trackColor} strokeWidth={strokeWidth} />
                <G transform={`rotate(-90 ${center} ${center})`}>
                    <AnimatedCircle {...arc} animatedProps={outgoingProps} />
                    <AnimatedCircle {...arc} animatedProps={fillProps} />
                </G>
            </Svg>
            <View style={styles.center} pointerEvents="none">
                {children}
            </View>
        </View>
    );
};

export default ProgressRing;
