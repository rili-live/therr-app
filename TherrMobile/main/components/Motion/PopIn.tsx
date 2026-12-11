import React, { useEffect } from 'react';
import { StyleProp, ViewStyle } from 'react-native';
import Animated, {
    ReduceMotion,
    useAnimatedStyle,
    useSharedValue,
    withDelay,
    withSequence,
    withSpring,
    withTiming,
} from 'react-native-reanimated';
import useReduceMotion from './useReduceMotion';
import {
    ease, FADE_MS, POP_IN_MS, POP_SCALE, POP_SPRING,
} from './motion';

interface IPopInProps {
    /** Plays when this turns true. While false the children render settled. */
    play: boolean;
    delayMs?: number;
    style?: StyleProp<ViewStyle>;
    children: React.ReactNode;
}

/**
 * Pops its children in from nothing with a small overshoot, once, when `play` turns true. With
 * reduced motion it fades them in instead. Every worklet is an inline `useAnimatedStyle` callback.
 */
const PopIn = ({
    play, delayMs = 0, style, children,
}: IPopInProps) => {
    const isReduceMotion = useReduceMotion();
    const scale = useSharedValue(1);
    const opacity = useSharedValue(1);

    useEffect(() => {
        if (!play) {
            return;
        }
        opacity.value = 0;
        opacity.value = withDelay(delayMs, withTiming(1, { duration: FADE_MS }), ReduceMotion.Never);
        if (!isReduceMotion) {
            scale.value = 0;
            scale.value = withDelay(delayMs, withSequence(
                withTiming(POP_SCALE, { duration: POP_IN_MS * 2, easing: ease.outBack }),
                withSpring(1, POP_SPRING),
            ));
        }
        // The shared values are stable refs; this plays once per `play`.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [play]);

    const animatedStyle = useAnimatedStyle(() => ({
        opacity: opacity.value,
        transform: [{ scale: scale.value }],
    }));

    return <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>;
};

export default PopIn;
