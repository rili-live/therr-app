import { StyleSheet } from 'react-native';
import Color from 'color';
import { IMobileThemeName } from 'therr-react/types';
import { getTheme } from '../themes';
import { therrFontFamily } from '../font';
import { fontSizes, fontWeights, lineHeights } from '../text';
import { space } from '../layouts/spacing';
import { radius } from '../radii';
import { shadowSm } from '../elevation';
import { buttonMenuHeight } from '../navigation/buttonMenu';

const tint = (color: string, alpha: number) => new Color(color).alpha(alpha).string();

/** Styles for the Habit Buddy screen (routes/HabitBuddy). */
const buildStyles = (themeName?: IMobileThemeName) => {
    const therrTheme = getTheme(themeName);
    const { colors } = therrTheme;

    const card = {
        marginHorizontal: space.lg,
        marginTop: space.lg,
        padding: space.lg,
        borderRadius: radius.xl,
        backgroundColor: colors.surface,
        ...shadowSm,
    };

    const styles = StyleSheet.create({
        scrollContent: {
            paddingBottom: buttonMenuHeight + space.xl,
        },

        // Hero — the buddy itself, big, with room above it for the speech bubble and the
        // hearts and notes that float up out of it.
        heroCard: {
            ...card,
            alignItems: 'center',
            paddingTop: space.xl,
        },
        heroOverline: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.xs,
            fontWeight: fontWeights.bold,
            letterSpacing: 0.6,
            textTransform: 'uppercase',
            color: colors.brand,
            marginTop: space.md,
        },
        heroStageName: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.xxl,
            fontWeight: fontWeights.bold,
            color: colors.onSurface,
            marginTop: space.xs,
            textAlign: 'center',
        },
        heroStageOf: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.sm,
            color: colors.onSurfaceMuted,
            marginTop: 2,
        },
        heroCaption: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.sm,
            lineHeight: fontSizes.sm * lineHeights.normal,
            color: colors.onSurfaceMuted,
            marginTop: space.sm,
            textAlign: 'center',
        },
        speechBubbleSlot: {
            // Reserves the bubble's height so the sprite does not jump when it appears.
            minHeight: 44,
            justifyContent: 'flex-end',
            alignItems: 'center',
            marginBottom: space.sm,
        },
        speechBubble: {
            paddingVertical: space.sm,
            paddingHorizontal: space.md,
            borderRadius: radius.lg,
            backgroundColor: tint(colors.brand, 0.12),
            maxWidth: 260,
        },
        speechBubbleText: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.sm,
            fontWeight: fontWeights.semibold,
            color: colors.onSurface,
            textAlign: 'center',
        },
        spriteStage: {
            alignItems: 'center',
            justifyContent: 'center',
            padding: space.md,
            borderRadius: radius.xl,
            backgroundColor: tint(colors.brand, 0.10),
        },
        particleLayer: {
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            alignItems: 'center',
            justifyContent: 'center',
        },
        tapHint: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.xs,
            color: colors.onSurfaceMuted,
            marginTop: space.sm,
        },

        // The Buddy Quest high score, under the button that starts the game.
        questRecord: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.sm,
            color: colors.onSurfaceMuted,
            textAlign: 'center',
            marginHorizontal: space.lg,
            marginTop: space.sm,
        },

        // The toy buttons.
        actionsRow: {
            flexDirection: 'row',
            marginHorizontal: space.lg,
            marginTop: space.lg,
            gap: space.md,
        },
        actionButton: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 48,
            paddingVertical: space.md,
            paddingHorizontal: space.md,
            borderRadius: radius.pill,
            backgroundColor: colors.brand,
            ...shadowSm,
        },
        actionButtonSecondary: {
            backgroundColor: colors.accent,
        },
        actionButtonOutlined: {
            backgroundColor: colors.surface,
            borderWidth: 2,
            borderColor: colors.brand,
        },
        actionButtonPressed: {
            opacity: 0.85,
            transform: [{ scale: 0.97 }],
        },
        actionButtonText: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.md,
            fontWeight: fontWeights.semibold,
            color: colors.onBrand,
            marginLeft: space.sm,
            flexShrink: 1,
        },
        actionButtonTextSecondary: {
            color: colors.onAccent,
        },
        actionButtonTextOutlined: {
            color: colors.brand,
        },

        // Stats.
        statsRow: {
            ...card,
            flexDirection: 'row',
            paddingVertical: space.md,
        },
        stat: {
            flex: 1,
            alignItems: 'center',
        },
        statDivider: {
            width: StyleSheet.hairlineWidth,
            backgroundColor: colors.border,
            marginVertical: space.xs,
        },
        statValue: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.xl,
            fontWeight: fontWeights.bold,
            color: colors.onSurface,
        },
        statLabel: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.xs,
            color: colors.onSurfaceMuted,
            marginTop: 2,
            textAlign: 'center',
        },

        // Next stage.
        card,
        cardTitle: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.sm,
            fontWeight: fontWeights.bold,
            letterSpacing: 0.8,
            textTransform: 'uppercase',
            color: colors.onSurfaceMuted,
            marginBottom: space.sm,
        },
        nextStageName: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.lg,
            fontWeight: fontWeights.semibold,
            color: colors.onSurface,
        },
        progressTrack: {
            height: 8,
            borderRadius: radius.pill,
            backgroundColor: colors.backgroundNeutral,
            overflow: 'hidden',
            marginTop: space.md,
            marginBottom: space.sm,
        },
        progressFill: {
            height: '100%',
            borderRadius: radius.pill,
            backgroundColor: colors.brand,
        },
        requirement: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.sm,
            color: colors.onSurfaceMuted,
            marginTop: 2,
        },
        requirementMet: {
            color: colors.alertSuccess,
            fontWeight: fontWeights.semibold,
        },
        fullyGrownText: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.sm,
            lineHeight: fontSizes.sm * lineHeights.normal,
            color: colors.onSurfaceMuted,
        },

        // Growth path.
        pathRow: {
            flexDirection: 'row',
            alignItems: 'center',
            paddingVertical: space.sm,
        },
        pathRowDivider: {
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.border,
        },
        pathSpriteWell: {
            borderRadius: radius.md,
            padding: 2,
            marginRight: space.md,
        },
        pathSpriteWellCurrent: {
            backgroundColor: tint(colors.brand, 0.14),
        },
        pathText: {
            flex: 1,
        },
        pathName: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.md,
            fontWeight: fontWeights.semibold,
            color: colors.onSurface,
        },
        pathNameLocked: {
            color: colors.onSurfaceMuted,
        },
        pathDetail: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.xs,
            color: colors.onSurfaceMuted,
            marginTop: 2,
        },
        pathBadge: {
            paddingVertical: 2,
            paddingHorizontal: space.sm,
            borderRadius: radius.pill,
            backgroundColor: colors.brand,
            marginLeft: space.sm,
        },
        pathBadgeText: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.xs,
            fontWeight: fontWeights.bold,
            color: colors.onBrand,
        },

        achievementsLink: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            marginHorizontal: space.lg,
            marginTop: space.lg,
            paddingVertical: space.md,
        },
        achievementsLinkText: {
            fontFamily: therrFontFamily,
            fontSize: fontSizes.md,
            fontWeight: fontWeights.semibold,
            color: colors.brand,
            marginRight: space.sm,
        },
    });

    return ({
        ...therrTheme,
        styles,
    });
};

export {
    buildStyles,
};
