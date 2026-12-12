import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';
import { ITherrThemeColors } from '../../styles/themes';
import { getCompanionGrowth } from '../../utilities/companionGrowth';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import TherrIcon from '../TherrIcon';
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
    /**
     * Toggles between the habit list and the Pacts view (invites to answer, invites sent, every
     * pact). Absent where pacts are switched off, which leaves the button out.
     */
    onPressPacts?: () => void;
    /**
     * The Pacts view is showing. The button then reads "Habits", with the tab bar's Habits icon,
     * and takes the user back: one button that names where it goes, never where they already are.
     */
    isPactsViewShown?: boolean;
    /** Invites waiting on this user's answer: the button's badge. */
    pactInviteCount?: number;
    themeHabits: {
        colors: ITherrThemeColors;
        styles: any;
    };
    translate: (key: string, params?: any) => string;
}

/**
 * The Habits dashboard's header: the greeting, a ring of today's check-ins and, at the right
 * edge, the entry to the Pacts view.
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
    hopSignal,
    danceSignal,
    onPressCompanion,
    onPressPacts,
    isPactsViewShown = false,
    pactInviteCount = 0,
    themeHabits,
    translate,
}: IHabitsDashboardHeaderProps) => {
    const { colors, styles } = themeHabits;
    const isDayDone = total > 0 && done >= total;
    const isCompanionInRingPlace = isCompanionShown && isDayDone;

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
                        expression="happy"
                        hopSignal={hopSignal}
                        danceSignal={danceSignal}
                        accessibilityLabel={label}
                    />
                </View>
            </Pressable>
        );
    };

    /** Pacts from the habit list, Habits from the Pacts view. */
    const renderViewToggle = (onPress: () => void) => {
        // The badge counts invites to answer; in the Pacts view they are listed right below.
        const isBadged = !isPactsViewShown && pactInviteCount > 0;
        let accessibilityLabel = translate('pages.habits.pactsButtonAccessibility');
        if (isPactsViewShown) {
            accessibilityLabel = translate('pages.habits.pactsView.back');
        } else if (isBadged) {
            accessibilityLabel = translate('pages.habits.pactsButtonAccessibilityWithInvites', { count: pactInviteCount });
        }

        return (
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={accessibilityLabel}
                onPress={onPress}
                hitSlop={8}
                testID="dashboard-pacts-button"
                style={({ pressed }) => [styles.dashboardPactsButton, pressed && styles.pressedOpacity]}
            >
                {isPactsViewShown
                    ? <MaterialIcon name="check-circle" size={20} style={styles.dashboardPactsButtonIcon} />
                    : <TherrIcon name="group" size={20} style={styles.dashboardPactsButtonIcon} />}
                <Text style={styles.dashboardPactsButtonLabel} numberOfLines={1} maxFontSizeMultiplier={1.3}>
                    {translate(isPactsViewShown ? 'pages.habits.tabs.habits' : 'pages.habits.pactsButtonLabel')}
                </Text>
                {isBadged && (
                    <View style={styles.dashboardPactsBadge} pointerEvents="none">
                        <Text style={styles.dashboardPactsBadgeText} maxFontSizeMultiplier={1.2}>
                            {pactInviteCount > 9 ? '9+' : String(pactInviteCount)}
                        </Text>
                    </View>
                )}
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
            {!!onPressPacts && renderViewToggle(onPressPacts)}
        </View>
    );
};

// Memoized: the dashboard re-renders for every pending flag, and the sprite is a few hundred rects.
export default React.memo(HabitsDashboardHeader);
