import React, { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import FontAwesome5Icon from 'react-native-vector-icons/FontAwesome5';
import Animated, {
    ReduceMotion,
    useAnimatedStyle,
    useSharedValue,
    withDelay,
    withSequence,
    withTiming,
} from 'react-native-reanimated';
import useReduceMotion from '../Motion/useReduceMotion';
import { ease, FADE_MS } from '../Motion/motion';
import { triggerClaimPressFeedback } from '../../utilities/rewardFeedback';

const POKE_DISTANCE = 10;
const POKE_MS = 120;
/** How long the hand stays after its two pokes before it fades. */
const HOLD_MS = 700;

const localStyles = StyleSheet.create({
    hand: {
        alignSelf: 'center',
        marginLeft: 8,
    },
});

interface INudgePokeProps {
    color: string;
}

/**
 * A delivered nudge (#3423): a hand pokes twice toward the partner's name, with a light haptic on
 * the first poke, then fades. Mounted only for a `success` nudge outcome, so a cooldown or an
 * undeliverable nudge keeps its toast and nothing else. Remount (a new `key`) to play it again.
 */
const NudgePoke = ({ color }: INudgePokeProps) => {
    const isReduceMotion = useReduceMotion();
    const offset = useSharedValue(0);
    const opacity = useSharedValue(0);

    useEffect(() => {
        triggerClaimPressFeedback();
        const total = isReduceMotion ? FADE_MS + HOLD_MS : POKE_MS * 4 + HOLD_MS;
        // Never: left to the system setting, reduced motion would jump straight to the faded-out end
        // and the hand would not be seen at all. A fade is not motion.
        opacity.value = withSequence(
            ReduceMotion.Never,
            withTiming(1, { duration: FADE_MS }),
            withDelay(total - FADE_MS, withTiming(0, { duration: FADE_MS })),
        );
        if (!isReduceMotion) {
            // Negative is toward the name, which sits to the hand's left.
            const poke = () => withSequence(
                withTiming(-POKE_DISTANCE, { duration: POKE_MS, easing: ease.outBack }),
                withTiming(0, { duration: POKE_MS, easing: ease.outQuad }),
            );
            offset.value = withSequence(poke(), poke());
        }
        // Plays once per mount; the shared values are stable refs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const animatedStyle = useAnimatedStyle(() => ({
        opacity: opacity.value,
        transform: [{ translateX: offset.value }],
    }));

    return (
        <Animated.View pointerEvents="none" testID="nudge-poke" style={[localStyles.hand, animatedStyle]}>
            <FontAwesome5Icon name="hand-point-left" size={18} color={color} />
        </Animated.View>
    );
};

export default NudgePoke;
