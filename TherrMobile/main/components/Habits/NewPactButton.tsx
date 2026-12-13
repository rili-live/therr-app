import React from 'react';
import { Pressable, Text, View } from 'react-native';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import { ITherrThemeColors } from '../../styles/themes';

interface INewPactButtonProps {
    /**
     * Which thing the button starts. A habit is what you track and a pact is a habit shared with
     * friends (HABITS_PROJECT_BRIEF.md § Naming), so the habits list says "New habit" and only
     * the Pacts view says "New Pact". Both open the same wizard.
     */
    kind?: 'habit' | 'pact';
    onPress: () => void;
    themeHabits: { colors: ITherrThemeColors; styles: any };
    translate: (key: string, params?: any) => string;
}

/**
 * Floating "New habit" / "New Pact" action on the habits dashboard (see `kind`).
 *
 * Both screens previously had no create affordance of their own: the only ways
 * into the invite wizard were `PactPreviewOverlay` (which stops rendering as
 * soon as `activePacts` is non-empty) and the "Invite Someone Else" link inside
 * a Sent-tab invite card (which only exists while an invite is outstanding). A
 * user whose first pact went active therefore had no route back to the wizard.
 */
const NewPactButton: React.FC<INewPactButtonProps> = ({
    kind = 'pact',
    onPress,
    themeHabits,
    translate,
}) => (
    // `box-none` so the absolutely-positioned container never swallows touches
    // meant for the list scrolling underneath it.
    <View style={themeHabits.styles.newPactFabContainer} pointerEvents="box-none">
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={translate(kind === 'habit' ? 'pages.habits.newHabitAccessibility' : 'pages.pacts.createPactAccessibility')}
            onPress={onPress}
            style={({ pressed }) => [
                themeHabits.styles.newPactFab,
                pressed && themeHabits.styles.pressedOpacity,
            ]}
        >
            <MaterialIcon
                name="add"
                size={22}
                style={themeHabits.styles.newPactFabIcon}
            />
            <Text style={themeHabits.styles.newPactFabLabel}>
                {translate(kind === 'habit' ? 'pages.habits.newHabit' : 'pages.pacts.createPact')}
            </Text>
        </Pressable>
    </View>
);

export default NewPactButton;
