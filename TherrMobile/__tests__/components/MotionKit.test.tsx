import 'react-native';
import React from 'react';
import { Text } from 'react-native';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

import {
    it, describe, expect, jest, beforeEach, afterEach,
} from '@jest/globals';

import CountUpText, { useCountUp } from '../../main/components/Motion/CountUpText';
import AnimatedProgressBar from '../../main/components/Motion/AnimatedProgressBar';
import ProgressRing from '../../main/components/Motion/ProgressRing';
import { getCountUpDuration } from '../../main/components/Motion/motion';

/**
 * The shared motion kit (#3421). The frames are native and collapsed by the Reanimated mock; what
 * matters here is the JS contract around them: what is rendered as real text, when a count is
 * running, and that nothing animates on first mount.
 */

const textContent = (component: renderer.ReactTestRenderer) => component.root
    .findAllByType(Text)
    .map((node) => [].concat(node.props.children).join(''));

const CountHarness = ({ target, isReduceMotion = false }: { target: number; isReduceMotion?: boolean }) => {
    const count = useCountUp(target, isReduceMotion);
    return (
        <CountUpText
            value={count.value}
            finalValue={target}
            fromValue={count.fromValue}
            isCounting={count.isCounting}
            suffix=" days"
        />
    );
};

describe('useCountUp + CountUpText', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    const mount = (target: number, isReduceMotion = false) => {
        let component: renderer.ReactTestRenderer;
        act(() => {
            component = renderer.create(<CountHarness target={target} isReduceMotion={isReduceMotion} />);
        });
        return component!;
    };

    it('shows the value as plain text on first mount, without counting', () => {
        const component = mount(6);

        expect(textContent(component)).toEqual(['6 days']);
    });

    it('counts when the value changes, then settles on the new value', () => {
        const component = mount(6);

        act(() => {
            component.update(<CountHarness target={7} />);
        });
        // While counting, the only text is the sizing placeholder: never the new value early.
        expect(textContent(component)).toEqual(['8 days']);

        act(() => {
            jest.advanceTimersByTime(getCountUpDuration(1));
        });
        expect(textContent(component)).toEqual(['7 days']);
    });

    it('never commits the new value as settled text before the count starts', () => {
        const commits: string[][] = [];
        const Recorder = ({ target }: { target: number }) => {
            const count = useCountUp(target);
            React.useLayoutEffect(() => {
                commits.push([String(target), String(count.isCounting)]);
            });
            return null;
        };
        let component: renderer.ReactTestRenderer;
        act(() => {
            component = renderer.create(<Recorder target={2} />);
        });
        act(() => {
            component.update(<Recorder target={3} />);
        });

        // Otherwise the badge reads 3, drops back to 2, then counts up to 3 again.
        expect(commits).toEqual([['2', 'false'], ['3', 'true']]);
    });

    it('sizes the placeholder for the wider of the two values', () => {
        const component = mount(9);

        act(() => {
            component.update(<CountHarness target={10} />);
        });
        expect(textContent(component)).toEqual(['88 days']);
    });

    it('does not count with reduced motion', () => {
        const component = mount(6, true);

        act(() => {
            component.update(<CountHarness target={7} isReduceMotion />);
        });
        expect(textContent(component)).toEqual(['7 days']);
    });

    it('settles on the latest value when it changes again mid-count', () => {
        const component = mount(6);

        act(() => {
            component.update(<CountHarness target={7} />);
        });
        act(() => {
            jest.advanceTimersByTime(getCountUpDuration(1) / 2);
        });
        act(() => {
            component.update(<CountHarness target={6} />);
        });
        act(() => {
            jest.runAllTimers();
        });
        expect(textContent(component)).toEqual(['6 days']);
    });
});

describe('getCountUpDuration', () => {
    it('gives a single step a visible beat and caps a large jump', () => {
        expect(getCountUpDuration(1)).toBeGreaterThanOrEqual(300);
        expect(getCountUpDuration(-1)).toBe(getCountUpDuration(1));
        expect(getCountUpDuration(1000)).toBeLessThanOrEqual(900);
    });
});

describe('AnimatedProgressBar', () => {
    const fillWidth = (component: renderer.ReactTestRenderer) => {
        const fill = component.root.findAll((node) => Array.isArray(node.props.style)
            && node.props.style.some((style: any) => style && typeof style.width === 'string'))[0];
        const widthStyle = [].concat(fill.props.style).find((style: any) => style && typeof style.width === 'string') as any;
        return widthStyle.width;
    };

    // Each case mounts fresh: the mock computes an animated style during render, before the effect
    // that moves the shared value, so an update is not observable in the same commit.
    const mountBar = (percent: number) => {
        let component: renderer.ReactTestRenderer;
        act(() => {
            component = renderer.create(<AnimatedProgressBar percent={percent} />);
        });
        return component!;
    };

    it('clamps the fill to the track', () => {
        expect(fillWidth(mountBar(140))).toBe('100%');
        expect(fillWidth(mountBar(-5))).toBe('0%');
        expect(fillWidth(mountBar(Number.NaN))).toBe('0%');
        expect(fillWidth(mountBar(42))).toBe('42%');
    });
});

describe('ProgressRing', () => {
    const SIZE = 48;
    const STROKE = 5;
    const circumference = Math.PI * (SIZE - STROKE);
    const ring = (progress: number) => (
        <ProgressRing progress={progress} size={SIZE} strokeWidth={STROKE} color="#111" trackColor="#eee" />
    );
    /** The filling arc is the last circle drawn. */
    const arcProps = (component: renderer.ReactTestRenderer) => {
        const arcs = component.root.findAll((node) => !!node.props.animatedProps);
        return arcs[arcs.length - 1].props.animatedProps;
    };

    it('is already at its value on first mount, and clamps what it is given', () => {
        let component: renderer.ReactTestRenderer;
        act(() => {
            component = renderer.create(ring(0.5));
        });
        expect(arcProps(component!).strokeDashoffset).toBeCloseTo(circumference / 2);

        act(() => {
            component = renderer.create(ring(7));
        });
        expect(arcProps(component!).strokeDashoffset).toBeCloseTo(0);
    });

    it('draws no arc at zero, where the round cap would leave a dot', () => {
        let component: renderer.ReactTestRenderer;
        act(() => {
            component = renderer.create(ring(0));
        });
        expect(arcProps(component!).strokeOpacity).toBe(0);
    });
});
