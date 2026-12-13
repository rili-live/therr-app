import React from 'react';
import {
    View, Text, Pressable, ActivityIndicator,
} from 'react-native';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import {
    IHabitGoal, IHabitCheckin, IStreak,
} from 'therr-react/types';
import { ITherrThemeColors } from '../../styles/themes';
import { CadenceKind, fromGoal, IWeekProgress } from '../../routes/Pacts/cadenceOptions';
import { getHabitRiskTone, HabitRisk } from '../../routes/Habits/habitRisk';
import CheckinButton from './CheckinButton';
import StreakWidget, { isCheckinStreakUnit } from './StreakWidget';
import { soloGraceCountdownKey } from '../../utilities/soloGrace';

interface IHabitCardProps {
    habitGoal: IHabitGoal;
    todayCheckin?: IHabitCheckin;
    streak?: IStreak;
    /**
     * Where the user stands in this habit's week, as the server computed it.
     *
     * A separate prop rather than a field on `habitGoal` because it is per-*user*, not per-goal
     * — a template shared by two people has one cadence and two different weeks. Absent means
     * unknown: the chip is hidden, never shown as zero.
     */
    weekProgress?: IWeekProgress;
    /**
     * How much attention this habit needs today — see `routes/Habits/habitRisk.ts`. Drives the
     * amber/red outline and the line that says why. Absent renders as before.
     */
    risk?: HabitRisk;
    /**
     * Set while the habit is paused: the streak the pause is holding (0 for none). The card then
     * says it is paused in place of a risk line, and checking in still works — it resumes the habit.
     */
    pausedStreakCount?: number;
    /**
     * Days left on the first-habit solo grace, when this is the grace habit and the countdown is
     * due (`getSoloGraceCountdownDays`, #3267). Absent or null renders nothing.
     */
    soloGraceDaysLeft?: number | null;
    onPress?: () => void;
    onCheckin?: () => void;
    /**
     * "Add a note or photo" for a check-in already logged today. Surfaced by
     * CheckinButton only once the habit is completed, so a missed or dismissed
     * proof sheet is still reachable.
     */
    onAddCheckinDetail?: () => void;
    isCheckinLoading?: boolean;
    showStreak?: boolean;
    /**
     * Set when the habit's only pacts are still awaiting an invitee's
     * acceptance. The card then explains who it is waiting on instead of
     * offering a check-in for a pact that has not started.
     */
    isAwaitingPartner?: boolean;
    /** Invitees yet to accept. May be empty when their names are unknown. */
    awaitingPartnerNames?: string[];
    /** Partners already checked into this habit's active pact. */
    partnerNames?: string[];
    /**
     * "Keep this habit alone." Present only on an awaiting-partner card whose
     * tracking row is known. When set, the card offers the solo/archive choice
     * that ends the annoying reminders for a habit nobody has joined.
     */
    onContinueSolo?: () => void;
    /** "Stop the reminders until a partner joins." Pairs with `onContinueSolo`. */
    onArchive?: () => void;
    /** Disables both decision buttons and shows a spinner while a request runs. */
    isAwaitingActionLoading?: boolean;
    themeHabits: {
        colors: ITherrThemeColors;
        styles: any;
    };
    translate: (key: string, params?: any) => string;
}

const DAY_SHORT_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Up to two names, then "+N" for the rest, so a big pact never wraps the subtitle (#3462). */
export const formatSubtitleNames = (names: string[]): string => {
    const shown = names.slice(0, 2).join(', ');
    const rest = names.length - 2;

    return rest > 0 ? `${shown} +${rest}` : shown;
};

/**
 * The card's subtitle: the cadence, then who the habit is shared with (#3462) — "Daily · with Sam"
 * for a live pact, "Daily · Chris invited" while an invite is out. The social state reads at a
 * glance in the list instead of costing a line under each card.
 */
export const getSubtitleText = (
    cadence: string,
    translate: (key: string, params?: any) => string,
    isAwaitingPartner: boolean,
    awaitingPartnerNames?: string[],
    partnerNames?: string[],
): string => {
    if (isAwaitingPartner) {
        return awaitingPartnerNames?.length
            ? translate('pages.habits.cardSubtitle.invited', { cadence, names: formatSubtitleNames(awaitingPartnerNames) })
            : translate('pages.habits.cardSubtitle.invitePending', { cadence });
    }
    if (partnerNames?.length) {
        return translate('pages.habits.cardSubtitle.withPartners', { cadence, names: formatSubtitleNames(partnerNames) });
    }

    return cadence;
};

/**
 * The cadence in words.
 *
 * Precedence comes from `cadenceOptions.fromGoal`, which mirrors the server's `getCadence`.
 * This used to decide it inline, and got it wrong in exactly the way the old backend did: it
 * required `frequencyType === 'weekly'` before honouring a weekday schedule, so a `custom` goal
 * with fixed days rendered "3x per custom" and a `daily` goal with fixed days rendered "Every
 * day" — while the server scheduled, reminded and scored it on those weekdays. The label and
 * the rules now agree by construction.
 *
 * `monthly` has no backend support (`getCadence` reads it as a weekly count), but the copy
 * exists in all three locales and a goal could carry it, so it keeps its branch rather than
 * silently rendering as weekly.
 */
const getFrequencyText = (
    habitGoal: IHabitGoal,
    translate: (key: string, params?: any) => string,
): string => {
    const cadence = fromGoal(habitGoal);

    if (cadence.kind === 'weekdays') {
        return cadence.days
            .map((d) => translate(`pages.habits.daysOfWeekShort.${DAY_SHORT_KEYS[d]}`))
            .join(', ');
    }

    if (cadence.kind === 'daily') {
        return translate('pages.habits.frequency.daily');
    }

    if (habitGoal.frequencyType === 'monthly') {
        return translate('pages.habits.frequency.monthly', { count: habitGoal.frequencyCount });
    }

    return translate('pages.habits.frequency.weekly', { count: cadence.count });
};

/**
 * The week as the user sees it: the server's tally plus today, once today is checked in.
 *
 * The server's `done` excludes today on purpose — `isRequiredOn` needs it that way, and it stays
 * the one definition of the week. Folding today in here is what makes the chip read "Week
 * complete" the moment an optimistic check-in lands, rather than one check-in behind until the
 * next `/user-habits` refetch (#2961). Undoing today's check-in drops it back by one.
 */
export const getDisplayedWeekProgress = (
    weekProgress: IWeekProgress | undefined,
    isCompletedToday: boolean,
): IWeekProgress | undefined => {
    if (!weekProgress || !isCompletedToday) {
        return weekProgress;
    }

    const done = weekProgress.done + 1;
    return {
        ...weekProgress,
        done,
        isMet: weekProgress.isMet || done >= weekProgress.target,
    };
};

/**
 * "2 of 4 this week", when there is a week to report on.
 *
 * Returns null for a daily habit — its progress is the streak, and a chip saying "3 of 7" beside
 * a 3-day streak is noise — and for an absent `weekProgress`, which means *unknown* rather than
 * zero. The server omits the field when it could not resolve the user's week, and a server that
 * predates it omits it too; rendering "0 of 4" for someone who trained four times is worse than
 * rendering nothing.
 */
const getWeekProgressText = (
    weekProgress: IWeekProgress | undefined,
    translate: (key: string, params?: any) => string,
    isWeekAtRisk = false,
): string | null => {
    if (!weekProgress || weekProgress.target >= 7 || weekProgress.target < 1) {
        return null;
    }

    // "1 of 3 · 2 days left this week" (#3446): the days left are what make the week urgent, so
    // they join the tally only while it is. Otherwise "1 of 3 with 6 days left" would read as
    // loudly as "1 of 3 with 2".
    if (isWeekAtRisk && !weekProgress.isMet) {
        const params = { done: weekProgress.done, target: weekProgress.target, count: weekProgress.daysLeft };
        return weekProgress.daysLeft > 1
            ? translate('pages.habits.cadence.weekProgressDaysLeft', params)
            : translate('pages.habits.cadence.weekProgressLastDay', params);
    }

    const key = weekProgress.isMet
        ? 'pages.habits.cadence.weekProgressMet'
        : 'pages.habits.cadence.weekProgress';

    return translate(key, { done: weekProgress.done, target: weekProgress.target });
};


/**
 * The at-risk line's copy key. A streak on a weekly or fixed-weekday habit counts check-ins, not
 * days, so its line says so — by the same cadence rule as the streak badge (#3172).
 */
export const getRiskKey = (risk: HabitRisk, currentStreak: number, cadenceKind?: CadenceKind): string => {
    if (risk === 'streakAtRisk' && isCheckinStreakUnit(cadenceKind)) {
        return currentStreak === 1 ? 'pages.habits.risk.streakAtRiskCheckin' : 'pages.habits.risk.streakAtRiskCheckins';
    }
    return `pages.habits.risk.${risk}`;
};
/**
 * Which outline the card wears. Only the two risks that ask for a check-in *today* — a streak
 * that ends tonight, a week that needs today — earn one (#3446). "Running out of days" gets no
 * outline, and on a card with week segments no risk line either: the segments already show how
 * much is left, and an outline on every card with a quota to meet stops meaning anything.
 */
export const getOutlineTone = (
    risk: HabitRisk | undefined,
    riskTone: 'danger' | 'warning' | null,
): 'danger' | 'warning' | null => (risk === 'dueSoon' ? null : riskTone);

/**
 * The week as segments, one per check-in the cadence asks for, with the tally beside them so the
 * state is never carried by fill alone (WCAG 1.4.1). Only for a target under seven: a daily
 * habit's progress is its streak. Check-ins past the target fill every segment, no more.
 */
const renderWeekSegments = (
    weekProgress: IWeekProgress,
    text: string,
    isAtRisk: boolean,
    themeHabits: IHabitCardProps['themeHabits'],
) => {
    const { styles } = themeHabits;
    const filled = Math.min(weekProgress.done, weekProgress.target);

    return (
        <View
            style={styles.habitCardWeekRow}
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={text}
            accessibilityValue={{ min: 0, max: weekProgress.target, now: filled }}
            testID="habit-card-week-segments"
        >
            <View style={styles.habitCardWeekSegments}>
                {Array.from({ length: weekProgress.target }, (_, index) => (
                    <View
                        key={index}
                        testID={index < filled ? 'habit-card-week-segment-filled' : 'habit-card-week-segment'}
                        style={[
                            styles.habitCardWeekSegment,
                            index < filled && (weekProgress.isMet
                                ? styles.habitCardWeekSegmentMet
                                : styles.habitCardWeekSegmentFilled),
                        ]}
                    />
                ))}
            </View>
            <Text style={[styles.habitCardWeekText, isAtRisk && styles.habitCardWeekTextAtRisk]}>
                {text}
            </Text>
        </View>
    );
};

const HabitCard: React.FC<IHabitCardProps> = ({
    habitGoal,
    todayCheckin,
    streak,
    weekProgress,
    risk,
    pausedStreakCount,
    soloGraceDaysLeft,
    onPress,
    onCheckin,
    onAddCheckinDetail,
    isCheckinLoading = false,
    showStreak = true,
    isAwaitingPartner = false,
    awaitingPartnerNames,
    partnerNames,
    onContinueSolo,
    onArchive,
    isAwaitingActionLoading = false,
    themeHabits,
    translate,
}) => {
    const isCompleted = todayCheckin?.status === 'completed';
    const isPaused = pausedStreakCount !== undefined && pausedStreakCount !== null && !isCompleted;
    const showSoloOrArchive = isAwaitingPartner && !!onContinueSolo && !!onArchive;
    const displayedWeekProgress = getDisplayedWeekProgress(weekProgress, isCompleted);
    // Done wins: an optimistic check-in lands before the list re-sorts, and the card must stop
    // warning the moment it does.
    // A streak the freezes can no longer save is gone, not "at risk" (#3285). The server already
    // reads it as 0; `isBroken` covers a cached row from before that, and an older server.
    const isStreakBroken = !!(streak as (IStreak & { isBroken?: boolean }) | undefined)?.isBroken;
    const riskTone = !isCompleted && risk && !isStreakBroken ? getHabitRiskTone(risk, new Date().getHours()) : null;
    const riskText = riskTone && risk
        ? translate(getRiskKey(risk, streak?.currentStreak ?? 0, fromGoal(habitGoal).kind), { count: streak?.currentStreak ?? 0 })
        : null;
    const outlineTone = getOutlineTone(risk, riskTone);
    const isWeekAtRisk = risk === 'dueToday' && !!riskTone;
    const weekProgressText = getWeekProgressText(displayedWeekProgress, translate, isWeekAtRisk);
    // A week to report on means segments, and the segments stand in for the streak (#3446).
    const hasWeekSegments = !!weekProgressText && !!displayedWeekProgress;
    // The week's own risks are said by the segment row, in amber while today is needed; a
    // separate line would say it twice. A streak at risk keeps its line: that is about the streak.
    const isRiskInWeekRow = hasWeekSegments && (risk === 'dueToday' || risk === 'dueSoon');

    return (
        <Pressable
            style={[
                themeHabits.styles.habitCardContainer,
                isCompleted && themeHabits.styles.habitCardContainerDone,
                outlineTone === 'warning' && themeHabits.styles.habitCardContainerWarning,
                outlineTone === 'danger' && themeHabits.styles.habitCardContainerDanger,
                isPaused && themeHabits.styles.habitCardContainerPaused,
            ]}
            onPress={onPress}
        >
            <View style={themeHabits.styles.habitCardHeader}>
                {/*
                  * The badge marks a habit done today where the eye lands first when scanning
                  * the list \u2014 the emoji \u2014 rather than only in the check-in pill.
                  */}
                <View style={[themeHabits.styles.habitCardEmojiWrap, themeHabits.styles.habitCardIconTile]}>
                    <Text style={themeHabits.styles.habitCardIconTileEmoji}>
                        {habitGoal.emoji || '\uD83C\uDFAF'}
                    </Text>
                    {isCompleted && (
                        <View
                            style={themeHabits.styles.habitCardDoneBadge}
                            accessible
                            accessibilityLabel={translate('pages.habits.checkedInToday')}
                        >
                            <MaterialIcon
                                name="check"
                                size={12}
                                style={themeHabits.styles.habitCardDoneBadgeIcon}
                            />
                        </View>
                    )}
                </View>
                <View style={themeHabits.styles.habitCardTitleContainer}>
                    <Text style={themeHabits.styles.habitCardTitle}>
                        {habitGoal.name}
                    </Text>
                    <Text style={themeHabits.styles.habitCardSubtitle} testID="habit-card-subtitle">
                        {getSubtitleText(getFrequencyText(habitGoal, translate), translate, isAwaitingPartner, awaitingPartnerNames, partnerNames)}
                    </Text>
                </View>
                {/*
                  * Check in at the right of the first row (#3446): the card's one action, where
                  * the thumb meets it without a second row. Offered while a partner has yet to
                  * accept, too. The server always took that check-in and HabitDetail always
                  * offered it; hiding it here left a creator unsure whether day 1 counted (#3010).
                  * It does count: the habit is tracked, and the streak is shared once they join.
                  */}
                {onCheckin && (
                    <CheckinButton
                        compact
                        isCompleted={isCompleted}
                        isLoading={isCheckinLoading}
                        onPress={onCheckin}
                        title={translate('pages.habits.checkin')}
                        completedTitle={translate('pages.habits.checkinDoneShort')}
                        completedAccessibilityLabel={translate('pages.habits.checkedInToday')}
                        themeHabits={themeHabits}
                    />
                )}
            </View>
            {hasWeekSegments && renderWeekSegments(displayedWeekProgress!, weekProgressText!, isWeekAtRisk, themeHabits)}
            {isPaused && (
                <View style={themeHabits.styles.habitCardPausedRow}>
                    <MaterialIcon
                        name="pause-circle-outline"
                        size={16}
                        style={themeHabits.styles.habitCardPausedIcon}
                    />
                    <Text style={themeHabits.styles.habitCardPausedText}>
                        {(pausedStreakCount || 0) > 0
                            ? translate('pages.habits.pause.cardStreakSaved', { count: pausedStreakCount })
                            : translate('pages.habits.pause.cardNoStreak')}
                    </Text>
                </View>
            )}

            {!!riskText && !isRiskInWeekRow && (
                <View style={themeHabits.styles.habitCardRiskRow}>
                    <MaterialIcon
                        name={riskTone === 'danger' ? 'local-fire-department' : 'schedule'}
                        size={16}
                        style={riskTone === 'danger'
                            ? themeHabits.styles.habitCardRiskIconDanger
                            : themeHabits.styles.habitCardRiskIconWarning}
                    />
                    <Text style={themeHabits.styles.habitCardRiskText}>
                        {riskText}
                    </Text>
                </View>
            )}

            {typeof soloGraceDaysLeft === 'number' && (
                <View style={themeHabits.styles.habitCardRiskRow}>
                    <MaterialIcon
                        name="hourglass-bottom"
                        size={16}
                        style={themeHabits.styles.habitCardRiskIconWarning}
                    />
                    <Text style={themeHabits.styles.habitCardRiskText} testID="habit-card-solo-grace-countdown">
                        {translate(`pages.habits.soloGraceCountdown.${soloGraceCountdownKey('card', soloGraceDaysLeft)}`, {
                            count: soloGraceDaysLeft,
                        })}
                    </Text>
                </View>
            )}

            {habitGoal.description && (
                <View style={themeHabits.styles.habitCardBody}>
                    <Text style={themeHabits.styles.habitCardSubtitle}>
                        {habitGoal.description}
                    </Text>
                </View>
            )}

            {showStreak && !hasWeekSegments && streak && streak.currentStreak > 0 && !isStreakBroken && (
                /*
                 * Compact and embedded, always. This card is a list row: the full widget stacks
                 * four rows and draws its own surface, shadow and 16dp side margins *inside* a
                 * card that already has all three, so a habit list was a column of cards within
                 * cards and only two or three rows ever fit on screen. The compact layout
                 * carries the same numbers in two rows, and `embedded` strips the duplicate
                 * chrome. The full widget stays where it has the room — the habit detail screen.
                 */
                <StreakWidget
                    streak={streak}
                    compact
                    embedded
                    cadenceKind={fromGoal(habitGoal).kind}
                    themeHabits={themeHabits}
                    translate={translate}
                />
            )}

            {/*
              * Who it is waiting on is in the subtitle now (#3462). What stays is the reassurance
              * #3010 added, until today's check-in makes it moot: day 1 counts without them.
              */}
            {isAwaitingPartner && !isCompleted && (
                <Text style={themeHabits.styles.habitCardPartnerText}>
                    {translate('pages.habits.awaitingAnyPartnerAcceptance')}
                </Text>
            )}

            {showSoloOrArchive && (
                <View style={themeHabits.styles.habitCardSoloPrompt}>
                    <Text style={themeHabits.styles.habitCardSoloPromptText}>
                        {translate('pages.habits.soloOrArchivePrompt')}
                    </Text>
                    {isAwaitingActionLoading ? (
                        <ActivityIndicator
                            color={themeHabits.colors.primary3}
                            style={themeHabits.styles.habitCardSoloSpinner}
                        />
                    ) : (
                        <View style={themeHabits.styles.habitCardSoloActions}>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={translate('pages.habits.continueSolo')}
                                style={({ pressed }) => [
                                    themeHabits.styles.habitCardSoloButton,
                                    pressed && themeHabits.styles.pressedOpacity,
                                ]}
                                onPress={onContinueSolo}
                            >
                                <Text style={themeHabits.styles.habitCardSoloButtonText}>
                                    {translate('pages.habits.continueSolo')}
                                </Text>
                            </Pressable>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={translate('pages.habits.archiveHabit')}
                                style={({ pressed }) => [
                                    themeHabits.styles.habitCardArchiveButton,
                                    pressed && themeHabits.styles.pressedOpacity,
                                ]}
                                onPress={onArchive}
                            >
                                <Text style={themeHabits.styles.habitCardArchiveButtonText}>
                                    {translate('pages.habits.archiveHabit')}
                                </Text>
                            </Pressable>
                        </View>
                    )}
                </View>
            )}

            {/*
              * A standing way back into the note/photo sheet once the day is done, since the
              * success toast that offers it is transient. Its own row, under the pill, so the
              * first row stays one line. The dashboard withholds it until the check-in has
              * settled, so the card does not grow under the finger.
              */}
            {isCompleted && !!onAddCheckinDetail && (
                <Pressable
                    style={({ pressed }) => [
                        themeHabits.styles.checkinAddDetailButton,
                        themeHabits.styles.habitCardAddDetail,
                        pressed && themeHabits.styles.pressedOpacity,
                    ]}
                    onPress={onAddCheckinDetail}
                    disabled={isCheckinLoading}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={translate('pages.habits.checkinProof.addDetailButton')}
                >
                    <MaterialIcon
                        name="add-a-photo"
                        size={16}
                        style={themeHabits.styles.checkinAddDetailIcon}
                    />
                    <Text style={themeHabits.styles.checkinAddDetailText}>
                        {translate('pages.habits.checkinProof.addDetailButton')}
                    </Text>
                </Pressable>
            )}
        </Pressable>
    );
};

export default HabitCard;
