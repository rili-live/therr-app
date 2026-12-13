import React from 'react';
import { AccessibilityActionEvent, GestureResponderEvent, Pressable, Text, View } from 'react-native';
import FontAwesome5Icon from 'react-native-vector-icons/FontAwesome5';
import { buildStyles, DPAD_SIZE } from '../../styles/buddyQuest';
import { DIRECTIONS, QuestDirection } from './level';

type Styles = ReturnType<typeof buildStyles>['styles'];

// Touches this close to the D-pad's middle count as no direction, so resting a thumb there
// stops the buddy.
const DEAD_ZONE = DPAD_SIZE * 0.12;

/** Which way a touch at (x, y) on the D-pad points, or null in its dead middle. */
export const getDpadDirection = (x: number, y: number, size: number = DPAD_SIZE): QuestDirection | null => {
    const dx = x - (size / 2);
    const dy = y - (size / 2);
    if (Math.hypot(dx, dy) < DEAD_ZONE) return null;
    if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
    return dy > 0 ? 'down' : 'up';
};

const ARM_POSITION: Record<QuestDirection, { left: number; top: number }> = {
    up: { left: DPAD_SIZE / 3, top: 0 },
    down: { left: DPAD_SIZE / 3, top: (DPAD_SIZE * 2) / 3 },
    left: { left: 0, top: DPAD_SIZE / 3 },
    right: { left: (DPAD_SIZE * 2) / 3, top: DPAD_SIZE / 3 },
};

const ARM_ICON: Record<QuestDirection, string> = {
    up: 'chevron-up',
    down: 'chevron-down',
    left: 'chevron-left',
    right: 'chevron-right',
};

interface IDpadProps {
    styles: Styles;
    iconColor: string;
    activeDirection: QuestDirection | null;
    /** The direction now held, or null when released. Fired on touch and on every change. */
    onDirection: (direction: QuestDirection | null) => void;
    /** A single step, for screen readers (no hold). */
    onStep: (direction: QuestDirection) => void;
    label: string;
    directionLabels: Record<QuestDirection, string>;
}

/**
 * One touch surface rather than four buttons, so sliding a thumb from one arm to another turns
 * the buddy without lifting it, as on a handheld. Screen readers get one custom action per
 * direction instead.
 */
export const QuestDpad = ({
    styles,
    iconColor,
    activeDirection,
    onDirection,
    onStep,
    label,
    directionLabels,
}: IDpadProps) => {
    const track = (event: GestureResponderEvent) => {
        onDirection(getDpadDirection(event.nativeEvent.locationX, event.nativeEvent.locationY));
    };

    const onAccessibilityAction = (event: AccessibilityActionEvent) => {
        const direction = event.nativeEvent.actionName as QuestDirection;
        if (DIRECTIONS.includes(direction)) onStep(direction);
    };

    return (
        <View
            style={styles.dpad}
            // The pad itself takes every touch, so locationX/Y are always relative to it.
            pointerEvents="box-only"
            onStartShouldSetResponder={() => true}
            onMoveShouldSetResponder={() => true}
            onResponderTerminationRequest={() => false}
            onResponderGrant={track}
            onResponderMove={track}
            onResponderRelease={() => onDirection(null)}
            onResponderTerminate={() => onDirection(null)}
            accessible
            accessibilityLabel={label}
            accessibilityActions={DIRECTIONS.map((direction) => ({ name: direction, label: directionLabels[direction] }))}
            onAccessibilityAction={onAccessibilityAction}
        >
            <View style={styles.dpadCenter} />
            {DIRECTIONS.map((direction) => (
                <View
                    key={direction}
                    style={[styles.dpadArm, ARM_POSITION[direction], activeDirection === direction && styles.dpadArmActive]}
                >
                    <FontAwesome5Icon name={ARM_ICON[direction]} size={20} color={iconColor} />
                </View>
            ))}
        </View>
    );
};

interface IActionButtonProps {
    styles: Styles;
    label: string;
    icon: string;
    iconColor: string;
    variant: 'fire' | 'jump';
    onPress: () => void;
}

/** Fires on touch-down — a game button cannot wait for the finger to lift. */
export const QuestActionButton = ({ styles, label, icon, iconColor, variant, onPress }: IActionButtonProps) => (
    <View style={[styles.actionColumn, variant === 'jump' && styles.actionColumnRaised]}>
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityActions={[{ name: 'activate' }]}
            onAccessibilityAction={(event) => { if (event.nativeEvent.actionName === 'activate') onPress(); }}
            onPressIn={onPress}
            hitSlop={8}
            style={({ pressed }) => [
                styles.actionButton,
                variant === 'fire' ? styles.actionButtonFire : styles.actionButtonJump,
                pressed && styles.buttonPressed,
            ]}
        >
            <FontAwesome5Icon name={icon} size={28} color={iconColor} solid />
        </Pressable>
        <Text style={styles.actionLabel} numberOfLines={1}>{label}</Text>
    </View>
);
