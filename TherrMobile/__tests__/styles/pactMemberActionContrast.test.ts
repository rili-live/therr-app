import { it, describe, expect } from '@jest/globals';
import Color from 'color';
import { StyleSheet } from 'react-native';
import { buildStyles } from '../../main/styles/habits';

/**
 * The round buttons and the check-in badge on a pact's partner rows. All of them once shared one
 * purple disc, which left the chat, remove and check icons between 1.3:1 and 1.7:1 on a light card.
 */
const THEME_NAMES = ['light', 'dark', 'retro'] as const;
// WCAG 1.4.11 asks 3:1 of an icon. These are small and thin-lined, so they are held to the text level.
const MINIMUM = 4.5;

const flat = (style: any): any => StyleSheet.flatten(style);

/** The colour a translucent fill shows on the card behind it. */
const composite = (fill: string, card: string) => {
    const color = new Color(fill);
    return new Color(card).mix(color.alpha(1), color.alpha());
};

const PAIRS: [string, string, string][] = [
    ['message and cheer', 'pactMemberAction', 'pactMemberActionIcon'],
    ['cheered', 'pactMemberActionDone', 'pactMemberActionIconDone'],
    ['remove', 'pactMemberActionDanger', 'pactMemberActionIconDanger'],
    ['checked in today', 'pactMemberTodayBadgeDone', 'pactMemberTodayIconDone'],
];

describe('pact partner row icon contrast', () => {
    describe.each(THEME_NAMES)('%s theme', (themeName) => {
        const styles: any = buildStyles(themeName).styles;
        const card = flat(styles.streakWidgetContainer).backgroundColor;

        it.each(PAIRS)('%s', (_name, fillKey, iconKey) => {
            const fill = composite(flat(styles[fillKey]).backgroundColor, card);
            expect(fill.contrast(new Color(flat(styles[iconKey]).color))).toBeGreaterThanOrEqual(MINIMUM);
        });

        it('keeps remove and done apart from the everyday action by colour', () => {
            const inks = ['pactMemberActionIcon', 'pactMemberActionIconDone', 'pactMemberActionIconDanger']
                .map((key) => flat(styles[key]).color);
            expect(new Set(inks).size).toBe(3);
        });
    });
});
