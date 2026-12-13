import { StyleSheet } from 'react-native';
import Color from 'color';
import { IMobileThemeName } from 'therr-react/types';
import { getTheme } from '../themes';
import { therrFontFamily } from '../font';
import { fontSizes, fontWeights } from '../text';
import { space } from '../layouts/spacing';
import { radius } from '../radii';
import { shadowSm } from '../elevation';

const tint = (color: string, alpha: number) => new Color(color).alpha(alpha).string();

export const DPAD_SIZE = 148;
export const ACTION_BUTTON_SIZE = 72;

/** Styles for Buddy Quest, the habit buddy's mini game (routes/BuddyQuest). */
const buildStyles = (themeName?: IMobileThemeName) => {
    const therrTheme = getTheme(themeName);
    const { colors } = therrTheme;

    const text = {
        fontFamily: therrFontFamily,
        color: colors.onSurface,
    };

    const button = {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
        minHeight: 48,
        paddingVertical: space.md,
        paddingHorizontal: space.lg,
        borderRadius: radius.pill,
    };

    const styles = StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: colors.backgroundGray,
        },

        // HUD: hearts, relics, clock, pause.
        hud: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: space.lg,
            paddingTop: space.sm,
            minHeight: 44,
        },
        hudGroup: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.xs,
        },
        relicSlot: {
            width: 28,
            height: 28,
            borderRadius: radius.md,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: tint(colors.onSurface, 0.06),
        },
        relicSlotMissing: {
            opacity: 0.3,
        },
        clock: {
            ...text,
            fontSize: fontSizes.md,
            fontWeight: fontWeights.semibold,
            fontVariant: ['tabular-nums'],
            minWidth: 48,
            textAlign: 'right',
        },
        iconButton: {
            width: 40,
            height: 40,
            borderRadius: radius.circle,
            alignItems: 'center',
            justifyContent: 'center',
            marginLeft: space.sm,
            backgroundColor: colors.surface,
            ...shadowSm,
        },

        // One line of news under the HUD ("Found the Calm Shell! (2/3)").
        messageSlot: {
            height: 28,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: space.lg,
        },
        messageText: {
            ...text,
            fontSize: fontSizes.sm,
            fontWeight: fontWeights.semibold,
            textAlign: 'center',
        },

        // The board fills whatever height is left between the HUD and the controls.
        boardArea: {
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: space.sm,
        },
        board: {
            overflow: 'hidden',
            borderRadius: radius.md,
            borderWidth: 3,
        },
        layer: {
            position: 'absolute',
            top: 0,
            left: 0,
        },
        fireball: {
            position: 'absolute',
            alignItems: 'center',
            justifyContent: 'center',
        },

        // Overlays: ready, paused, won, lost.
        overlay: {
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            alignItems: 'center',
            justifyContent: 'center',
            padding: space.lg,
            backgroundColor: tint(colors.brandingBlack, 0.45),
        },
        card: {
            width: '100%',
            maxWidth: 360,
            padding: space.xl,
            borderRadius: radius.xl,
            backgroundColor: colors.surface,
            alignItems: 'center',
            ...shadowSm,
        },
        cardTitle: {
            ...text,
            fontSize: fontSizes.xxl,
            fontWeight: fontWeights.bold,
            textAlign: 'center',
            marginTop: space.sm,
        },
        cardBody: {
            ...text,
            fontSize: fontSizes.md,
            textAlign: 'center',
            marginTop: space.sm,
            lineHeight: fontSizes.md * 1.4,
        },
        cardHint: {
            ...text,
            fontSize: fontSizes.sm,
            color: colors.onSurfaceMuted,
            textAlign: 'center',
            marginTop: space.md,
            lineHeight: fontSizes.sm * 1.4,
        },
        cardHighlight: {
            ...text,
            fontSize: fontSizes.sm,
            fontWeight: fontWeights.semibold,
            color: colors.brand,
            textAlign: 'center',
            marginTop: space.md,
        },
        scoreRow: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignSelf: 'stretch',
            marginTop: space.sm,
        },
        scoreLabel: {
            ...text,
            fontSize: fontSizes.sm,
            color: colors.onSurfaceMuted,
            flexShrink: 1,
            marginRight: space.md,
        },
        scoreValue: {
            ...text,
            fontSize: fontSizes.sm,
            fontWeight: fontWeights.semibold,
            fontVariant: ['tabular-nums'],
        },
        scoreTotalRow: {
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.border,
            paddingTop: space.sm,
        },
        scoreTotal: {
            ...text,
            fontSize: fontSizes.xl,
            fontWeight: fontWeights.bold,
            fontVariant: ['tabular-nums'],
        },
        newBest: {
            ...text,
            fontSize: fontSizes.sm,
            fontWeight: fontWeights.bold,
            color: colors.onAccent,
            backgroundColor: colors.accent,
            borderRadius: radius.pill,
            overflow: 'hidden',
            paddingHorizontal: space.md,
            paddingVertical: space.xs,
            marginTop: space.md,
        },
        bonusText: {
            ...text,
            fontSize: fontSizes.sm,
            textAlign: 'center',
            marginTop: space.md,
            color: colors.onSurfaceMuted,
        },
        bonusTextAwarded: {
            color: colors.brand,
            fontWeight: fontWeights.semibold,
        },
        cardButtons: {
            alignSelf: 'stretch',
            marginTop: space.lg,
            gap: space.sm,
        },
        primaryButton: {
            ...button,
            backgroundColor: colors.brand,
        },
        primaryButtonText: {
            ...text,
            fontSize: fontSizes.md,
            fontWeight: fontWeights.semibold,
            color: colors.onBrand,
        },
        secondaryButton: {
            ...button,
            backgroundColor: tint(colors.brand, 0.1),
        },
        secondaryButtonText: {
            ...text,
            fontSize: fontSizes.md,
            fontWeight: fontWeights.semibold,
            color: colors.brand,
        },
        buttonPressed: {
            opacity: 0.85,
            transform: [{ scale: 0.97 }],
        },

        // Controls: the D-pad on the left, fire and jump on the right.
        controls: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: space.xl,
            paddingTop: space.md,
            paddingBottom: space.lg,
        },
        dpad: {
            width: DPAD_SIZE,
            height: DPAD_SIZE,
        },
        dpadArm: {
            position: 'absolute',
            width: DPAD_SIZE / 3,
            height: DPAD_SIZE / 3,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.surface,
            borderColor: colors.border,
            borderWidth: StyleSheet.hairlineWidth,
            ...shadowSm,
        },
        dpadArmActive: {
            backgroundColor: tint(colors.brand, 0.18),
        },
        dpadCenter: {
            position: 'absolute',
            left: DPAD_SIZE / 3,
            top: DPAD_SIZE / 3,
            width: DPAD_SIZE / 3,
            height: DPAD_SIZE / 3,
            backgroundColor: colors.surface,
        },
        actionButtons: {
            flexDirection: 'row',
            alignItems: 'flex-end',
            gap: space.lg,
        },
        actionColumn: {
            alignItems: 'center',
        },
        actionButton: {
            width: ACTION_BUTTON_SIZE,
            height: ACTION_BUTTON_SIZE,
            borderRadius: ACTION_BUTTON_SIZE / 2,
            alignItems: 'center',
            justifyContent: 'center',
            ...shadowSm,
        },
        actionButtonFire: {
            backgroundColor: colors.accentRed,
        },
        actionButtonJump: {
            backgroundColor: colors.brand,
        },
        // The jump button sits a little higher, like the second button on a handheld.
        actionColumnRaised: {
            marginBottom: space.xl,
        },
        actionLabel: {
            ...text,
            fontSize: fontSizes.xs,
            fontWeight: fontWeights.semibold,
            color: colors.onSurfaceMuted,
            marginTop: space.xs,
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
