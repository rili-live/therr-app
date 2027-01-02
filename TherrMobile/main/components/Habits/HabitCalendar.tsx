import React, { useMemo } from 'react';
import { View, Text, Pressable } from 'react-native';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import { IHabitCheckin } from 'therr-react/types';
import { ITherrThemeColors } from '../../styles/themes';
import { toLocalDateKey } from '../../utilities/localDateKey';
import HabitsLoadFailed from './HabitsLoadFailed';
import SectionLoading from './SectionLoading';

interface IHabitCalendarProps {
    checkins: IHabitCheckin[];
    /** No month has loaded, so there are no days to show: an empty grid reads as nothing done (#3951). */
    hasFailed?: boolean;
    /** The check-ins of `month` are still on their way, so its days say nothing yet (#3947). */
    isLoading?: boolean;
    month: Date;
    onMonthChange: (date: Date) => void;
    onDayPress?: (date: Date, checkin?: IHabitCheckin) => void;
    onRetry: () => void;
    themeHabits: {
        colors: ITherrThemeColors;
        styles: any;
    };
    translate: (key: string, params?: any) => string;
}

const DAYS_OF_WEEK_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const MONTH_KEYS = [
    'january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december',
];

const formatDateKey = toLocalDateKey;

const HabitCalendar: React.FC<IHabitCalendarProps> = ({
    checkins,
    hasFailed = false,
    isLoading = false,
    month,
    onMonthChange,
    onDayPress,
    onRetry,
    themeHabits,
    translate,
}) => {
    const checkinMap = useMemo(() => {
        const map: Record<string, IHabitCheckin> = {};
        checkins.forEach((checkin) => {
            const key = checkin.scheduledDate.split('T')[0];
            map[key] = checkin;
        });
        return map;
    }, [checkins]);

    const today = new Date();
    const todayKey = formatDateKey(today);

    const year = month.getFullYear();
    const monthIndex = month.getMonth();
    // Built from the locale dictionary, not `toLocaleString`. Two reasons, and the second is
    // the one that bites: `'default'` is the *device's* locale, so a user running the app in
    // Spanish on an English phone read an English month above Spanish weekday headers; and
    // even with the right tag, Hermes on Android is not guaranteed to carry ICU data for every
    // locale this app ships, so `Intl` can silently fall back to English. `formatDayTitle` in
    // routes/Habits/checkinDayDetail.ts resolves month and weekday names the same way.
    const monthName = translate('pages.habits.calendarMonthYear', {
        month: translate(`dateTime.months.${MONTH_KEYS[monthIndex]}`),
        year,
    });

    const firstDayOfMonth = new Date(year, monthIndex, 1);
    const lastDayOfMonth = new Date(year, monthIndex + 1, 0);
    const startDayOfWeek = firstDayOfMonth.getDay();
    const daysInMonth = lastDayOfMonth.getDate();

    const handlePrevMonth = () => {
        onMonthChange(new Date(year, monthIndex - 1, 1));
    };

    const handleNextMonth = () => {
        onMonthChange(new Date(year, monthIndex + 1, 1));
    };

    const getDayStyle = (dateKey: string, checkin?: IHabitCheckin) => {
        const isToday = dateKey === todayKey;
        const baseStyles = [themeHabits.styles.calendarDayCircle];

        if (isToday) {
            baseStyles.push(themeHabits.styles.calendarDayToday);
        }

        if (!checkin) {
            return baseStyles;
        }

        switch (checkin.status) {
            case 'completed':
                baseStyles.push(themeHabits.styles.calendarDayCompleted);
                break;
            case 'partial':
                baseStyles.push(themeHabits.styles.calendarDayPartial);
                break;
            case 'missed':
                baseStyles.push(themeHabits.styles.calendarDayMissed);
                break;
            case 'skipped':
                baseStyles.push(themeHabits.styles.calendarDaySkipped);
                break;
            default:
                break;
        }

        return baseStyles;
    };

    const getDayTextStyle = (checkin?: IHabitCheckin) => {
        const baseStyles = [themeHabits.styles.calendarDayText];

        if (checkin && ['completed', 'missed'].includes(checkin.status)) {
            baseStyles.push(themeHabits.styles.calendarDayTextCompleted);
        }

        return baseStyles;
    };

    const renderDays = () => {
        const days: React.ReactElement[] = [];

        // Empty cells for days before the first of the month
        for (let i = 0; i < startDayOfWeek; i += 1) {
            days.push(<View key={`empty-${i}`} style={themeHabits.styles.calendarDay} />);
        }

        // Days of the month
        for (let day = 1; day <= daysInMonth; day += 1) {
            const date = new Date(year, monthIndex, day);
            const dateKey = formatDateKey(date);
            const checkin = checkinMap[dateKey];

            days.push(
                <Pressable
                    key={dateKey}
                    style={themeHabits.styles.calendarDay}
                    onPress={() => onDayPress?.(date, checkin)}
                    accessibilityRole="button"
                    accessibilityLabel={translate('pages.habits.dayDetail.dayAccessibilityLabel', {
                        day,
                        month: monthName,
                    })}
                >
                    {/* A new circle when the status arrives: on Android, a fill added to one already on screen
                        ignores its borderRadius and draws a square. */}
                    <View key={checkin?.status || 'none'} style={getDayStyle(dateKey, checkin)}>
                        <Text style={getDayTextStyle(checkin)}>{day}</Text>
                    </View>
                    {/*
                      * Marks a day whose check-in carries a photo, so the month
                      * grid advertises that there is something behind the tap.
                      * Driven by `hasProof` on the check-in row the calendar
                      * already has — the proof paths themselves are only
                      * fetched when a day is opened.
                      */}
                    {!!checkin?.hasProof && (
                        <View style={themeHabits.styles.calendarDayProofDot} />
                    )}
                </Pressable>,
            );
        }

        return days;
    };

    return (
        <View style={themeHabits.styles.calendarContainer}>
            <View style={themeHabits.styles.calendarHeader}>
                <Pressable
                    style={themeHabits.styles.calendarNavButton}
                    onPress={handlePrevMonth}
                >
                    <MaterialIcon
                        name="chevron-left"
                        size={24}
                        color={themeHabits.colors.onSurface}
                    />
                </Pressable>
                <Text style={themeHabits.styles.calendarTitle}>{monthName}</Text>
                <Pressable
                    style={themeHabits.styles.calendarNavButton}
                    onPress={handleNextMonth}
                >
                    <MaterialIcon
                        name="chevron-right"
                        size={24}
                        color={themeHabits.colors.onSurface}
                    />
                </Pressable>
            </View>

            {hasFailed ? (
                <HabitsLoadFailed
                    message={translate('pages.habits.loadMonthFailed')}
                    onRetry={onRetry}
                    retryLabel={translate('pages.habits.loadRetry')}
                    theme={themeHabits}
                />
            ) : (
                <SectionLoading isLoading={isLoading} label={translate('pages.habits.loadingMonth')} theme={themeHabits}>
                    <View style={themeHabits.styles.calendarGrid}>
                        {DAYS_OF_WEEK_KEYS.map((dayKey) => (
                            <View key={dayKey} style={themeHabits.styles.calendarDayHeader}>
                                <Text style={themeHabits.styles.calendarDayHeaderText}>
                                    {translate(`pages.habits.daysOfWeekShort.${dayKey}`)}
                                </Text>
                            </View>
                        ))}
                        {renderDays()}
                    </View>
                </SectionLoading>
            )}
        </View>
    );
};

export default HabitCalendar;
