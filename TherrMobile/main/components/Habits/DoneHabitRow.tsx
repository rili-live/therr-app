import React, { useEffect, useState } from 'react';
import {
    View, Text, Pressable, ActivityIndicator,
} from 'react-native';
import FontAwesome5Icon from 'react-native-vector-icons/FontAwesome5';
import { IHabitCheckin, IHabitGoal } from 'therr-react/types';
import { ITherrThemeColors } from '../../styles/themes';
import { getCardAccessibility } from '../../utilities/cardAccessibility';
import type { PactGroupRowPosition } from './SentInviteCard';

/**
 * How long after a check-in it can still be undone. Mirrors `CHECKIN_UNDO_WINDOW_MS` in
 * users-service `handlers/habitCheckins.ts`, which is what actually enforces it: the XP and
 * points a check-in earned are not taken back on delete, so undo is for a mis-tap only (#3458).
 */
export const CHECKIN_UNDO_WINDOW_MS = 5 * 60 * 1000;

const isOnPhoneOnly = (checkin: IHabitCheckin): boolean => typeof checkin.id === 'string' && checkin.id.startsWith('pending:');

/** Milliseconds of undo left on this check-in, or 0 when it can no longer be undone. */
export const getUndoTimeLeftMs = (checkin: IHabitCheckin | undefined, now: number = Date.now()): number => {
    if (!checkin || checkin.status !== 'completed') {
        return 0;
    }
    const doneAt = new Date((checkin as any).completedAt || (checkin as any).createdAt).getTime();
    if (!Number.isFinite(doneAt)) {
        return 0;
    }
    return Math.max(0, CHECKIN_UNDO_WINDOW_MS - (now - doneAt));
};

export const formatCheckinTime = (checkin: IHabitCheckin, locale: string): string | null => {
    const doneAt = new Date((checkin as any).completedAt || (checkin as any).createdAt);
    if (!Number.isFinite(doneAt.getTime())) {
        return null;
    }
    try {
        return doneAt.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
    } catch {
        return doneAt.toLocaleTimeString();
    }
};

interface IDoneHabitRowProps {
    habitGoal: IHabitGoal;
    checkin: IHabitCheckin;
    streakCount?: number;
    locale: string;
    /** `false` only when the phone is known to be offline; undo is then disabled with the reason. */
    isConnected: boolean;
    isUndoing: boolean;
    groupPosition?: PactGroupRowPosition;
    onPress: () => void;
    onUndo: () => void;
    themeHabits: { colors: ITherrThemeColors; styles: any };
    translate: (key: string, params?: any) => string;
}

const UNDO_HIT_SLOP = { top: 4, bottom: 4, left: 4, right: 4 };

/**
 * A habit on the Done filter, as a compact row (#3458): a check mark, the habit, when it was
 * checked in and its streak. For the first few minutes after the check-in it also carries Undo,
 * for a mis-tap. Rows group into one card like the Pacts view's (#3460).
 */
const DoneHabitRow: React.FC<IDoneHabitRowProps> = ({
    habitGoal,
    checkin,
    streakCount,
    locale,
    isConnected,
    isUndoing,
    groupPosition = 'only',
    onPress,
    onUndo,
    themeHabits,
    translate,
}) => {
    const styles = themeHabits.styles;
    const [undoTimeLeftMs, setUndoTimeLeftMs] = useState(() => getUndoTimeLeftMs(checkin));

    // Undo goes away by itself when the window closes, rather than failing on a late tap.
    useEffect(() => {
        const timeLeft = getUndoTimeLeftMs(checkin);
        setUndoTimeLeftMs(timeLeft);
        if (timeLeft <= 0) {
            return undefined;
        }
        const timer = setTimeout(() => setUndoTimeLeftMs(0), timeLeft);
        return () => clearTimeout(timer);
    }, [checkin]);

    const isFirst = groupPosition === 'first' || groupPosition === 'only';
    const isLast = groupPosition === 'last' || groupPosition === 'only';
    const time = formatCheckinTime(checkin, locale);
    const details = [
        time ? translate('pages.habits.doneRow.checkedInAt', { time }) : null,
        streakCount && streakCount > 1 ? translate('pages.habits.doneRow.streak', { count: streakCount }) : null,
    ].filter(Boolean).join(' · ');

    const canOfferUndo = undoTimeLeftMs > 0 || isUndoing;
    // Offline (or a check-in still saved only on this phone): never fake an undo the server has not done.
    const undoBlockedReason = !isConnected || isOnPhoneOnly(checkin)
        ? translate('pages.habits.doneRow.undoNeedsConnection')
        : null;
    const isUndoDisabled = isUndoing || !!undoBlockedReason;
    const habitName = habitGoal.name;
    const cardAccessibility = getCardAccessibility(details ? `${habitName}, ${details}` : habitName, onPress);

    return (
        <Pressable
            {...cardAccessibility.card}
            style={({ pressed }) => [
                styles.pactGroupRow,
                isFirst ? styles.pactGroupRowFirst : styles.pactGroupRowDivider,
                isLast && styles.pactGroupRowLast,
                pressed && styles.pactGroupRowPressed,
            ]}
            onPress={onPress}
        >
            <View style={styles.pactGroupRowAvatar} importantForAccessibility="no-hide-descendants">
                <FontAwesome5Icon name="check" size={14} color={themeHabits.colors.alertSuccess} />
            </View>
            <View {...cardAccessibility.summary} style={styles.pactGroupRowBody}>
                <Text style={styles.pactGroupRowTitle} numberOfLines={1}>
                    {habitName}
                </Text>
                {!!details && (
                    <Text style={styles.pactGroupRowSubtitle} numberOfLines={1}>
                        {details}
                    </Text>
                )}
                {canOfferUndo && !!undoBlockedReason && (
                    <Text style={styles.pactGroupRowSubtitle} numberOfLines={1}>
                        {undoBlockedReason}
                    </Text>
                )}
            </View>
            {canOfferUndo && (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={translate('pages.habits.doneRow.undoA11y', { habitName })}
                    accessibilityHint={undoBlockedReason || undefined}
                    accessibilityState={{ busy: isUndoing, disabled: isUndoDisabled }}
                    disabled={isUndoDisabled}
                    hitSlop={UNDO_HIT_SLOP}
                    onPress={onUndo}
                    style={({ pressed }) => [
                        styles.doneRowUndoButton,
                        isUndoDisabled && styles.doneRowUndoButtonDisabled,
                        pressed && styles.pactCardInviteButtonPressed,
                    ]}
                >
                    {isUndoing
                        ? <ActivityIndicator color={themeHabits.colors.brand} size="small" />
                        : (
                            <Text style={styles.doneRowUndoText} numberOfLines={1}>
                                {translate('pages.habits.doneRow.undo')}
                            </Text>
                        )}
                </Pressable>
            )}
        </Pressable>
    );
};

export default DoneHabitRow;
