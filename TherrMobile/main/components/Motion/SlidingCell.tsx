import React, {
    useEffect, useLayoutEffect, useRef, useState,
} from 'react';
import {
    Animated, Easing, LayoutChangeEvent, StyleProp, ViewStyle,
} from 'react-native';
import { ROW_MOVE_MS } from './motion';
import useReduceMotion from './useReduceMotion';

interface ISlidingCellProps {
    children?: React.ReactNode;
    onLayout?: (event: LayoutChangeEvent) => void;
    style?: StyleProp<ViewStyle>;
}

interface ISlide {
    /** Where the row starts, relative to where it now belongs. */
    from: number;
    startedAt: number;
    offset: Animated.Value;
}

const moveEasing = Easing.out(Easing.cubic);

/** How far a slide still has to go. Computed, because a native-driven value is stale in JS. */
export const getRemainingOffset = (slide: Pick<ISlide, 'from' | 'startedAt'>, now: number): number => {
    const elapsed = Math.min(1, Math.max(0, (now - slide.startedAt) / ROW_MOVE_MS));
    return slide.from * (1 - moveEasing(elapsed));
};

/**
 * A FlatList cell (`CellRendererComponent`) that slides to its new place when the list re-orders.
 *
 * The row is always laid out where it belongs; only a `translateY` carries it there from where it
 * was, so a slide can end nowhere but in the right place. Reanimated's `LinearTransition` drives
 * the layout frame itself, and on Android a commit landing mid-move (the server's streak, 200ms
 * after the tap) could leave it there: rows stopped partway for good, with one card covering the
 * next one's check-in button.
 *
 * React Native's own `Animated` rather than a shared value, because the starting offset has to be
 * in the same commit as the new layout. A shared value written from JS reaches the screen a frame
 * or more later, and for that long the row shows at its destination before jumping back.
 */
const SlidingCell = ({ children, onLayout, style }: ISlidingCellProps) => {
    const isReduceMotion = useReduceMotion();
    const cellRef = useRef<any>(null);
    const lastYRef = useRef<number | null>(null);
    const [slide, setSlide] = useState<ISlide>(() => ({ from: 0, startedAt: 0, offset: new Animated.Value(0) }));

    // No dependency list: the list re-renders a cell whose index changed, and that commit is the
    // move. It cannot loop: the state is only set when `y` differs from the last one read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useLayoutEffect(() => {
        const y = cellRef.current?.offsetTop;
        if (typeof y !== 'number') {
            return;
        }
        const previousY = lastYRef.current;
        lastYRef.current = y;
        // The first layout is the row appearing, not moving.
        if (previousY === null || previousY === y || isReduceMotion) {
            return;
        }
        const now = Date.now();
        // Plus whatever is left of a move already running, so a second one does not jump.
        const from = previousY - y + getRemainingOffset(slide, now);
        setSlide({ from, startedAt: now, offset: new Animated.Value(from) });
    });

    useEffect(() => {
        if (slide.from === 0) {
            return undefined;
        }
        const move = Animated.timing(slide.offset, {
            toValue: 0,
            duration: ROW_MOVE_MS,
            easing: moveEasing,
            useNativeDriver: true,
        });
        move.start();
        return () => move.stop();
    }, [slide]);

    // A row pushed along by a neighbour changing height is laid out without being rendered, so the
    // effect above never sees it. Its place still has to be current when it next moves.
    const handleLayout = (event: LayoutChangeEvent) => {
        lastYRef.current = event.nativeEvent.layout.y;
        onLayout?.(event);
    };

    return (
        <Animated.View
            ref={cellRef}
            onLayout={handleLayout}
            style={[style, { transform: [{ translateY: slide.offset }] }]}
        >
            {children}
        </Animated.View>
    );
};

export default SlidingCell;
