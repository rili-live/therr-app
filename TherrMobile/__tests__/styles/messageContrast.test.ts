import { it, describe, expect, afterEach } from '@jest/globals';
import Color from 'color';
import { StyleSheet } from 'react-native';
import { buildStyles } from '../../main/styles/user-content/messages';
import * as themes from '../../main/styles/themes';

/**
 * Message bubbles have to be readable in every theme, in both brands (#3786).
 *
 * `general` and niche/HABITS-general hold different theme colors, so the Friends with Habits ones are
 * copied here. Without them this branch could pass while the other app's own messages go faint again.
 */
const HABITS_COLORS = {
    light: {
        accent2: '#241832', backgroundGray: '#f3f4f6', textWhite: '#363636', textBlack: '#fcfeff', brandingWhite: '#fcfeff', brandingBlack: '#1A0E26',
    },
    dark: {
        accent2: '#6B4F8A', backgroundGray: '#2A2A2A', textWhite: '#F5F5F5', textBlack: '#E0E0E0', brandingWhite: '#fcfeff', brandingBlack: '#1A0E26',
    },
    retro: {
        accent2: '#E8DEF2', backgroundGray: '#271C36', textWhite: '#fcfeff', textBlack: '#D4C7E0', brandingWhite: '#fcfeff', brandingBlack: '#1A0E26',
    },
};
const THEME_NAMES = ['light', 'dark', 'retro'] as const;
const MINIMUM = 4.5;

const flat = (style: any): any => StyleSheet.flatten(style);
const contrast = (text: any, bubble: any) => new Color(flat(text).color).contrast(new Color(flat(bubble).backgroundColor));

const expectReadable = (styles: any) => {
    expect(contrast(styles.messageTextRight, styles.messageContainerRight)).toBeGreaterThanOrEqual(MINIMUM);
    expect(contrast(styles.messageDateRight, styles.messageContainerRight)).toBeGreaterThanOrEqual(MINIMUM);
    expect(contrast(styles.messageTextLeft, styles.messageContainerLeft)).toBeGreaterThanOrEqual(MINIMUM);
    expect(contrast(styles.messageDateLeft, styles.messageContainerLeft)).toBeGreaterThanOrEqual(MINIMUM);
    // Tags and links are drawn in the message's own color, so they are as readable as the text around them.
    expect(flat(styles.messageLink).color).toBeUndefined();
};

describe('message bubble contrast (#3786)', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    it.each(THEME_NAMES)('is readable in this branch\'s %s theme', (themeName) => {
        expectReadable(buildStyles(themeName).styles);
    });

    it.each(THEME_NAMES)('is readable in the Friends with Habits %s theme', (themeName) => {
        const realTheme = themes.getTheme(themeName);
        jest.spyOn(themes, 'getTheme').mockReturnValue({
            ...realTheme,
            colors: { ...realTheme.colors, ...HABITS_COLORS[themeName] },
        });

        const { styles } = buildStyles(themeName);
        // Proves the copied colors are the ones under test.
        expect(flat(styles.messageContainerRight).backgroundColor).toBe(HABITS_COLORS[themeName].accent2);
        expectReadable(styles);
    });
});
