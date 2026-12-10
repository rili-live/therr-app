import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';
import { ITherrThemeColors } from '../../styles/themes';
import { getCompanionGrowth } from '../../utilities/companionGrowth';
import PixelChameleon from '../HabitCompanion/PixelChameleon';
import ProgressRing from '../Motion/ProgressRing';

// 2 dp per sprite pixel. The ring matches it, and both are shorter than the greeting and subtitle
// this row replaced, so the at-risk habits below did not move down to make room for them.
const COMPANION_SIZE = 48;
const RING_SIZE = 48;
const RING_STROKE_WIDTH = 5;

interface IHabitsDashboardHeaderProps {
    greeting: string;
    /** Today's progress, from `countTodayProgress`: the number the home-screen widget shows. */
    done: number;
    total: number;
    /** False where the Achievements screen it opens is not available. */
    isCompanionShown: boolean;
    achievements: { [key: string]: any } | undefined | null;
    accountCreatedAt: string | undefined | null;
    /** Bump to make the companion hop: a check-in was just made. */
    hopSignal: number;
    /** Bump to make the companion dance: that check-in was the last one open today. */
    danceSignal: number;
    onPressCompanion: () => void;
    themeHabits: {
        colors: ITherrThemeColors;
        styles: any;
    };
    translate: (key: string, params?: any) => string;
}

/**
 * The Habits dashboard's header: the greeting, a ring of today's check-ins, and the user's
 * companion at the right edge. The companion's mood is derived from the day rather than set by the tap, so it is
 * still happy after a restart and goes back to neutral if the last check-in is refused.
 */
const HabitsDashboardHeader = ({
    greeting,
    done,
    total,
    isCompanionShown,
    achievements,
    accountCreatedAt,
    hopSignal,
    danceSignal,
    onPressCompanion,
    themeHabits,
    translate,
}: IHabitsDashboardHeaderProps) => {
    const { colors, styles } = themeHabits;
    const isDayDone = total > 0 && done >= total;

    const renderCompanion = () => {
        const { stage } = getCompanionGrowth({
            achievements,
            accountCreatedAt,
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
                        expression={isDayDone ? 'happy' : 'neutral'}
                        hopSignal={hopSignal}
                        danceSignal={danceSignal}
                        accessibilityLabel={label}
                    />
                </View>
            </Pressable>
        );
    };

    return (
        <View style={[styles.dashboardHeader, styles.dashboardHeaderRow]}>
            <Text
                style={[styles.dashboardGreeting, styles.dashboardHeaderGreeting]}
                numberOfLines={1}
                adjustsFontSizeToFit
            >
                {greeting}
            </Text>
            {/* Nothing to check in today (no habits, or all paused or resting): no "0 of 0". */}
            {total > 0 && (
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
            {isCompanionShown && renderCompanion()}
        </View>
    );
};

// Memoized: the dashboard re-renders for every pending flag, and the sprite is a few hundred rects.
export default React.memo(HabitsDashboardHeader);
