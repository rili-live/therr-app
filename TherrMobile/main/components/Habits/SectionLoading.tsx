import React from 'react';
import {
    ActivityIndicator, StyleProp, StyleSheet, View, ViewStyle,
} from 'react-native';
import { ITherrThemeColors } from '../../styles/themes';
import { space } from '../../styles/layouts/spacing';

interface ISectionLoadingProps {
    children: React.ReactNode;
    isLoading: boolean;
    /** What a screen reader says while the section loads. */
    label: string;
    /** `end` for a section taller than the screen whose buttons sit below it. */
    spinnerPosition?: 'center' | 'end';
    style?: StyleProp<ViewStyle>;
    theme: {
        colors: ITherrThemeColors;
    };
}

/**
 * Wraps a part of a screen that reloads on its own: a calendar when the month changes, a recap when
 * the week does (#3947). While it loads, what is there is dimmed under a small spinner and takes no
 * taps, so the old or empty content is not read as the answer. The content keeps its place, so the
 * page doesn't jump.
 */
const SectionLoading = ({
    children, isLoading, label, spinnerPosition = 'center', style, theme,
}: ISectionLoadingProps) => (
    <View style={style}>
        <View
            style={isLoading ? localStyles.dimmed : undefined}
            pointerEvents={isLoading ? 'none' : 'auto'}
            accessibilityElementsHidden={isLoading}
            importantForAccessibility={isLoading ? 'no-hide-descendants' : 'auto'}
        >
            {children}
        </View>
        {isLoading && (
            <View style={[localStyles.overlay, spinnerPosition === 'end' && localStyles.overlayEnd]} pointerEvents="none">
                <ActivityIndicator
                    accessibilityLabel={label}
                    color={theme.colors.primary3}
                    testID="section-loading"
                />
            </View>
        )}
    </View>
);

const localStyles = StyleSheet.create({
    dimmed: {
        opacity: 0.35,
    },
    overlay: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        alignItems: 'center',
        justifyContent: 'center',
    },
    overlayEnd: {
        justifyContent: 'flex-end',
        paddingBottom: space.xl,
    },
});

export default SectionLoading;
