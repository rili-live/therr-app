import React from 'react';
import { StyleProp, TextStyle } from 'react-native';
import FontAwesome5Icon from 'react-native-vector-icons/FontAwesome5';

/**
 * Interface glyphs for the Habits screens (#3449).
 *
 * The rule — which emoji stay and which become icons:
 *
 *  - **Content stays emoji.** A habit's or pact's own emoji (`habitGoalEmoji`, and the
 *    fallback that fills that same slot), pact-chat reactions, and the celebration
 *    animations (first check-in flame, "both done today", the daily-streak reveal) are things
 *    the user chose or a moment being celebrated. They stay emoji.
 *  - **Interface becomes an icon.** A glyph that labels a number, a state or an empty list —
 *    the streak badge and its ladder, freeze pips, the unread-messages badge, the pact streak,
 *    empty states, lock and pending markers — renders through `HabitGlyph`, a FontAwesome 5
 *    solid icon in a theme colour. Emoji render differently on every OEM, can't be tinted
 *    for dark or retro, and are read out by their Unicode name.
 *  - **Icons beside text are hidden from screen readers.** Every glyph here sits next to
 *    text that already says what it means, so `HabitGlyph` is never focusable or announced.
 *    A glyph that would be the only label needs its own `accessibilityLabel` on the parent.
 *
 * FontAwesome 5 rather than TherrIcon: it is already bundled and already draws the Habits
 * achievement badges, and it has every glyph the streak ladder needs, so the ladder needed no
 * new glyphs in the shared icon font (which would have to land on `general`).
 */

export type HabitGlyphName =
    | 'seedling'
    | 'rocket'
    | 'bolt'
    | 'medal'
    | 'fist-raised'
    | 'fire'
    | 'star'
    | 'gem'
    | 'trophy'
    | 'snowflake'
    | 'comment'
    | 'handshake'
    | 'bullseye'
    | 'lock'
    | 'hourglass-half'
    | 'user';

/**
 * The streak badge's ladder, highest rung first. It changes at the same milestones the
 * progress bar counts toward, so each milestone reached is a new glyph.
 *
 * The server still sends an `emoji` on each streak, for released apps. This ladder is drawn
 * from `currentStreak` instead, so the badge can't show an emoji the theme can't tint.
 */
export const STREAK_GLYPH_LADDER: ReadonlyArray<{ minStreak: number; name: HabitGlyphName }> = [
    { minStreak: 365, name: 'trophy' },
    { minStreak: 180, name: 'gem' },
    { minStreak: 90, name: 'star' },
    { minStreak: 60, name: 'fire' },
    { minStreak: 30, name: 'fist-raised' },
    { minStreak: 14, name: 'medal' },
    { minStreak: 7, name: 'bolt' },
    { minStreak: 3, name: 'rocket' },
    { minStreak: 0, name: 'seedling' },
];

export const getStreakGlyph = (currentStreak: number): HabitGlyphName => {
    const rung = STREAK_GLYPH_LADDER.find((step) => currentStreak >= step.minStreak);
    return rung ? rung.name : 'seedling';
};

interface IHabitGlyphProps {
    name: HabitGlyphName;
    size: number;
    color: string;
    style?: StyleProp<TextStyle>;
    /** Defaults to `habit-glyph-<name>`, which is what tests look the glyph up by. */
    testID?: string;
}

const HabitGlyph = ({
    name, size, color, style, testID,
}: IHabitGlyphProps) => (
    <FontAwesome5Icon
        name={name}
        solid
        size={size}
        color={color}
        style={style}
        testID={testID || `habit-glyph-${name}`}
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
    />
);

export default HabitGlyph;
