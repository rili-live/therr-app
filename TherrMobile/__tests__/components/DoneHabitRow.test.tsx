import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import {
    it, describe, expect, jest, afterEach,
} from '@jest/globals';

import DoneHabitRow, { CHECKIN_UNDO_WINDOW_MS, getUndoTimeLeftMs } from '../../main/components/Habits/DoneHabitRow';
import { buildStyles as buildHabitsStyles } from '../../main/styles/habits';

const themeHabits = buildHabitsStyles('light') as any;
const translate = (key: string, params?: any) => (params ? `${key}(${Object.values(params).join(',')})` : key);

const UNDO_LABEL = 'pages.habits.doneRow.undoA11y(Read 10 pages)';
const habitGoal: any = { id: 'goal-1', name: 'Read 10 pages' };

const buildCheckin = (agoMs: number, id = 'checkin-1'): any => ({
    id,
    habitGoalId: 'goal-1',
    status: 'completed',
    completedAt: new Date(Date.now() - agoMs).toISOString(),
});

const undoButtons = (component: renderer.ReactTestRenderer) => component.root
    .findAll((node: any) => node.props?.accessibilityLabel === UNDO_LABEL && typeof node.props?.onPress === 'function');

const texts = (component: renderer.ReactTestRenderer) => component.root
    .findAll((node: any) => typeof node.props?.children === 'string')
    .map((node: any) => node.props.children);

// Each row schedules a real undo-window timer of up to ~5 minutes. Unmount every row after its
// test so that timer is cleared, rather than firing after this suite's environment is torn down.
const mounted: renderer.ReactTestRenderer[] = [];

const render = (props: Partial<React.ComponentProps<typeof DoneHabitRow>> = {}) => {
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(
            <DoneHabitRow
                habitGoal={habitGoal}
                checkin={buildCheckin(60 * 1000)}
                streakCount={4}
                locale="en-us"
                isConnected
                isUndoing={false}
                onPress={() => undefined}
                onUndo={() => undefined}
                themeHabits={themeHabits}
                translate={translate}
                {...props}
            />,
        );
    });
    mounted.push(component!);
    return component!;
};

/**
 * Done is a review list (#3458): a compact row with the check-in time, and Undo only while the
 * server would still accept it — never a fake undo offline.
 */
describe('DoneHabitRow', () => {
    afterEach(() => {
        act(() => { mounted.forEach((component) => component.unmount()); });
        mounted.length = 0;
        jest.useRealTimers();
    });

    it('shows the habit, the check-in time and the streak, with an Undo that fires once per tap', () => {
        const onUndo = jest.fn();
        const component = render({ onUndo });

        expect(texts(component)).toContain('Read 10 pages');
        expect(texts(component).some((text: string) => text.includes('pages.habits.doneRow.checkedInAt'))).toBe(true);
        expect(texts(component).some((text: string) => text.includes('pages.habits.doneRow.streak(4)'))).toBe(true);

        const [undo] = undoButtons(component);
        act(() => { undo.props.onPress(); });
        expect(onUndo).toHaveBeenCalledTimes(1);
    });

    it('offers no Undo once the window has closed', () => {
        const component = render({ checkin: buildCheckin(CHECKIN_UNDO_WINDOW_MS + 1000) });

        expect(undoButtons(component)).toHaveLength(0);
    });

    it('hides Undo by itself when the window closes while the row is on screen', () => {
        jest.useFakeTimers();
        const component = render({ checkin: buildCheckin(CHECKIN_UNDO_WINDOW_MS - 2000) });
        expect(undoButtons(component)).toHaveLength(1);

        act(() => { jest.advanceTimersByTime(2500); });

        expect(undoButtons(component)).toHaveLength(0);
    });

    it('disables Undo offline and says why', () => {
        const onUndo = jest.fn();
        const component = render({ isConnected: false, onUndo });

        const [undo] = undoButtons(component);
        expect(undo.props.disabled).toBe(true);
        expect(texts(component)).toContain('pages.habits.doneRow.undoNeedsConnection');
    });

    it('disables Undo on a check-in still saved only on this phone', () => {
        const component = render({ checkin: buildCheckin(1000, 'pending:goal-1:2026-12-13') });

        const [undo] = undoButtons(component);
        expect(undo.props.disabled).toBe(true);
    });

    it('does not show a one-day streak', () => {
        const component = render({ streakCount: 1 });

        expect(texts(component).some((text: string) => text.includes('pages.habits.doneRow.streak'))).toBe(false);
    });

    describe('getUndoTimeLeftMs', () => {
        it('is zero for a check-in that is not completed', () => {
            expect(getUndoTimeLeftMs({ ...buildCheckin(0), status: 'skipped' })).toBe(0);
        });

        it('is zero without a usable timestamp', () => {
            expect(getUndoTimeLeftMs({ id: 'c', status: 'completed' } as any)).toBe(0);
        });

        it('counts down from the completion time', () => {
            const now = Date.parse('2026-12-13T12:00:00Z');
            const checkin: any = { id: 'c', status: 'completed', completedAt: '2026-12-13T11:58:00Z' };
            expect(getUndoTimeLeftMs(checkin, now)).toBe(CHECKIN_UNDO_WINDOW_MS - 2 * 60 * 1000);
        });
    });
});
