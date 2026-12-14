import React from 'react';
import { Pressable, Text, View } from 'react-native';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import { ITherrThemeColors } from '../../styles/themes';

interface IHabitsHeaderPactsButtonProps {
    /** Toggles between the habit list and the Pacts view. */
    onPress: () => void;
    /**
     * The Pacts view is showing. The button then shows the tab bar's Habits icon and takes the
     * user back: one button that points where it goes, never where they already are.
     */
    isPactsViewShown: boolean;
    /** Invites waiting on this user's answer: the badge, counted as on the tab bar badge. */
    pactInviteCount: number;
    themeHabits: {
        colors: ITherrThemeColors;
        styles: any;
    };
    translate: (key: string, params?: any) => string;
}

/**
 * The Habits dashboard's entry to the Pacts view, in the app's top bar at the right of
 * "My Habits" (#3463). It used to sit in the greeting row beside the today ring, where two
 * status-looking circles stood side by side.
 *
 * The dashboard hands it to Layout's header through the `headerRightAccessory` screen option, so
 * no other screen's header changes. It is rendered before the header's own right-hand menu.
 */
const HabitsHeaderPactsButton = ({
    onPress,
    isPactsViewShown,
    pactInviteCount,
    themeHabits,
    translate,
}: IHabitsHeaderPactsButtonProps) => {
    const { styles } = themeHabits;
    // In the Pacts view the invites are listed right below, so the badge would only repeat them.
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
            hitSlop={4}
            testID="dashboard-pacts-button"
            style={({ pressed }) => [styles.headerPactsButton, pressed && styles.pressedOpacity]}
        >
            {/* A handshake for pacts; the tab bar's Habits icon to go back. */}
            <MaterialIcon
                name={isPactsViewShown ? 'check-circle' : 'handshake'}
                size={26}
                style={styles.dashboardPactsButtonIcon}
                testID={isPactsViewShown ? 'dashboard-pacts-button-habits-icon' : 'dashboard-pacts-button-pacts-icon'}
            />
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

export default React.memo(HabitsHeaderPactsButton);
