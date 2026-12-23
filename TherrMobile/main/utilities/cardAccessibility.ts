import { Platform } from 'react-native';

interface ICardAccessibility {
    /** Spread on the outer Pressable. */
    card: Record<string, unknown>;
    /** Spread on the View around the card's title, which speaks for the card on iOS. */
    summary: Record<string, unknown>;
}

/**
 * Accessibility props for a tappable card that has buttons of its own inside it.
 *
 * On iOS an accessible view hides everything within it, so a card that is itself a button leaves
 * VoiceOver no way to reach the "Check in" inside. There the card steps aside and its title
 * becomes the button that opens it. Android reads nested buttons one by one, so the card keeps
 * its own label there.
 */
export const getCardAccessibility = (accessibilityLabel: string, onPress?: () => void): ICardAccessibility => {
    if (Platform.OS !== 'ios') {
        return { card: { accessibilityRole: 'button', accessibilityLabel }, summary: {} };
    }

    return {
        card: { accessible: false },
        summary: {
            accessible: true,
            accessibilityRole: 'button',
            accessibilityLabel,
            onAccessibilityTap: onPress,
        },
    };
};
