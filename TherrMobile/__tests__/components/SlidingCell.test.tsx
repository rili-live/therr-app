import 'react-native';
import React from 'react';
import { Animated, Text, View } from 'react-native';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

import {
    it, describe, expect, jest, beforeEach, afterEach,
} from '@jest/globals';

import SlidingCell, { getRemainingOffset } from '../../main/components/Motion/SlidingCell';
import { ROW_MOVE_MS } from '../../main/components/Motion/motion';

/**
 * The habit list's row slide. Reanimated's LinearTransition could stop partway and leave one card
 * over the next one's check-in button, so what is pinned here is that the offset always ends at 0.
 */

describe('SlidingCell', () => {
    let offsetTop = 0;
    // Unmounted after each test: a renderer left mounted lets React's scheduler render the cell
    // again after Jest has torn the environment down, which fails the whole run with every test
    // passing ("You are trying to `import` a file after the Jest environment has been torn down").
    let mounted: renderer.ReactTestRenderer[] = [];

    beforeEach(() => {
        offsetTop = 0;
        // What a ref to a native view answers under Fabric; Jest's View stand-in has no layout.
        Object.defineProperty((View as any).prototype, 'offsetTop', { configurable: true, get: () => offsetTop });
        // Jest's native driver finishes an animation the moment it starts; hold it at the first frame.
        jest.spyOn(Animated, 'timing').mockReturnValue({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() } as any);
    });

    afterEach(() => {
        act(() => {
            mounted.forEach((component) => component.unmount());
        });
        mounted = [];
        jest.restoreAllMocks();
        delete (View as any).prototype.offsetTop;
    });

    const element = (label: string, onLayout?: any) => (
        <SlidingCell onLayout={onLayout}><Text>{label}</Text></SlidingCell>
    );
    const mount = (onLayout?: any) => {
        let component: renderer.ReactTestRenderer;
        act(() => {
            component = renderer.create(element('a', onLayout));
        });
        mounted.push(component!);
        return component!;
    };
    const getCell = (component: renderer.ReactTestRenderer) => component.root.findByType(Animated.View as any);
    const getTranslateY = (component: renderer.ReactTestRenderer): number => {
        const [{ translateY }] = getCell(component).props.style[1].transform;
        return translateY.__getValue();
    };
    const moveTo = (component: renderer.ReactTestRenderer, y: number, label: string) => {
        offsetTop = y;
        act(() => {
            component.update(element(label));
        });
    };

    it('does not slide when it first appears', () => {
        offsetTop = 300;
        expect(getTranslateY(mount())).toBe(0);
    });

    it('starts a moved row where it was', () => {
        const component = mount();
        moveTo(component, 558, 'b');

        expect(getTranslateY(component)).toBe(-558);
        expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: 0 }));
    });

    it('does not restart when it re-renders in the same place', () => {
        const component = mount();
        moveTo(component, 558, 'b');
        const offset = getCell(component).props.style[1].transform[0].translateY;
        moveTo(component, 558, 'c');

        expect(getCell(component).props.style[1].transform[0].translateY).toBe(offset);
    });

    it('slides from its current place after a neighbour pushed it without rendering it', () => {
        const onLayout = jest.fn();
        const component = mount(onLayout);
        const event = { nativeEvent: { layout: { x: 0, y: 40, width: 1, height: 1 } } };
        act(() => {
            getCell(component).props.onLayout(event);
        });
        moveTo(component, 100, 'b');

        expect(onLayout).toHaveBeenCalledWith(event);
        expect(getTranslateY(component)).toBe(-60);
    });
});

describe('getRemainingOffset', () => {
    it('runs from the full offset to exactly 0, and stays there', () => {
        const slide = { from: -558, startedAt: 1000 };

        expect(getRemainingOffset(slide, 1000)).toBe(-558);
        expect(Math.abs(getRemainingOffset(slide, 1000 + ROW_MOVE_MS / 2))).toBeLessThan(558);
        expect(getRemainingOffset(slide, 1000 + ROW_MOVE_MS)).toBeCloseTo(0);
        expect(getRemainingOffset(slide, 99999)).toBeCloseTo(0);
    });
});
