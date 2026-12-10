import React, { useEffect, useRef, useState } from 'react';
import {
    StyleProp,
    StyleSheet,
    Text,
    TextInput,
    TextStyle,
    View,
    ViewStyle,
} from 'react-native';
import Animated, {
    SharedValue,
    useAnimatedProps,
    useSharedValue,
    withTiming,
} from 'react-native-reanimated';
import { ease, getCountUpDuration } from './motion';

/**
 * A number that counts from one value to another on the UI thread.
 *
 * The count is written into a `TextInput`'s native `text` prop from a worklet, so it costs no
 * React render per frame. That matters on the daily-bonus reveal, where the count runs over the
 * gem burst and a JS commit on that frame drops it, and in a list, where a re-render per frame
 * per row would be unaffordable. Once the count lands, the input is swapped for a plain `Text`
 * of the final value, which is what screen readers and tests read.
 *
 * While counting, an invisible placeholder sizes the box: the same prefix and suffix around the
 * right number of 8s (the widest digit). Sizing from the placeholder rather than from the real
 * value means the amount is not in the tree before it is meant to be shown, and `tabular-nums`
 * keeps the settled `Text` the same width as the placeholder, so nothing shifts when they swap.
 */

const AnimatedTextInput = Animated.createAnimatedComponent(TextInput);

/** Room for the input either side of the placeholder; a TextInput measures a touch wider than a Text. */
const INPUT_SLACK = 12;

const getPlaceholderDigits = (fromValue: number, finalValue: number): string => {
    const widest = Math.max(Math.abs(Math.round(fromValue)), Math.abs(Math.round(finalValue)));
    const sign = Math.min(fromValue, finalValue) < 0 ? '-' : '';
    return `${sign}${'8'.repeat(String(widest).length)}`;
};

const INPUT_LAYER_BY_ALIGN: Record<'left' | 'center' | 'right', ViewStyle> = {
    left: { left: 0, right: -INPUT_SLACK * 2 },
    center: { left: -INPUT_SLACK, right: -INPUT_SLACK },
    right: { left: -INPUT_SLACK * 2, right: 0 },
};

export interface ICountUpTextProps {
    /** The animated number. The caller drives it (see `useCountUp` for the common case). */
    value: SharedValue<number>;
    /** Where the count settles; the only value rendered as real text. */
    finalValue: number;
    /** Sizes the placeholder alongside `finalValue`, for a count that runs downward. */
    fromValue?: number;
    /** False renders the final value as a plain `Text` and mounts no input at all. */
    isCounting: boolean;
    prefix?: string;
    suffix?: string;
    align?: 'left' | 'center' | 'right';
    style?: StyleProp<TextStyle>;
    testID?: string;
}

const CountUpText = ({
    value,
    finalValue,
    fromValue = 0,
    isCounting,
    prefix = '',
    suffix = '',
    align = 'left',
    style,
    testID,
}: ICountUpTextProps) => {
    // `text` is not in TextInput's typed props, but it is how a native text value is set without
    // a JS render on every frame; hence the cast.
    const animatedProps = useAnimatedProps(() => ({
        text: `${prefix}${Math.round(value.value)}${suffix}`,
    } as any));

    if (!isCounting) {
        return (
            <Text style={[style, styles.tabular]} testID={testID}>
                {`${prefix}${finalValue}${suffix}`}
            </Text>
        );
    }

    return (
        <View testID={testID}>
            <Text
                style={[style, styles.tabular, styles.placeholder]}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
            >
                {`${prefix}${getPlaceholderDigits(fromValue, finalValue)}${suffix}`}
            </Text>
            <View pointerEvents="none" style={[styles.inputLayer, INPUT_LAYER_BY_ALIGN[align]]}>
                <AnimatedTextInput
                    animatedProps={animatedProps}
                    defaultValue={`${prefix}${Math.round(fromValue)}${suffix}`}
                    editable={false}
                    caretHidden
                    underlineColorAndroid="transparent"
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                    style={[style, styles.tabular, styles.inputReset, { textAlign: align }]}
                />
            </View>
        </View>
    );
};

/**
 * Drives a `CountUpText` from a plain number: when `target` changes, the count runs from the old
 * value to the new one. Never on first mount (a screen opening is not a change), and never with
 * reduced motion, where the new value simply replaces the old.
 *
 * The end of the count is kept on a JS timer of the same duration rather than an animation
 * callback, the same split as the daily-bonus reveal: the UI thread owns the frames, the JS
 * thread only the milestone.
 */
export const useCountUp = (target: number, isReduceMotion = false) => {
    const value = useSharedValue(target);
    const [count, setCount] = useState({ isCounting: false, fromValue: target, target });
    // Set while rendering, not in the effect below: an effect runs after the commit, so the new
    // value would show as settled text for a moment, then drop back to the old one and count.
    if (count.target !== target) {
        setCount({ isCounting: !isReduceMotion, fromValue: count.target, target });
    }
    const previousRef = useRef(target);
    const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => () => {
        if (timeoutRef.current) {
            clearTimeout(timeoutRef.current);
        }
    }, []);

    useEffect(() => {
        const fromValue = previousRef.current;
        if (fromValue === target) {
            return;
        }
        previousRef.current = target;
        if (timeoutRef.current) {
            clearTimeout(timeoutRef.current);
            timeoutRef.current = null;
        }
        if (isReduceMotion) {
            value.value = target;
            return;
        }
        const duration = getCountUpDuration(target - fromValue);
        value.value = fromValue;
        value.value = withTiming(target, { duration, easing: ease.outCubic });
        timeoutRef.current = setTimeout(() => {
            timeoutRef.current = null;
            setCount({ isCounting: false, fromValue: target, target });
        }, duration);
    }, [target, isReduceMotion, value]);

    return { value, isCounting: count.isCounting, fromValue: count.fromValue };
};

const styles = StyleSheet.create({
    tabular: {
        fontVariant: ['tabular-nums'],
    },
    placeholder: {
        opacity: 0,
    },
    inputLayer: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        justifyContent: 'center',
    },
    // A TextInput carries platform padding and font padding a Text does not; without these the
    // number would jump when the count hands over to the final Text. Margins are left alone: the
    // input keeps the caller's, exactly as the placeholder under it does, so the two line up.
    inputReset: {
        padding: 0,
        paddingVertical: 0,
        includeFontPadding: false,
        textAlignVertical: 'center',
    },
});

export default CountUpText;
