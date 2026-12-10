import React, { useEffect, useRef } from 'react';
import { StyleSheet, View, Text } from 'react-native';
import Animated, {
    useAnimatedStyle,
    useSharedValue,
    withSequence,
    withSpring,
    withTiming,
} from 'react-native-reanimated';
import { IStreak } from 'therr-react/types';
import AnimatedProgressBar from '../Motion/AnimatedProgressBar';
import CountUpText, { useCountUp } from '../Motion/CountUpText';
import {
    ease, POP_IN_MS, POP_SCALE, POP_SPRING,
} from '../Motion/motion';
import { ITherrThemeColors } from '../../styles/themes';
import { CadenceKind } from '../../routes/Pacts/cadenceOptions';

interface IStreakWidgetProps {
    streak: IStreak;
    title?: string;
    /**
     * Collapses the widget into two rows (title + badge, then the progress bar with
     * its milestone summary and freeze pips inline). Used where the widget shares the
     * viewport with scrollable content below it, such as the profile header.
     */
    compact?: boolean;
    /**
     * Drops the widget's own card chrome — surface colour, shadow, padding, side
     * margins — for call sites that render it *inside* another card. Without it a
     * habit row in a list draws a card within a card and pays for two sets of insets.
     */
    embedded?: boolean;
    /**
     * The habit's cadence, which decides what the number beside the badge is counting.
     *
     * `currentStreak` has always incremented by one per honoured check-in, never per calendar
     * day — the two were the same number only because every habit was daily. For a habit that
     * asks for four check-ins a week, "12 days" is wrong by a factor of about two, and wrong in
     * the direction that makes the user distrust it: they can see they have not done this
     * twelve days running.
     *
     * Omitted means daily, which is what every call site written before cadence existed means,
     * and what the app-level daily streak on the profile genuinely is — that one really does
     * count calendar days.
     */
    cadenceKind?: CadenceKind;
    themeHabits: {
        colors: ITherrThemeColors;
        styles: any;
    };
    translate: (key: string, params?: any) => string;
}

const MILESTONES = [3, 7, 14, 30, 60, 90, 180, 365];

const localStyles = StyleSheet.create({
    // The number before it already carries the badge text's left margin.
    badgeUnit: {
        marginLeft: 0,
    },
});

/** Beyond this the pips stop being countable at a glance; the rest collapse into "+N". */
const MAX_RENDERED_FREEZE_PIPS = 5;

const FREEZE_GLYPH = '❄️'; // snowflake

const getNextMilestone = (currentStreak: number): number | null => {
    const next = MILESTONES.find((m) => m > currentStreak);
    return next || null;
};

const getStreakEmoji = (currentStreak: number): string => {
    if (currentStreak >= 365) {return '🏆';} // trophy
    if (currentStreak >= 180) {return '💎';} // gem
    if (currentStreak >= 90) {return '⭐';} // star
    if (currentStreak >= 60) {return '🔥';} // fire
    if (currentStreak >= 30) {return '💪';} // muscle
    if (currentStreak >= 14) {return '🌟';} // glowing star
    if (currentStreak >= 7) {return '✨';} // sparkles
    if (currentStreak >= 3) {return '🚀';} // rocket
    return '🌱'; // seedling
};

/**
 * One pip per streak freeze the habit was allotted, spent ones outlined rather than filled.
 *
 * Replaces a sentence carrying a bare count ("2 streak freezes left"), which told the reader
 * how much cover they had but not how much they started with — so there was no way to see that
 * two of three were already gone without doing arithmetic the screen never showed. Slots are
 * rendered for the whole allotment for exactly that reason.
 */
const FreezePips = ({
    allotted,
    remaining,
    compact = false,
    themeHabits,
    translate,
}: {
    allotted: number;
    remaining: number;
    compact?: boolean;
    themeHabits: IStreakWidgetProps['themeHabits'];
    translate: IStreakWidgetProps['translate'];
}) => {
    const rendered = Math.min(allotted, MAX_RENDERED_FREEZE_PIPS);
    const overflow = allotted - rendered;

    return (
        <View
            style={compact
                ? themeHabits.styles.streakFreezeRowCompact
                : themeHabits.styles.streakFreezePipRow}
            accessibilityRole="image"
            accessibilityLabel={translate('pages.habits.streak.freezePipsAccessibility', {
                remaining,
                total: allotted,
            })}
        >
            {Array.from({ length: rendered }, (_unused, index) => (
                <View
                    key={index}
                    style={[
                        themeHabits.styles.streakFreezePip,
                        compact && themeHabits.styles.streakFreezePipCompact,
                        index < remaining
                            ? themeHabits.styles.streakFreezePipAvailable
                            : themeHabits.styles.streakFreezePipSpent,
                    ]}
                >
                    <Text style={[
                        themeHabits.styles.streakFreezePipText,
                        compact && themeHabits.styles.streakFreezePipTextCompact,
                    ]}>
                        {FREEZE_GLYPH}
                    </Text>
                </View>
            ))}
            {overflow > 0 && (
                <Text style={themeHabits.styles.streakFreezeOverflowText}>
                    {`+${overflow}`}
                </Text>
            )}
        </View>
    );
};

/**
 * "day" / "days" for a daily habit, "check-in" / "check-ins" for anything else.
 *
 * Keeping the daily wording untouched matters as much as changing the other: it is what every
 * existing user sees, and it is still literally true for them.
 */
/**
 * Whether a streak on this cadence counts check-ins rather than days. Shared with the habit card's
 * at-risk line (#3172), so the card's badge and the line above it never disagree on the unit.
 */
export const isCheckinStreakUnit = (cadenceKind?: CadenceKind): boolean => !!cadenceKind && cadenceKind !== 'daily';

const getStreakUnitKey = (currentStreak: number, cadenceKind?: CadenceKind): string => {
    if (!isCheckinStreakUnit(cadenceKind)) {
        return currentStreak === 1 ? 'pages.habits.streak.day' : 'pages.habits.streak.days';
    }
    return currentStreak === 1 ? 'pages.habits.streak.checkin' : 'pages.habits.streak.checkins';
};

const StreakWidget: React.FC<IStreakWidgetProps> = ({
    streak,
    title,
    compact = false,
    embedded = false,
    cadenceKind,
    themeHabits,
    translate,
}) => {
    const resolvedTitle = title ?? translate('pages.habits.currentStreak');
    const nextMilestone = getNextMilestone(streak.currentStreak);
    const progress = nextMilestone
        ? (streak.currentStreak / nextMilestone) * 100
        : 100;
    const emoji = streak.emoji || getStreakEmoji(streak.currentStreak);
    const graceDaysRemaining = Math.max(streak.gracePeriodDays - streak.graceDaysUsed, 0);
    // Rendered whether or not any are left. The count only means something
    // alongside the rule it belongs to, and the moment the user most needs to
    // know the net is gone is exactly the moment the old condition hid the line.
    const hasFreezeAllowance = streak.gracePeriodDays > 0;
    const hasGraceDays = hasFreezeAllowance && graceDaysRemaining > 0;

    // A check-in that extends the streak counts the number up and pops the badge; a screen
    // opening, or a list row scrolling into view, does neither (see `useCountUp`). Reduced motion
    // is Reanimated's system default here, which lands both on their final frame at once.
    const streakCount = useCountUp(streak.currentStreak);
    const badgePop = useSharedValue(1);
    const previousStreakRef = useRef(streak.currentStreak);
    useEffect(() => {
        const previous = previousStreakRef.current;
        previousStreakRef.current = streak.currentStreak;
        if (streak.currentStreak > previous) {
            badgePop.value = withSequence(
                withTiming(POP_SCALE, { duration: POP_IN_MS, easing: ease.outQuad }),
                withSpring(1, POP_SPRING),
            );
        }
    }, [streak.currentStreak, badgePop]);
    const badgePopStyle = useAnimatedStyle(() => ({
        transform: [{ scale: badgePop.value }],
    }));

    const getRiskBadgeStyle = () => {
        switch (streak.riskLevel) {
            case 'safe':
                return themeHabits.styles.streakBadgeSafe;
            case 'at_risk':
                return themeHabits.styles.streakBadgeAtRisk;
            case 'critical':
                return themeHabits.styles.streakBadgeCritical;
            default:
                return themeHabits.styles.streakBadge;
        }
    };

    const badgeTextStyle = [
        themeHabits.styles.streakBadgeText,
        compact && themeHabits.styles.streakBadgeTextCompact,
    ];
    const badge = (
        <Animated.View style={[
            themeHabits.styles.streakBadge,
            getRiskBadgeStyle(),
            compact && themeHabits.styles.streakBadgeCompact,
            badgePopStyle,
        ]}>
            <Text style={[
                themeHabits.styles.streakBadgeEmoji,
                compact && themeHabits.styles.streakBadgeEmojiCompact,
            ]}>{emoji}</Text>
            <CountUpText
                value={streakCount.value}
                finalValue={streak.currentStreak}
                fromValue={streakCount.fromValue}
                isCounting={streakCount.isCounting}
                style={badgeTextStyle}
            />
            {/* The number owns the badge text's left margin; the unit follows after a space. */}
            <Text style={[badgeTextStyle, localStyles.badgeUnit]}>
                {` ${translate(getStreakUnitKey(streak.currentStreak, cadenceKind))}`}
            </Text>
        </Animated.View>
    );

    const progressBar = (
        <AnimatedProgressBar
            percent={progress}
            cycleKey={nextMilestone}
            trackStyle={[
                themeHabits.styles.streakProgressBar,
                compact && themeHabits.styles.streakProgressBarCompact,
            ]}
            fillStyle={[
                themeHabits.styles.streakProgressFill,
                compact && themeHabits.styles.streakProgressFillCompact,
            ]}
        />
    );

    if (compact) {
        // Milestone collapses onto a single abbreviated line beside the progress bar, and the
        // freezes become pips on that same line, so the whole widget stays two rows tall.
        const meta = nextMilestone
            ? `${streak.currentStreak}/${nextMilestone} · ${translate('pages.habits.streak.nextMilestoneCompact', { days: nextMilestone })}`
            : '';
        const hasMetaRow = !!meta || hasFreezeAllowance;

        return (
            <View style={[
                themeHabits.styles.streakWidgetContainerCompact,
                embedded && themeHabits.styles.streakWidgetContainerEmbedded,
            ]}>
                <View style={themeHabits.styles.streakWidgetHeaderCompact}>
                    <Text style={[
                        themeHabits.styles.streakWidgetTitle,
                        themeHabits.styles.streakWidgetTitleCompact,
                    ]} numberOfLines={1}>{resolvedTitle}</Text>
                    {badge}
                </View>
                {hasMetaRow && (
                    <View style={themeHabits.styles.streakProgressRowCompact}>
                        {!!nextMilestone && progressBar}
                        {!!meta && (
                            <Text style={themeHabits.styles.streakMetaTextCompact} numberOfLines={1}>
                                {meta}
                            </Text>
                        )}
                        {hasFreezeAllowance && (
                            <FreezePips
                                allotted={streak.gracePeriodDays}
                                remaining={graceDaysRemaining}
                                compact
                                themeHabits={themeHabits}
                                translate={translate}
                            />
                        )}
                    </View>
                )}
            </View>
        );
    }

    return (
        <View style={[
            themeHabits.styles.streakWidgetContainer,
            embedded && themeHabits.styles.streakWidgetContainerEmbedded,
        ]}>
            <View style={themeHabits.styles.streakWidgetHeader}>
                <Text style={themeHabits.styles.streakWidgetTitle}>{resolvedTitle}</Text>
                {badge}
            </View>

            {nextMilestone && (
                <View style={themeHabits.styles.streakProgressContainer}>
                    {progressBar}
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={themeHabits.styles.streakMilestoneText}>
                            {translate('pages.habits.streak.nextMilestone', { days: nextMilestone })}
                        </Text>
                        <Text style={themeHabits.styles.streakProgressText}>
                            {streak.currentStreak}/{nextMilestone}
                        </Text>
                    </View>
                </View>
            )}

            {hasFreezeAllowance && (
                <View style={themeHabits.styles.streakFreezeSection}>
                    <View style={themeHabits.styles.streakFreezeHeaderRow}>
                        <Text style={themeHabits.styles.streakFreezeLabel}>
                            {translate('pages.habits.streak.freezesLabel', {
                                remaining: graceDaysRemaining,
                                total: streak.gracePeriodDays,
                            })}
                        </Text>
                        <FreezePips
                            allotted={streak.gracePeriodDays}
                            remaining={graceDaysRemaining}
                            themeHabits={themeHabits}
                            translate={translate}
                        />
                    </View>
                    <Text style={[
                        themeHabits.styles.streakFreezeCaption,
                        !hasGraceDays && themeHabits.styles.streakFreezeCaptionExhausted,
                    ]}>
                        {hasGraceDays
                            ? translate('pages.habits.streak.graceDaysRemaining', {
                                count: graceDaysRemaining,
                            })
                            : translate('pages.habits.streak.graceDaysExhausted')}
                    </Text>
                </View>
            )}
        </View>
    );
};

export default StreakWidget;
