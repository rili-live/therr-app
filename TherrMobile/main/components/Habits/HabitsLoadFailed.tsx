import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ITherrThemeColors } from '../../styles/themes';
import { therrFontFamily } from '../../styles/font';
import { fontSizes, fontWeights } from '../../styles/text';
import { radius } from '../../styles/radii';
import { space } from '../../styles/layouts/spacing';

interface IHabitsLoadFailedProps {
    message: string;
    onRetry: () => void;
    retryLabel: string;
    /** Any of the habits theme objects, as in `HabitsListLoader`: only `colors` is read. */
    theme: {
        colors: ITherrThemeColors;
    };
}

/**
 * Stands in for a screen's content when its first load failed. "Nothing here" and "not found" are
 * claims about the user's data, and a request that got no answer cannot make either.
 */
const HabitsLoadFailed = ({
    message,
    onRetry,
    retryLabel,
    theme,
}: IHabitsLoadFailedProps) => (
    <View style={localStyles.container} testID="habits-load-failed">
        <Text style={[localStyles.message, { color: theme.colors.onSurface }]}>
            {message}
        </Text>
        <Pressable
            accessibilityRole="button"
            onPress={onRetry}
            style={({ pressed }) => [
                localStyles.button,
                { backgroundColor: theme.colors.brand },
                pressed && localStyles.buttonPressed,
            ]}
        >
            <Text style={[localStyles.buttonLabel, { color: theme.colors.onBrand }]}>
                {retryLabel}
            </Text>
        </Pressable>
    </View>
);

const localStyles = StyleSheet.create({
    container: {
        alignItems: 'center',
        paddingHorizontal: space.xl,
        paddingVertical: space.xxxl,
    },
    message: {
        fontFamily: therrFontFamily,
        fontSize: fontSizes.md,
        textAlign: 'center',
    },
    button: {
        alignItems: 'center',
        borderRadius: radius.md,
        justifyContent: 'center',
        marginTop: space.lg,
        minHeight: 44,
        paddingHorizontal: space.xl,
    },
    buttonPressed: {
        opacity: 0.7,
    },
    buttonLabel: {
        fontFamily: therrFontFamily,
        fontSize: fontSizes.sm,
        fontWeight: fontWeights.semibold,
    },
});

export default HabitsLoadFailed;
