import React from 'react';
import {
    GestureResponderEvent,
    Pressable,
    PressableProps,
    StyleProp,
    ViewStyle,
} from 'react-native';
import Animated, {
    useAnimatedStyle,
    useSharedValue,
    withSpring,
    withTiming,
} from 'react-native-reanimated';
import { ease, PRESS_IN_MS, PRESS_SCALE, PRESS_SPRING } from './motion';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export interface IPressableScaleProps extends Omit<PressableProps, 'style'> {
    /** A plain style. The function form of Pressable's `style` is not supported. */
    style?: StyleProp<ViewStyle>;
    /** How far the control shrinks under the finger. */
    scaleTo?: number;
}

/**
 * A `Pressable` that squashes under the finger and springs back on release, on the UI thread.
 *
 * Haptics are deliberately left to the caller's `onPress`: a buzz on press-*in* would also fire
 * when a scroll starts on top of the control, and the caller knows which haptic its action
 * deserves. A disabled control does not squash. With reduced motion the scale is Reanimated's
 * system default, which skips it.
 */
const PressableScale = ({
    scaleTo = PRESS_SCALE,
    style,
    disabled,
    onPressIn,
    onPressOut,
    children,
    ...rest
}: IPressableScaleProps) => {
    const scale = useSharedValue(1);
    const animatedStyle = useAnimatedStyle(() => ({
        transform: [{ scale: scale.value }],
    }));

    const handlePressIn = (event: GestureResponderEvent) => {
        if (!disabled) {
            scale.value = withTiming(scaleTo, { duration: PRESS_IN_MS, easing: ease.outQuad });
        }
        onPressIn?.(event);
    };

    const handlePressOut = (event: GestureResponderEvent) => {
        scale.value = withSpring(1, PRESS_SPRING);
        onPressOut?.(event);
    };

    return (
        <AnimatedPressable
            {...rest}
            disabled={disabled}
            onPressIn={handlePressIn}
            onPressOut={handlePressOut}
            style={[style, animatedStyle]}
        >
            {children}
        </AnimatedPressable>
    );
};

export default PressableScale;
