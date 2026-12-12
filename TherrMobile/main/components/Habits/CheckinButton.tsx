import React, {
    useEffect, useLayoutEffect, useRef, useState,
} from 'react';
import {
    ActivityIndicator,
    ColorValue,
    Pressable,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import Animated, {
    interpolateColor,
    ReduceMotion,
    SharedValue,
    useAnimatedProps,
    useAnimatedStyle,
    useSharedValue,
    withDelay,
    withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import { ITherrThemeColors } from '../../styles/themes';
import PressableScale from '../Motion/PressableScale';
import { ease, FADE_MS } from '../Motion/motion';
import { triggerClaimPressFeedback, triggerClaimSuccessFeedback } from '../../utilities/rewardFeedback';

interface ICheckinButtonProps {
    isCompleted?: boolean;
    isLoading?: boolean;
    isDisabled?: boolean;
    onPress: () => void;
    title?: string;
    completedTitle?: string;
    /**
     * "Add a note or photo." When provided, a persistent secondary action is
     * shown once the day is checked in — the only way back into the proof sheet
     * that survives the success toast being missed or dismissed. Confirming it
     * re-POSTs the same (habitGoalId, date) pair, which the users-service upsert
     * merges onto the existing row without re-crediting the streak. Omit it and
     * the button behaves exactly as before.
     */
    onAddDetail?: () => void;
    addDetailTitle?: string;
    /**
     * The habit card's size (#3446): a pill at the right of the card's first row rather than a
     * full-width bar. Same states, same animation; only the box and the label shrink.
     */
    compact?: boolean;
    /** Read out in place of `completedTitle`, where that is too short to stand alone ("Done"). */
    completedAccessibilityLabel?: string;
    themeHabits: {
        colors: ITherrThemeColors;
        styles: any;
    };
}

// ---- The completion, in ms from the moment the button turns "done" -----------------------------

/** The button's colour moves from the action colour to the done tint. Colour, so it runs even with reduced motion. */
const FILL_MS = 260;
/** The disc of the check mark pops in with a small overshoot. */
const RING_POP_MS = 240;
/** The tick draws itself across the disc once the disc is mostly in. */
const CHECK_DRAW_AT_MS = 140;
const CHECK_DRAW_MS = 220;
/** The success haptic and coin tick land as the tick starts to draw: on the frame that reads as "done". */
const SUCCESS_CUE_AT_MS = CHECK_DRAW_AT_MS;
/** The label slides in just behind the colour change. */
const LABEL_AT_MS = 60;
const LABEL_MS = 200;
const LABEL_SLIDE = 6;

/**
 * How recently this button must have been pressed for a change to "done" to be celebrated.
 *
 * `isCompleted` also turns true without the user touching this button: today's check-ins load
 * after the screen opens, a queued offline check-in syncs, another device checks in. Animating
 * those would replay a celebration for something the user did hours ago, and buzz the phone with
 * it. So the completion only plays when it follows a press here. The window is generous because
 * HabitDetail waits for the server before turning done (the dashboard is optimistic and turns done
 * on the same tick), and a slow network must not cost the user their moment.
 */
const CELEBRATE_WINDOW_MS = 30000;

// ---- The check mark ---------------------------------------------------------------------------

const ICON_SIZE = 24;
const CHECK_RADIUS = 10;
const CHECK_PATH = 'M7.2 12.4 L10.6 15.8 L16.9 9.2';
/** A little over the path's length (about 14.0), so the dash fully covers it at rest. */
const CHECK_PATH_LENGTH = 15;
const CHECK_STROKE_WIDTH = 2.4;

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * The done state's icon: a filled disc with a tick, the shape of Material's `check-circle`, drawn
 * in SVG so the tick can draw itself in. The tick is stroked in the surface colour, which is what
 * shows through the cut-out of the icon font's glyph it replaces.
 */
const CheckMark = ({
    ring,
    draw,
    inkColor,
    cutoutColor,
}: {
    ring: SharedValue<number>;
    draw: SharedValue<number>;
    inkColor: ColorValue;
    cutoutColor: ColorValue;
}) => {
    const ringProps = useAnimatedProps(() => ({
        r: CHECK_RADIUS * ring.value,
    }));
    const tickProps = useAnimatedProps(() => ({
        strokeDashoffset: CHECK_PATH_LENGTH * (1 - draw.value),
    }));

    return (
        <Svg width={ICON_SIZE} height={ICON_SIZE} viewBox={`0 0 ${ICON_SIZE} ${ICON_SIZE}`}>
            <AnimatedCircle
                cx={ICON_SIZE / 2}
                cy={ICON_SIZE / 2}
                r={CHECK_RADIUS}
                fill={inkColor}
                animatedProps={ringProps}
            />
            <AnimatedPath
                d={CHECK_PATH}
                fill="none"
                stroke={cutoutColor}
                strokeWidth={CHECK_STROKE_WIDTH}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={CHECK_PATH_LENGTH}
                animatedProps={tickProps}
            />
        </Svg>
    );
};

/**
 * Slides and fades its content in when it mounts, or shows it at once when there is nothing to
 * celebrate. Mounted fresh for each state (by `key`) because the hidden start has to be its first
 * frame: resetting a value the visible label already holds reaches the screen a frame or two after
 * the new text does, and the finished label flashes before its own entrance.
 */
const LabelEntrance = ({ getIsAnimated, children }: { getIsAnimated: () => boolean; children: React.ReactNode }) => {
    const [isAnimated] = useState(getIsAnimated);
    const progress = useSharedValue(isAnimated ? 0 : 1);

    useEffect(() => {
        if (isAnimated) {
            progress.value = withDelay(LABEL_AT_MS, withTiming(1, { duration: LABEL_MS, easing: ease.outCubic }));
        }
    }, [isAnimated, progress]);

    const entranceStyle = useAnimatedStyle(() => ({
        opacity: progress.value,
        transform: [{ translateX: -LABEL_SLIDE * (1 - progress.value) }],
    }));

    return <Animated.View style={entranceStyle}>{children}</Animated.View>;
};

/** A theme style's colour, read once rather than duplicated here and allowed to drift. */
const getStyleColor = (style: any, key: 'backgroundColor' | 'borderColor' | 'color', fallback: string): string => {
    const value = StyleSheet.flatten(style)?.[key];
    return typeof value === 'string' ? value : fallback;
};

const CheckinButton: React.FC<ICheckinButtonProps> = ({
    isCompleted = false,
    isLoading = false,
    isDisabled = false,
    onPress,
    title = 'Check In',
    completedTitle = 'Completed!',
    onAddDetail,
    addDetailTitle = 'Add a note or photo',
    compact = false,
    completedAccessibilityLabel,
    themeHabits,
}) => {
    const { styles, colors } = themeHabits;

    const actionColor = getStyleColor(styles.checkinButton, 'backgroundColor', colors.primary3);
    const disabledColor = getStyleColor(styles.checkinButtonDisabled, 'backgroundColor', colors.primary4);
    const doneColor = getStyleColor(styles.checkinButtonCompleted, 'backgroundColor', actionColor);
    const doneBorderColor = getStyleColor(styles.checkinButtonCompleted, 'borderColor', doneColor);
    const doneInkColor = getStyleColor(styles.checkinButtonIconCompleted, 'color', colors.brandingWhite);
    const actionTextColor = getStyleColor(styles.checkinButtonText, 'color', colors.brandingWhite);
    const doneTextColor = getStyleColor(styles.checkinButtonTextCompleted, 'color', actionTextColor);
    // A disabled button keeps its own colour throughout; there is nothing to celebrate on it.
    const fromColor = isDisabled ? disabledColor : actionColor;
    const toColor = isDisabled ? disabledColor : doneColor;
    // From the fill colour, so the border is invisible until the done outline fades in.
    const toBorderColor = isDisabled ? disabledColor : doneBorderColor;

    const settled = isCompleted ? 1 : 0;
    /** 0 = the action colour, 1 = the done tint. */
    const fill = useSharedValue(settled);
    const ring = useSharedValue(settled);
    const draw = useSharedValue(settled);
    const lastPressAtRef = useRef(0);
    const wasCompletedRef = useRef(isCompleted);
    const cueTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const getIsFromPress = () => Date.now() - lastPressAtRef.current < CELEBRATE_WINDOW_MS;

    useEffect(() => () => {
        if (cueTimeoutRef.current) {
            clearTimeout(cueTimeoutRef.current);
        }
    }, []);

    // A layout effect, so a change that is *not* celebrated lands before paint rather than showing
    // one frame of an empty check mark.
    useLayoutEffect(() => {
        if (wasCompletedRef.current === isCompleted) {
            return;
        }
        wasCompletedRef.current = isCompleted;
        if (cueTimeoutRef.current) {
            clearTimeout(cueTimeoutRef.current);
            cueTimeoutRef.current = null;
        }
        const target = isCompleted ? 1 : 0;
        const isFromPress = getIsFromPress();

        if (!isFromPress) {
            fill.value = target;
            ring.value = target;
            draw.value = target;
            return;
        }

        const colourTiming = { duration: FILL_MS, easing: ease.inOutCubic, reduceMotion: ReduceMotion.Never };

        if (isCompleted) {
            fill.value = withTiming(1, colourTiming);
            ring.value = 0;
            ring.value = withTiming(1, { duration: RING_POP_MS, easing: ease.outBack });
            draw.value = 0;
            draw.value = withDelay(CHECK_DRAW_AT_MS, withTiming(1, { duration: CHECK_DRAW_MS, easing: ease.outQuad }));
            cueTimeoutRef.current = setTimeout(() => {
                cueTimeoutRef.current = null;
                triggerClaimSuccessFeedback();
            }, SUCCESS_CUE_AT_MS);
            return;
        }

        // The check-in was refused and rolled back: the button eases back to the action it still is.
        // That press is spent, so a later load turning the habit done is not celebrated on its behalf.
        lastPressAtRef.current = 0;
        fill.value = withTiming(0, { ...colourTiming, duration: FADE_MS });
        ring.value = 0;
        draw.value = 0;
    }, [isCompleted, fill, ring, draw]);

    const fillStyle = useAnimatedStyle(() => ({
        backgroundColor: interpolateColor(fill.value, [0, 1], [fromColor, toColor]),
        borderColor: interpolateColor(fill.value, [0, 1], [fromColor, toBorderColor]),
    }));

    // The label's colour moves with the fill. Switched outright, the done ink sits on the action
    // colour until the fill catches up, and dark green on purple cannot be read.
    const labelColorStyle = useAnimatedStyle(() => ({
        color: interpolateColor(fill.value, [0, 1], [actionTextColor, doneTextColor]),
    }));

    const handlePress = () => {
        lastPressAtRef.current = Date.now();
        triggerClaimPressFeedback();
        onPress();
    };

    const getButtonStyle = () => {
        if (isDisabled) {
            return styles.checkinButtonDisabled;
        }
        if (isCompleted) {
            return styles.checkinButtonCompleted;
        }
        return styles.checkinButton;
    };

    const renderContent = () => {
        if (isLoading) {
            return <ActivityIndicator color={colors.brandingWhite} size="small" />;
        }
        return (
            <>
                {isCompleted ? (
                    <CheckMark
                        ring={ring}
                        draw={draw}
                        inkColor={doneInkColor}
                        cutoutColor={colors.surface || colors.brandingWhite}
                    />
                ) : !compact && (
                    // The compact pill is words only ("Check in"), as the card's mockup draws it.
                    <MaterialIcon
                        name="add-circle"
                        size={ICON_SIZE}
                        style={styles.checkinButtonIcon}
                    />
                )}
                <LabelEntrance key={isCompleted ? 'done' : 'action'} getIsAnimated={getIsFromPress}>
                    <Animated.Text
                        style={[
                            styles.checkinButtonText,
                            compact && styles.checkinButtonTextCompact,
                            compact && !isCompleted && styles.checkinButtonTextCompactNoIcon,
                            isCompleted && styles.checkinButtonTextCompleted,
                            labelColorStyle,
                        ]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={compact ? 1.3 : undefined}
                    >
                        {isCompleted ? completedTitle : title}
                    </Animated.Text>
                </LabelEntrance>
            </>
        );
    };

    const isInert = isDisabled || isLoading || isCompleted;
    const button = (
        <PressableScale
            style={compact ? styles.checkinButtonContainerCompact : styles.checkinButtonContainer}
            onPress={handlePress}
            disabled={isInert}
            accessibilityRole="button"
            accessibilityLabel={isCompleted ? (completedAccessibilityLabel || completedTitle) : title}
            accessibilityState={{ disabled: isInert, busy: isLoading }}
        >
            <Animated.View style={[getButtonStyle(), compact && styles.checkinButtonCompact, fillStyle]}>
                {renderContent()}
            </Animated.View>
        </PressableScale>
    );

    // The check-in commits on the first tap and the proof sheet is only offered
    // from the success toast, which is transient. Once the day is done, keep a
    // standing entry point to attach a note or photo so an accidentally-closed
    // (or missed) sheet is not a dead end.
    const showAddDetail = isCompleted && !!onAddDetail;

    // One tree shape in both states. Returning the bare button while pending and a wrapper once
    // done would remount the button at the exact moment it turns done, resetting the animation
    // that is meant to play then.
    return (
        <View style={showAddDetail ? styles.checkinButtonWithDetailContainer : undefined}>
            {button}
            {showAddDetail && (
                <LabelEntrance getIsAnimated={getIsFromPress}>
                    <Pressable
                        style={({ pressed }) => [
                            styles.checkinAddDetailButton,
                            pressed && styles.pressedOpacity,
                        ]}
                        onPress={onAddDetail}
                        disabled={isLoading}
                        accessibilityRole="button"
                        accessibilityLabel={addDetailTitle}
                    >
                        <MaterialIcon
                            name="add-a-photo"
                            size={16}
                            style={styles.checkinAddDetailIcon}
                        />
                        <Text style={styles.checkinAddDetailText}>
                            {addDetailTitle}
                        </Text>
                    </Pressable>
                </LabelEntrance>
            )}
        </View>
    );
};

export default CheckinButton;
