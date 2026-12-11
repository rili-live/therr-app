import React, { useEffect, useState } from 'react';
import { StyleProp, StyleSheet, TextStyle, ViewStyle } from 'react-native';
import Animated, {
    ReduceMotion,
    useAnimatedStyle,
    useSharedValue,
    withDelay,
    withSpring,
    withTiming,
} from 'react-native-reanimated';
import CountUpText from '../../components/Motion/CountUpText';
import useReduceMotion from '../../components/Motion/useReduceMotion';
import { ease, FADE_MS, getCountUpDuration, POP_SPRING } from '../../components/Motion/motion';
import { FIRST_CATCH_PAYOFF_MS, FIRST_CATCH_PAYOFF_REDUCED_MS } from '../../components/Celebrations/FirstCheckinCatch';

/**
 * The pieces of the first check-in's done state that wait for the chameleon's catch (#3422):
 * the result comes in once the catch has paid off, and the invite ask after that, so the ask
 * still comes after the win (#3010's ordering) and never over it.
 *
 * Content is mounted at once and only its opacity waits, so the done state is in the tree (and
 * readable by tests and screen readers) the moment the check-in resolves.
 */

/** Beats after the catch's payoff: the day count and week first, the ask and the buttons next. */
export const REVEAL_STEP = {
    result: 0,
    ask: 500,
    actions: 900,
};

const getRevealDelay = (step: number, isReduceMotion: boolean) => (isReduceMotion
    ? FIRST_CATCH_PAYOFF_REDUCED_MS + Math.round(step / 3)
    : FIRST_CATCH_PAYOFF_MS + step);

interface IRevealAfterCatchProps {
    /** A `REVEAL_STEP` value. */
    step: number;
    /** A small pop on the way in, for the result rather than the copy. */
    isPop?: boolean;
    style?: StyleProp<ViewStyle>;
    children: React.ReactNode;
}

/** Fades its children in after the catch. Untouchable until visible, so a hidden button can't be hit. */
export const RevealAfterCatch = ({
    step,
    isPop = false,
    style,
    children,
}: IRevealAfterCatchProps) => {
    const isReduceMotion = useReduceMotion();
    const [isShown, setIsShown] = useState(false);
    const opacity = useSharedValue(0);
    const scale = useSharedValue(isPop ? 0.85 : 1);

    useEffect(() => {
        const delay = getRevealDelay(step, isReduceMotion);
        // Opacity is kept with reduced motion: a cross-fade is not motion.
        // So is the wait: with reduced motion, a default `withDelay` skips it.
        opacity.value = withDelay(delay, withTiming(1, { duration: FADE_MS, easing: ease.outQuad }), ReduceMotion.Never);
        if (isPop) {
            scale.value = withDelay(delay, withSpring(1, POP_SPRING));
        }
        const timeoutId = setTimeout(() => setIsShown(true), delay);
        return () => clearTimeout(timeoutId);
    }, [step, isPop, isReduceMotion, opacity, scale]);

    const animatedStyle = useAnimatedStyle(() => ({
        opacity: opacity.value,
        transform: [{ scale: scale.value }],
    }));

    return (
        <Animated.View style={[style, animatedStyle]} pointerEvents={isShown ? 'auto' : 'none'}>
            {children}
        </Animated.View>
    );
};

/** Stands in for the number in the translated "Day {day}", so the UI thread can count into it. */
const DAY_TOKEN = '\u0007';

interface IDayOneCountProps {
    /** `translate` bound to the user's locale. */
    translate: (key: string, params?: any) => string;
    style?: StyleProp<TextStyle>;
}

/** "Day 1", counted in from 0 as the result arrives. */
export const DayOneCount = ({ translate, style }: IDayOneCountProps) => {
    const isReduceMotion = useReduceMotion();
    const [isCounting, setIsCounting] = useState(true);
    const count = useSharedValue(0);

    useEffect(() => {
        const delay = getRevealDelay(REVEAL_STEP.result, isReduceMotion);
        const duration = isReduceMotion ? 0 : getCountUpDuration(1);
        count.value = withDelay(delay, withTiming(1, { duration, easing: ease.outCubic }));
        const timeoutId = setTimeout(() => setIsCounting(false), delay + duration);
        return () => clearTimeout(timeoutId);
    }, [isReduceMotion, count]);

    const [prefix, suffix = ''] = translate('pages.firstCheckin.dayCount', { day: DAY_TOKEN }).split(DAY_TOKEN);

    return (
        <CountUpText
            value={count}
            finalValue={1}
            isCounting={isCounting}
            prefix={prefix}
            suffix={suffix}
            align="center"
            style={[styles.count, style]}
        />
    );
};

const styles = StyleSheet.create({
    count: {
        textAlign: 'center',
    },
});
