import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';
import { ITherrThemeColors } from '../../styles/themes';
import { getCompanionGrowth, ICompanionBrandMembership } from '../../utilities/companionGrowth';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import PixelChameleon from '../HabitCompanion/PixelChameleon';
import ProgressRing from '../Motion/ProgressRing';

// 2 dp per sprite pixel. The ring matches it, and both are shorter than the greeting and subtitle
// this row replaced, so the at-risk habits below did not move down to make room for them.
const COMPANION_SIZE = 48;
const RING_SIZE = 48;
const RING_STROKE_WIDTH = 5;
const PROGRESS_LINE_HIT_SLOP = { top: 14, bottom: 14, left: 6, right: 6 };
// On two lines each half grows away from the other. Reaching into it, the lower half took most of
// the upper one's taps, so the streak opened the leaderboard.
const WRAPPED_STREAK_HIT_SLOP = { top: 28, bottom: 0, left: 6, right: 6 };
const WRAPPED_LEADERBOARD_HIT_SLOP = { top: 0, bottom: 28, left: 6, right: 6 };
// More than centring two halves of different heights on one line can move them.
const WRAPPED_MIN_Y = 10;

interface IHabitsDashboardHeaderProps {
    greeting: string;
    /** Today's progress, from `countTodayProgress`: the number the home-screen widget shows. */
    done: number;
    total: number;
    /** False where the Achievements screen it opens is not available. */
    isCompanionShown: boolean;
    achievements: { [key: string]: any } | undefined | null;
    accountCreatedAt: string | undefined | null;
    /** `user.details.brandVariations`: dates the companion from joining this app, not from the account's creation. */
    brandMemberships?: ICompanionBrandMembership[] | null;
    /** Bump to make the companion hop: a check-in was just made. */
    hopSignal: number;
    /** Bump to make the companion dance: that check-in was the last one open today. */
    danceSignal: number;
    onPressCompanion: () => void;
    /**
     * The app-level daily streak, shown as "63-day streak" with a flame under the greeting and
     * opening the Daily Streak screen; 0 reads "Check in today to start your streak". Null or
     * absent leaves the whole line out: no habits yet, or the streak has not loaded.
     */
    streakDays?: number | null;
    onPressStreak?: () => void;
    /** "#2 Jade League" beside the streak, opening the leaderboard. Absent without a league rank. */
    leaderboardLabel?: string | null;
    /** The label plus what the old card's subtitle said (XP this week), for screen readers. */
    leaderboardAccessibilityLabel?: string;
    onPressLeaderboard?: () => void;
    themeHabits: {
        colors: ITherrThemeColors;
        styles: any;
    };
    translate: (key: string, params?: any) => string;
}

/**
 * The Habits dashboard's header: the greeting and a ring of today's check-ins. The entry to the
 * Pacts view is in the app's top bar (`HabitsHeaderPactsButton`, #3463), not in this row.
 *
 * Under the greeting, one line carries what the progress card under the header used to (#3445):
 * "63-day streak · #2 Jade League", after a flame. Each half is its own button, to Daily Streak and the
 * leaderboard. It shares the greeting's column, beside the 48dp ring, so the header grows by
 * the line rather than by a card, and the habit list starts higher on a small phone.
 *
 * The companion takes the ring's place once every habit due today is checked in: the ring has
 * said all it can at "6/6", and the chameleon appearing is the reward for getting there. Until
 * then it stays out of the row, so the header carries one status at a time. The day being done is
 * derived from the counts rather than set by the tap, so the companion is still there after a
 * restart and gives the ring its place back if the last check-in is refused.
 *
 * Where the companion is switched off, the ring stays, full, as before.
 */
const HabitsDashboardHeader = ({
    greeting,
    done,
    total,
    isCompanionShown,
    achievements,
    accountCreatedAt,
    brandMemberships,
    hopSignal,
    danceSignal,
    onPressCompanion,
    streakDays,
    onPressStreak,
    leaderboardLabel,
    leaderboardAccessibilityLabel,
    onPressLeaderboard,
    themeHabits,
    translate,
}: IHabitsDashboardHeaderProps) => {
    const { colors, styles } = themeHabits;
    const [isLeaderboardWrapped, setIsLeaderboardWrapped] = useState(false);
    const isDayDone = total > 0 && done >= total;
    const isCompanionInRingPlace = isCompanionShown && isDayDone;

    const renderCompanion = () => {
        const { stage } = getCompanionGrowth({
            achievements,
            accountCreatedAt,
            brandMemberships,
            brandVariation: CURRENT_BRAND_VARIATION,
        });
        const label = translate('pages.habits.dashboardCompanionLabel', {
            stageName: translate(`components.habitCompanion.stages.${stage.id}.name`),
        });

        return (
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityHint={translate('pages.habits.dashboardCompanionHint')}
                onPress={onPressCompanion}
                hitSlop={8}
                style={({ pressed }) => pressed && styles.pressedOpacity}
            >
                {/* The sprite is a button of its own that changes colour when tapped. Here a tap
                    opens Achievements, so it is cut off from touch and from screen readers. */}
                <View
                    pointerEvents="none"
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    style={styles.dashboardHeaderCompanion}
                >
                    <PixelChameleon
                        stageId={stage.id}
                        themeColors={colors}
                        size={COMPANION_SIZE}
                        expression="happy"
                        hopSignal={hopSignal}
                        danceSignal={danceSignal}
                        accessibilityLabel={label}
                    />
                </View>
            </Pressable>
        );
    };

    /**
     * The line under the greeting (#3445): an amber flame and "63-day streak", then "#2 Jade
     * League". Each half is a button with a target of at least 44dp: the line is ~17dp tall, and
     * the slop reaches into the greeting above and the tab bar's padding below, neither of which
     * takes a tap. Nothing truncates and font scaling is not capped: at 200% or in fr-ca the
     * league half wraps onto a second line, carrying its separator with it.
     */
    const renderProgressLine = () => {
        // Not loaded yet: nothing, rather than a "0" that changes a moment later.
        if (streakDays === null || streakDays === undefined) {
            return null;
        }
        const hasStreak = streakDays > 0;

        return (
            <View style={styles.dashboardProgressLine} testID="dashboard-progress-line">
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={hasStreak
                        ? translate('pages.habits.overallStreakAccessibility', { count: streakDays })
                        : translate('pages.habits.widget.streakStart')}
                    accessibilityHint={translate('pages.habits.overallStreakHint')}
                    onPress={onPressStreak}
                    hitSlop={isLeaderboardWrapped && leaderboardLabel ? WRAPPED_STREAK_HIT_SLOP : PROGRESS_LINE_HIT_SLOP}
                    testID="dashboard-progress-line-streak"
                    style={({ pressed }) => [styles.dashboardProgressLinePart, pressed && styles.pressedOpacity]}
                >
                    <MaterialIcon
                        name="local-fire-department"
                        size={16}
                        style={hasStreak ? styles.dashboardProgressLineFlame : styles.dashboardProgressLineFlameIdle}
                    />
                    <Text style={hasStreak ? styles.dashboardProgressLineStreak : styles.dashboardProgressLineText}>
                        {hasStreak
                            ? translate('pages.habits.dashboardStreakLine', { count: streakDays })
                            : translate('pages.habits.widget.streakStart')}
                    </Text>
                </Pressable>
                {!!leaderboardLabel && (
                    <View
                        style={styles.dashboardProgressLinePart}
                        onLayout={({ nativeEvent }) => setIsLeaderboardWrapped(nativeEvent.layout.y > WRAPPED_MIN_Y)}
                        testID="dashboard-progress-line-leaderboard-part"
                    >
                        <Text
                            style={styles.dashboardProgressLineSeparator}
                            accessibilityElementsHidden
                            importantForAccessibility="no"
                        >
                            {'·'}
                        </Text>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={leaderboardAccessibilityLabel || leaderboardLabel}
                            onPress={onPressLeaderboard}
                            hitSlop={isLeaderboardWrapped ? WRAPPED_LEADERBOARD_HIT_SLOP : PROGRESS_LINE_HIT_SLOP}
                            testID="dashboard-progress-line-leaderboard"
                            style={({ pressed }) => [styles.dashboardProgressLinePart, pressed && styles.pressedOpacity]}
                        >
                            {/* A trophy and a chevron, so it reads as the way in to the leaderboard. */}
                            <MaterialIcon name="emoji-events" size={16} style={styles.dashboardProgressLineTrophy} />
                            <Text style={styles.dashboardProgressLineLeague}>
                                {leaderboardLabel}
                            </Text>
                            <MaterialIcon name="chevron-right" size={16} style={styles.dashboardProgressLineChevron} />
                        </Pressable>
                    </View>
                )}
            </View>
        );
    };

    return (
        <View style={[styles.dashboardHeader, styles.dashboardHeaderRow]}>
            <View style={styles.dashboardHeaderGreeting}>
                <Text
                    style={styles.dashboardGreeting}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                >
                    {greeting}
                </Text>
                {renderProgressLine()}
            </View>
            {/* Nothing to check in today (no habits, or all paused or resting): no "0 of 0". */}
            {total > 0 && !isCompanionInRingPlace && (
                <View
                    accessible
                    accessibilityRole="progressbar"
                    accessibilityLabel={translate('pages.habits.dashboardTodayLabel', { done, total })}
                    accessibilityValue={{ min: 0, max: total, now: done }}
                >
                    <ProgressRing
                        progress={done / total}
                        size={RING_SIZE}
                        strokeWidth={RING_STROKE_WIDTH}
                        color={styles.dashboardRing.color}
                        trackColor={styles.dashboardRing.backgroundColor}
                    >
                        <Text style={styles.dashboardRingText} maxFontSizeMultiplier={1.2}>
                            {`${done}/${total}`}
                        </Text>
                    </ProgressRing>
                </View>
            )}
            {isCompanionInRingPlace && renderCompanion()}
        </View>
    );
};

// Memoized: the dashboard re-renders for every pending flag, and the sprite is a few hundred rects.
export default React.memo(HabitsDashboardHeader);
