import { StyleSheet } from 'react-native';
import { IMobileThemeName } from 'therr-react/types';
import { getTheme } from '../themes';
import { buttonMenuHeight } from '../navigation/buttonMenu';

/** The "Blocked People" list, from the semantic theme aliases so every theme and brand applies. */
const buildStyles = (themeName?: IMobileThemeName) => {
    const { colors } = getTheme(themeName);

    const styles = StyleSheet.create({
        body: {
            flex: 1,
            backgroundColor: colors.surfaceAlt,
        },
        listContent: {
            paddingHorizontal: 16,
            paddingTop: 12,
            paddingBottom: buttonMenuHeight + 32,
        },
        description: {
            fontSize: 14,
            lineHeight: 20,
            color: colors.onSurfaceMuted,
            marginBottom: 12,
        },
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.surface,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: colors.border,
            padding: 12,
            marginBottom: 10,
        },
        names: {
            flex: 1,
            marginHorizontal: 12,
        },
        userName: {
            fontSize: 15,
            fontWeight: '600',
            color: colors.onSurface,
        },
        fullName: {
            fontSize: 13,
            color: colors.onSurfaceMuted,
            marginTop: 2,
        },
        // The shared outline button is brand-coloured, which can't be read on this row in dark and retro.
        unblockButton: {
            borderColor: colors.onSurface,
        },
        unblockButtonTitle: {
            color: colors.onSurface,
        },
        messageContainer: {
            alignItems: 'center',
            paddingHorizontal: 32,
            paddingTop: 48,
        },
        messageTitle: {
            fontSize: 17,
            fontWeight: '600',
            color: colors.onSurface,
            textAlign: 'center',
        },
        messageText: {
            fontSize: 14,
            lineHeight: 20,
            color: colors.onSurfaceMuted,
            textAlign: 'center',
            marginTop: 6,
            marginBottom: 16,
        },
    });

    return { ...getTheme(themeName), styles };
};

export { buildStyles };
