import { StyleSheet } from 'react-native';
import Color from 'color';
import { IMobileThemeName } from 'therr-react/types';
import { therrFontFamily } from '../../font';
import { space } from '../../layouts/spacing';
import { radius } from '../../radii';
import { bottomSafeAreaInset } from '../../navigation/buttonMenu';
import { getTheme, ITherrTheme } from '../../themes';

const tint = (color: string, alpha: number) => new Color(color).alpha(alpha).string();

/**
 * The brand's black or white, whichever is easier to read on `background`. Picked by contrast, not by theme name,
 * because each brand sets its own bubble color: dark `accent2` is a light teal in Therr and a deep plum in Friends with Habits.
 */
const getReadableTextColor = (background: string, theme: ITherrTheme) => {
    const { brandingBlack, brandingWhite } = theme.colors;
    const bubble = new Color(background);

    return bubble.contrast(new Color(brandingBlack)) >= bubble.contrast(new Color(brandingWhite)) ? brandingBlack : brandingWhite;
};

const containerStyles: any = {
    display: 'flex',
    padding: 5,
    paddingHorizontal: 12,
    borderRadius: 14,
    marginBottom: 7,
    marginLeft: '2%',
    marginRight: '2%',
};

const getMessageStyles = (theme: ITherrTheme, themeName?: IMobileThemeName) => ({
    color: themeName === 'light' ? theme.colors.accentTextBlack : theme.colors.textWhite,
    fontSize: 16,
});

const getMessageDateStyles = (theme: ITherrTheme, themeName?: IMobileThemeName) => ({
    ...getMessageStyles(theme, themeName),
    fontSize: 11,
    color: theme.colors.textBlack,
});

const buildStyles = (themeName?: IMobileThemeName) => {
    const therrTheme = getTheme(themeName);
    const ownMessageTextColor = getReadableTextColor(therrTheme.colors.accent2, therrTheme);
    const styles = StyleSheet.create({
        container: {
            display: 'flex',
            flexDirection: 'column',
            margin: 10,
            marginBottom: 0,
            flex: 1,
        },
        messageContainerLeft: {
            ...containerStyles,
            marginRight: '10%',
            backgroundColor: therrTheme.colors.backgroundGray,
            alignSelf: 'flex-start',
        },
        messageContainerRight: {
            ...containerStyles,
            marginLeft: '10%',
            backgroundColor: therrTheme.colors.accent2,
            alignSelf: 'flex-end',
        },
        messageTextLeft: {
            ...getMessageStyles(therrTheme, themeName),
            color: themeName === 'light' ? therrTheme.colors.textWhite : therrTheme.colors.textWhite,
        },
        messageTextRight: {
            ...getMessageStyles(therrTheme, themeName),
            color: ownMessageTextColor,
        },
        // No color of its own: a tag or link takes the bubble's text color, which is readable on both bubbles in every theme.
        // Same look as Friends with Habits' pact chat (`textLink` in styles/habits/pactChat on niche/HABITS-general).
        messageLink: {
            fontWeight: '600',
            textDecorationLine: 'underline',
        },
        messageDateLeft: {
            ...getMessageDateStyles(therrTheme, themeName),
            color: themeName === 'light' ? therrTheme.colors.textWhite : therrTheme.colors.textBlack,
        },
        messageDateRight: {
            ...getMessageDateStyles(therrTheme, themeName),
            color: ownMessageTextColor,
        },
        sectionContainer: {
            display: 'flex',
            flexDirection: 'row',
            marginTop: 16,
            marginBottom: 16,
            paddingHorizontal: 12,
        },
        sendInputsContainer: {
            display: 'flex',
            flexDirection: 'row',
            width: '100%',
            alignItems: 'center',
            justifyContent: 'center',
            paddingTop: 12,
            paddingBottom: 12 + bottomSafeAreaInset,
            height: 80 + bottomSafeAreaInset,
        },
        userImage: {
            // color: therrTheme.colors.primary3,
            marginRight: 10,
            height: 50,
            width: 50,
            borderRadius: 25,
        },
        icon: {
            color: therrTheme.colors.brandingWhite,
            padding: 0,
            margin: 0,
        },
        inputContainer: {
            display: 'flex',
            flex: 1,
        },
        sendBtn: {
            borderRadius: 22,
            backgroundColor: therrTheme.colors.primary3,
            width: 44,
            height: 44,
        },
        sendBtnContainer: {
            margin: 0,
            marginLeft: 8,
            borderRadius: 22,
        },
        // Long-press reactions. Same look as Friends with Habits' pact chat
        // (styles/habits/pactChat on niche/HABITS-general), so the two threads read as one app.
        reactionRow: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            marginTop: -4,
            marginBottom: space.sm,
        },
        reactionRowLeft: {
            alignSelf: 'flex-start',
            marginLeft: '3%',
        },
        reactionRowRight: {
            alignSelf: 'flex-end',
            marginRight: '3%',
        },
        reactionChip: {
            flexDirection: 'row',
            alignItems: 'center',
            paddingVertical: 2,
            paddingHorizontal: space.sm,
            borderRadius: radius.pill,
            borderWidth: 1,
            borderColor: therrTheme.colors.accentDivider,
            backgroundColor: therrTheme.colors.surface,
            marginRight: space.xs,
            marginTop: space.xs,
        },
        reactionChipMine: {
            borderColor: therrTheme.colors.brand,
            backgroundColor: tint(therrTheme.colors.brand, 0.12),
        },
        reactionChipText: {
            fontFamily: therrFontFamily,
            fontSize: 13,
            color: therrTheme.colors.onSurface,
        },
        pickerRow: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            paddingVertical: space.xs,
            paddingHorizontal: space.sm,
            marginBottom: space.sm,
            borderRadius: radius.pill,
            backgroundColor: therrTheme.colors.surface,
            borderWidth: 1,
            borderColor: therrTheme.colors.accentDivider,
        },
        pickerRowLeft: {
            alignSelf: 'flex-start',
            marginLeft: '2%',
        },
        pickerRowRight: {
            alignSelf: 'flex-end',
            marginRight: '2%',
        },
        pickerEmoji: {
            fontSize: 24,
            paddingHorizontal: space.xs,
        },
        pickerReport: {
            paddingHorizontal: space.sm,
        },
        pickerEmojiSelected: {
            backgroundColor: tint(therrTheme.colors.brand, 0.16),
            borderRadius: radius.pill,
        },
        reactHint: {
            fontFamily: therrFontFamily,
            fontSize: 12,
            color: therrTheme.colors.onSurface,
            opacity: 0.7,
            textAlign: 'center',
            paddingVertical: space.xs,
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
