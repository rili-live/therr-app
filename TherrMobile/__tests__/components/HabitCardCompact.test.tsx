import 'react-native';
import React from 'react';
import { StyleSheet } from 'react-native';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import {
    it, describe, expect, jest,
} from '@jest/globals';

import HabitCard, { getOutlineTone } from '../../main/components/Habits/HabitCard';
import CheckinButton from '../../main/components/Habits/CheckinButton';
import StreakWidget from '../../main/components/Habits/StreakWidget';
import { buildStyles as buildHabitsStyles } from '../../main/styles/habits';

/**
 * The compact habit card (#3446): check in at the right of the first row, the week as segments
 * for a habit with a weekly quota (the streak for a daily one), and an outline only for the risks
 * that need a check-in today.
 */

const themeHabits = buildHabitsStyles('light') as any;

const translate = (key: string, params?: any) => (
    params ? `${key}(${Object.values(params).join(',')})` : key
);

const buildGoal = (overrides: any = {}) => ({
    id: 'goal-1',
    name: 'Workout',
    frequencyType: 'daily',
    frequencyCount: 1,
    ...overrides,
}) as any;

const weeklyGoal = buildGoal({ frequencyType: 'weekly', frequencyCount: 3 });
const oneOfThree = {
    done: 1, target: 3, daysLeft: 2, isRequiredToday: false, isMet: false,
};
const streak = {
    id: 's-1', userId: 'u', habitGoalId: 'goal-1', currentStreak: 5, longestStreak: 5,
    gracePeriodDays: 1, graceDaysUsed: 0, isActive: true, createdAt: '', updatedAt: '',
};

const renderCard = (props: any = {}) => {
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(
            <HabitCard
                habitGoal={buildGoal()}
                themeHabits={themeHabits}
                translate={translate}
                {...props}
            />,
        );
    });

    // @ts-ignore - assigned synchronously inside act
    return component as renderer.ReactTestRenderer;
};

const byTestID = (component: renderer.ReactTestRenderer, testID: string) => component.root
    .findAll((node: any) => node.props.testID === testID && typeof node.type === 'string');

const cardBorderColor = (component: renderer.ReactTestRenderer) => {
    const json = component.toJSON() as any;
    return StyleSheet.flatten(json.props.style).borderColor;
};

describe('HabitCard — week segments (#3446)', () => {
    it('draws one segment per check-in the week asks for, filled up to the tally, with the tally in words', () => {
        const component = renderCard({ habitGoal: weeklyGoal, weekProgress: oneOfThree });

        expect(byTestID(component, 'habit-card-week-segment-filled')).toHaveLength(1);
        expect(byTestID(component, 'habit-card-week-segment')).toHaveLength(2);
        const row = byTestID(component, 'habit-card-week-segments')[0];
        expect(row.props.accessibilityLabel).toBe('pages.habits.cadence.weekProgress(1,3)');
        expect(row.props.accessibilityValue).toEqual({ min: 0, max: 3, now: 1 });
    });

    it('counts today once it is checked in, and never fills past the target', () => {
        const done = renderCard({
            habitGoal: weeklyGoal,
            weekProgress: { ...oneOfThree, done: 3, isMet: true },
            todayCheckin: { id: 'c1', status: 'completed' },
        });

        expect(byTestID(done, 'habit-card-week-segment-filled')).toHaveLength(3);
        expect(byTestID(done, 'habit-card-week-segment')).toHaveLength(0);
    });

    it('stands in for the streak on a weekly habit', () => {
        const component = renderCard({ habitGoal: weeklyGoal, weekProgress: oneOfThree, streak });

        expect(component.root.findAllByType(StreakWidget)).toHaveLength(0);
    });

    it('shows the streak instead on a daily habit, or where the week is unknown', () => {
        const daily = renderCard({
            streak,
            weekProgress: {
                done: 3, target: 7, daysLeft: 4, isRequiredToday: true, isMet: false,
            },
        });
        expect(byTestID(daily, 'habit-card-week-segments')).toHaveLength(0);
        expect(daily.root.findAllByType(StreakWidget)).toHaveLength(1);

        const unknownWeek = renderCard({ habitGoal: weeklyGoal, streak });
        expect(byTestID(unknownWeek, 'habit-card-week-segments')).toHaveLength(0);
        expect(unknownWeek.root.findAllByType(StreakWidget)).toHaveLength(1);
    });
});

describe('HabitCard — outline only when today matters (#3446)', () => {
    const weekRowText = (component: renderer.ReactTestRenderer) => byTestID(component, 'habit-card-week-segments')[0]
        .props.accessibilityLabel;
    const hasRiskLine = (component: renderer.ReactTestRenderer, key: string) => component.root
        .findAll((node: any) => typeof node.props.children === 'string' && node.props.children.startsWith(key)).length > 0;

    it('outlines a week that needs today, and says how many days are left in the segment row', () => {
        const component = renderCard({ habitGoal: weeklyGoal, weekProgress: oneOfThree, risk: 'dueToday' });

        expect(cardBorderColor(component)).toBe(themeHabits.styles.habitCardContainerWarning.borderColor);
        // "1 of 3 · 2 days left this week", in amber: words beside the colour (WCAG 1.4.1).
        expect(weekRowText(component)).toBe('pages.habits.cadence.weekProgressDaysLeft(1,3,2)');
        const text = component.root.findAll(
            (node: any) => node.props.children === 'pages.habits.cadence.weekProgressDaysLeft(1,3,2)' && Array.isArray(node.props.style),
        )[0];
        expect(text.props.style).toContain(themeHabits.styles.habitCardWeekTextAtRisk);
        // Said once, in the row, not again on a line of its own.
        expect(hasRiskLine(component, 'pages.habits.risk.dueToday')).toBe(false);
    });

    it('says "last day" rather than "1 days left"', () => {
        const component = renderCard({
            habitGoal: weeklyGoal, weekProgress: { ...oneOfThree, done: 2, daysLeft: 1 }, risk: 'dueToday',
        });

        expect(weekRowText(component)).toBe('pages.habits.cadence.weekProgressLastDay(2,3,1)');
    });

    it('keeps "running out of days" as plain segments: no outline, no amber, no extra line', () => {
        const component = renderCard({ habitGoal: weeklyGoal, weekProgress: oneOfThree, risk: 'dueSoon' });

        expect(cardBorderColor(component)).toBe('transparent');
        expect(weekRowText(component)).toBe('pages.habits.cadence.weekProgress(1,3)');
        expect(hasRiskLine(component, 'pages.habits.risk.dueSoon')).toBe(false);
    });

    it('keeps the streak line for a streak at risk, beside the segments', () => {
        const component = renderCard({
            habitGoal: weeklyGoal, weekProgress: oneOfThree, risk: 'streakAtRisk', streak,
        });

        expect(cardBorderColor(component)).not.toBe('transparent');
        expect(hasRiskLine(component, 'pages.habits.risk.streakAtRiskCheckins')).toBe(true);
        expect(weekRowText(component)).toBe('pages.habits.cadence.weekProgress(1,3)');
    });

    it('maps each risk to its outline', () => {
        expect(getOutlineTone('streakAtRisk', 'danger')).toBe('danger');
        expect(getOutlineTone('streakAtRisk', 'warning')).toBe('warning');
        expect(getOutlineTone('dueToday', 'warning')).toBe('warning');
        expect(getOutlineTone('dueSoon', 'warning')).toBeNull();
        expect(getOutlineTone(undefined, null)).toBeNull();
    });
});

describe('HabitCard — check in from the first row (#3446)', () => {
    it('sets the habit\'s icon on a tile, keeping the done badge on its corner', () => {
        const component = renderCard({ habitGoal: buildGoal({ emoji: '💧' }), todayCheckin: { id: 'c1', status: 'completed' } });
        const tile = component.root.findAll((node: any) => Array.isArray(node.props.style)
            && node.props.style.includes(themeHabits.styles.habitCardIconTile))[0];

        expect(tile.findAll((node: any) => node.props.children === '💧').length).toBeGreaterThan(0);
        expect(tile.findAll((node: any) => node.props.style === themeHabits.styles.habitCardDoneBadge).length).toBeGreaterThan(0);
    });

    it.each(['dark', 'retro'])('has every compact card style in the %s theme', (themeName) => {
        const themed = buildHabitsStyles(themeName as any) as any;
        [
            'habitCardIconTile', 'habitCardWeekRow', 'habitCardWeekSegment', 'habitCardWeekSegmentFilled',
            'habitCardWeekSegmentMet', 'habitCardWeekText', 'habitCardWeekTextAtRisk', 'habitCardAddDetail',
            'checkinButtonCompact', 'checkinButtonContainerCompact', 'checkinButtonTextCompact',
        ].forEach((key) => expect(themed.styles[key]).toBeDefined());
    });

    it('puts a compact check-in in the header row, one tap to check in', () => {
        const onCheckin = jest.fn();
        const component = renderCard({ onCheckin });

        const button = component.root.findByType(CheckinButton);
        expect(button.props.compact).toBe(true);
        // Words only, as the mockup draws it: no add-circle glyph on the pill.
        expect(button.findAll((node: any) => node.props.name === 'add-circle')).toHaveLength(0);
        // The pill never gives way; a long name wraps instead (360dp at 200%).
        expect(themeHabits.styles.checkinButtonContainerCompact.flexShrink).toBe(0);
        expect(themeHabits.styles.habitCardTitleContainer.flex).toBe(1);
        const header = component.root.findAll(
            (node: any) => node.props.style === themeHabits.styles.habitCardHeader,
        )[0];
        expect(header.findAllByType(CheckinButton)).toHaveLength(1);

        const pressable = component.root.findAll(
            (node: any) => node.props.accessibilityLabel === 'pages.habits.checkin' && typeof node.props.onPress === 'function',
        )[0];
        act(() => pressable.props.onPress());
        expect(onCheckin).toHaveBeenCalledTimes(1);
    });

    it('reads "Done" on the pill once checked in, and the full words to a screen reader', () => {
        const component = renderCard({ onCheckin: jest.fn(), todayCheckin: { id: 'c1', status: 'completed' } });

        const button = component.root.findByType(CheckinButton);
        expect(button.props.completedTitle).toBe('pages.habits.checkinDoneShort');
        expect(component.root.findAll(
            (node: any) => node.props.accessibilityLabel === 'pages.habits.checkedInToday' && node.props.accessibilityRole === 'button',
        ).length).toBeGreaterThan(0);
    });

    it('offers a note or photo only once done, and only when the dashboard hands it the action', () => {
        const label = 'pages.habits.checkinProof.addDetailButton';
        const findLink = (component: renderer.ReactTestRenderer) => component.root.findAll(
            (node: any) => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function',
        );
        const onAddCheckinDetail = jest.fn();
        const completed = { id: 'c1', status: 'completed' };

        expect(findLink(renderCard({ onCheckin: jest.fn(), onAddCheckinDetail }))).toHaveLength(0);
        // Withheld while the check-in settles, so the card keeps its height under the finger.
        expect(findLink(renderCard({ onCheckin: jest.fn(), todayCheckin: completed }))).toHaveLength(0);

        const link = findLink(renderCard({ onCheckin: jest.fn(), onAddCheckinDetail, todayCheckin: completed }))[0];
        link.props.onPress();
        expect(onAddCheckinDetail).toHaveBeenCalledTimes(1);
    });
});
