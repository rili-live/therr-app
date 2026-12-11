import React, { useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Color from 'color';
import Animated, {
    ReduceMotion,
    useAnimatedStyle,
    useSharedValue,
    withDelay,
    withSequence,
    withSpring,
    withTiming,
} from 'react-native-reanimated';
import { IPactMember } from 'therr-react/types';
import { ITherrThemeColors } from '../../styles/themes';
import useReduceMotion from '../Motion/useReduceMotion';
import {
    CHECKIN_SETTLE_MS, ease, FADE_MS, POP_IN_MS, POP_SCALE, POP_SPRING,
} from '../Motion/motion';
import { getMemberInitials } from './PactMemberRow';
import { triggerClaimSuccessFeedback } from '../../utilities/rewardFeedback';

const DOT_SIZE = 26;
/** How far apart the two avatars start before they meet. */
const MEET_OFFSET = 14;
const MEET_MS = 360;

const localStyles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'center',
        maxWidth: '100%',
        marginTop: 12,
        paddingVertical: 6,
        paddingHorizontal: 12,
        borderRadius: 999,
    },
    avatars: {
        flexDirection: 'row',
        alignItems: 'center',
        width: DOT_SIZE * 2 - 8,
        height: DOT_SIZE,
    },
    dot: {
        position: 'absolute',
        width: DOT_SIZE,
        height: DOT_SIZE,
        borderRadius: DOT_SIZE / 2,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 2,
    },
    initial: {
        fontSize: 11,
        fontWeight: '700',
    },
    flame: {
        fontSize: 16,
        marginLeft: 6,
    },
    label: {
        flexShrink: 1,
        fontSize: 13,
        fontWeight: '600',
        marginLeft: 6,
    },
});

interface IPactTogetherBadgeProps {
    members: IPactMember[];
    /** Animate in (first time today). Otherwise render the settled state. */
    play: boolean;
    /** `play` is not known yet: hold the badge's place, hidden, until it is. */
    isPending?: boolean;
    /** Wait for the check-in animation that completed the set before playing. */
    afterCheckin?: boolean;
    colors: ITherrThemeColors;
    translate: (key: string, params?: any) => string;
}

/**
 * "Everyone checked in today" on a pact (#3423): two avatars meet and a flame pops between them,
 * once per pact per day. Settled, it is the same row standing still. With reduced motion it fades
 * in. The success haptic fires with the flame, because the moment is a payoff.
 */
const PactTogetherBadge = ({
    members,
    play,
    isPending = false,
    afterCheckin = false,
    colors,
    translate,
}: IPactTogetherBadgeProps) => {
    const isReduceMotion = useReduceMotion();
    const isPair = members.length <= 2;
    const [first, second] = members;

    // Settled values; an animated play starts them apart and hidden. So does a pending one, because
    // `play` is answered from storage after the badge has mounted.
    const initial = play || isPending ? 0 : 1;
    const meet = useSharedValue(initial);
    const flameScale = useSharedValue(initial);
    const opacity = useSharedValue(initial);
    const hasPlayedRef = useRef(false);

    useEffect(() => {
        if (isPending || hasPlayedRef.current) {
            return undefined;
        }
        if (!play) {
            meet.value = 1;
            flameScale.value = 1;
            opacity.value = 1;
            return undefined;
        }
        hasPlayedRef.current = true;
        const delay = afterCheckin ? CHECKIN_SETTLE_MS : 0;
        if (isReduceMotion) {
            meet.value = 1;
            flameScale.value = 1;
            // A cross-fade is not motion, so it (and its wait) runs with reduced motion too.
            opacity.value = withDelay(delay, withTiming(1, { duration: FADE_MS }), ReduceMotion.Never);
        } else {
            opacity.value = withDelay(delay, withTiming(1, { duration: FADE_MS }));
            meet.value = withDelay(delay, withTiming(1, { duration: MEET_MS, easing: ease.outBack }));
            flameScale.value = withDelay(delay + MEET_MS, withSequence(
                withTiming(POP_SCALE, { duration: POP_IN_MS, easing: ease.outQuad }),
                withSpring(1, POP_SPRING),
            ));
        }
        const timer = setTimeout(triggerClaimSuccessFeedback, delay + (isReduceMotion ? 0 : MEET_MS));
        return () => clearTimeout(timer);
        // Plays once, when `play` is known to be true. The shared values are stable refs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [play, isPending]);

    const rowStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
    const leftStyle = useAnimatedStyle(() => ({
        transform: [{ translateX: -MEET_OFFSET * (1 - meet.value) }],
    }));
    const rightStyle = useAnimatedStyle(() => ({
        transform: [{ translateX: DOT_SIZE - 8 + MEET_OFFSET * (1 - meet.value) }],
    }));
    const flameStyle = useAnimatedStyle(() => ({
        transform: [{ scale: flameScale.value }],
    }));

    if (!first || !second) {
        return null;
    }

    const label = translate(isPair ? 'pages.pacts.togetherTodayPair' : 'pages.pacts.togetherTodayGroup');
    const dotColors = {
        backgroundColor: colors.brand,
        borderColor: colors.surface,
    };
    const rowBackground = new Color(colors.alertSuccess).alpha(0.14).string();

    return (
        <Animated.View
            accessible
            accessibilityLabel={label}
            style={[localStyles.row, { backgroundColor: rowBackground }, rowStyle]}
        >
            <View style={localStyles.avatars}>
                <Animated.View style={[localStyles.dot, dotColors, rightStyle]}>
                    <Text style={[localStyles.initial, { color: colors.onBrand }]}>{getMemberInitials(second)}</Text>
                </Animated.View>
                <Animated.View style={[localStyles.dot, dotColors, leftStyle]}>
                    <Text style={[localStyles.initial, { color: colors.onBrand }]}>{getMemberInitials(first)}</Text>
                </Animated.View>
            </View>
            <Animated.Text style={[localStyles.flame, flameStyle]}>{'🔥'}</Animated.Text>
            <Text style={[localStyles.label, { color: colors.onSurface }]}>{label}</Text>
        </Animated.View>
    );
};

export default PactTogetherBadge;
