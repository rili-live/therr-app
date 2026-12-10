import 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

import {
    it, describe, expect, jest, beforeEach, afterEach,
} from '@jest/globals';

import CheckinButton from '../../main/components/Habits/CheckinButton';
import { buildStyles as buildHabitStyles } from '../../main/styles/habits';
import { triggerClaimPressFeedback, triggerClaimSuccessFeedback } from '../../main/utilities/rewardFeedback';

/**
 * The check-in's completion (#3421): the button fills, the tick draws in, and a success haptic
 * plus coin tick land on the frame the tick starts. The animation itself is native and collapsed
 * by the Reanimated mock; what is asserted here is *when* it is allowed to play.
 *
 * `isCompleted` turns true for reasons other than a tap — today's check-ins loading after the
 * screen opens, an offline check-in syncing, another device — and none of those may replay a
 * celebration or buzz the phone. Only a change that follows a press of this button is celebrated.
 */

// Hoisted above the imports by babel-jest.
jest.mock('../../main/utilities/rewardFeedback', () => ({
    triggerClaimPressFeedback: jest.fn(),
    triggerClaimSuccessFeedback: jest.fn(),
}));

const themeHabits = buildHabitStyles('light');

const baseProps = {
    title: 'Check In',
    completedTitle: 'Completed!',
    themeHabits: themeHabits as any,
};

const renderButton = (props: any) => {
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(<CheckinButton {...baseProps} {...props} />);
    });
    return component!;
};

const update = (component: renderer.ReactTestRenderer, props: any) => {
    act(() => {
        component.update(<CheckinButton {...baseProps} {...props} />);
    });
};

const pressCheckin = (component: renderer.ReactTestRenderer) => {
    const node = component.root.findAll((n) => n.props.accessibilityLabel === 'Check In'
        && typeof n.props.onPress === 'function')[0];
    if (!node) {
        throw new Error('No pressable Check In button');
    }
    act(() => {
        node.props.onPress();
    });
};

const flushCues = () => {
    act(() => {
        jest.runAllTimers();
    });
};

describe('CheckinButton — completion feedback', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        (triggerClaimPressFeedback as any).mockClear();
        (triggerClaimSuccessFeedback as any).mockClear();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('acknowledges the press, then celebrates the completion it caused', () => {
        const onPress = jest.fn();
        const component = renderButton({ isCompleted: false, onPress });

        pressCheckin(component);
        expect(onPress).toHaveBeenCalledTimes(1);
        expect(triggerClaimPressFeedback).toHaveBeenCalledTimes(1);

        update(component, { isCompleted: true, onPress });
        // The success cue waits for the tick to start drawing, not the press.
        expect(triggerClaimSuccessFeedback).not.toHaveBeenCalled();
        flushCues();
        expect(triggerClaimSuccessFeedback).toHaveBeenCalledTimes(1);
    });

    it('still celebrates when completing also reveals the add-detail action', () => {
        // The dashboard always wires `onAddDetail`. If turning done changed the component's root,
        // the button would remount at that moment and the completion would never play.
        const onPress = jest.fn();
        const component = renderButton({ isCompleted: false, onPress, onAddDetail: jest.fn() });

        pressCheckin(component);
        update(component, { isCompleted: true, onPress, onAddDetail: jest.fn() });
        flushCues();

        expect(triggerClaimSuccessFeedback).toHaveBeenCalledTimes(1);
    });

    it('does not celebrate a habit that loads as already done', () => {
        renderButton({ isCompleted: true, onPress: jest.fn() });
        flushCues();

        expect(triggerClaimSuccessFeedback).not.toHaveBeenCalled();
    });

    it('does not celebrate a completion nobody pressed for (a load or a sync)', () => {
        const component = renderButton({ isCompleted: false, onPress: jest.fn() });

        update(component, { isCompleted: true, onPress: jest.fn() });
        flushCues();

        expect(triggerClaimSuccessFeedback).not.toHaveBeenCalled();
    });

    it('spends the press on a rolled-back check-in, so a later reload is not celebrated for it', () => {
        const onPress = jest.fn();
        const component = renderButton({ isCompleted: false, onPress });

        pressCheckin(component);
        update(component, { isCompleted: true, onPress });
        // Refused before the cue: the button rolls back to the action it still is.
        update(component, { isCompleted: false, onPress });
        flushCues();
        expect(triggerClaimSuccessFeedback).not.toHaveBeenCalled();

        // The check-in then arrives some other way (a sync), with no new press.
        update(component, { isCompleted: true, onPress });
        flushCues();
        expect(triggerClaimSuccessFeedback).not.toHaveBeenCalled();
    });

    it('cancels a pending cue when the screen goes away', () => {
        const onPress = jest.fn();
        const component = renderButton({ isCompleted: false, onPress });

        pressCheckin(component);
        update(component, { isCompleted: true, onPress });
        act(() => {
            component.unmount();
        });
        flushCues();

        expect(triggerClaimSuccessFeedback).not.toHaveBeenCalled();
    });
});
