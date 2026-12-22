import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { it, describe, expect, jest } from '@jest/globals';

import PactRow, { getPactRowSubtitle } from '../../main/components/Habits/PactRow';
import { buildStyles as buildHabitsStyles } from '../../main/styles/habits';

const themeHabits = buildHabitsStyles('light') as any;
const translate = (key: string, params?: any) => (params ? `${key}(${Object.values(params).join(',')})` : key);

const DAY_MS = 24 * 60 * 60 * 1000;

const buildPact = (overrides: any = {}): any => ({
    id: 'pact-1',
    habitGoalName: 'Run 3x a week',
    status: 'active',
    pactType: 'accountability',
    durationDays: 30,
    members: [
        { userId: 'me', role: 'creator', status: 'active', firstName: 'Me' },
        { userId: 'sam', role: 'partner', status: 'active', firstName: 'Sam' },
        { userId: 'jo', role: 'partner', status: 'active', firstName: 'Jo' },
        { userId: 'ana', role: 'partner', status: 'active', firstName: 'Ana' },
    ],
    ...overrides,
});

const textOf = (component: renderer.ReactTestRenderer) => component.root
    .findAll((node: any) => typeof node.props?.children === 'string')
    .map((node: any) => node.props.children);

const pressables = (component: renderer.ReactTestRenderer, label: string) => component.root
    .findAll((node: any) => node.props?.accessibilityLabel === label && typeof node.props?.onPress === 'function');

const render = (props: Partial<React.ComponentProps<typeof PactRow>> = {}) => {
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(
            <PactRow
                pact={buildPact()}
                currentUserId="me"
                themeHabits={themeHabits}
                translate={translate}
                {...props}
            />,
        );
    });
    return component!;
};

/**
 * "All pacts" in the Pacts view is a list of compact rows (#3460). The row keeps what the full card
 * offered there — status, member names, unread chat, the renewal link and Re-commit — and leaves the
 * streak comparison and the together badge to PactDetail.
 */
describe('PactRow (compact "All pacts" row)', () => {
    it('reads status and up to two other members, then +N', () => {
        expect(getPactRowSubtitle(buildPact(), 'me', translate))
            .toBe('pages.pacts.status.active · pages.pacts.rowWithNames(Sam, Jo +1)');
    });

    it('names the renewal cycle past the first', () => {
        expect(getPactRowSubtitle(buildPact({ renewalCycleNumber: 2, members: [] }), 'me', translate))
            .toBe('pages.pacts.status.active · pages.pacts.renew.cycleLabel(2)');
    });

    it('opens the pact on tap and has no streak comparison', () => {
        const onPress = jest.fn();
        const component = render({ onPress });
        const texts = textOf(component);

        expect(texts).toContain('Run 3x a week');
        expect(texts).not.toContain('pages.pacts.vs');

        act(() => {
            component.root.findAll((node: any) => node.props?.accessible === false && typeof node.props?.onPress === 'function')[0]
                .props.onPress();
        });
        expect(onPress).toHaveBeenCalledTimes(1);

        // VoiceOver opens it from the title, so the row's own buttons stay reachable.
        const label = 'Run 3x a week, pages.pacts.status.active · pages.pacts.rowWithNames(Sam, Jo +1)';
        act(() => {
            component.root.findAll((node: any) => node.props?.accessibilityLabel === label)[0].props.onAccessibilityTap();
        });
        expect(onPress).toHaveBeenCalledTimes(2);
    });

    it('offers Re-commit only on a renewable pact, and disables it while in flight', () => {
        const onRenew = jest.fn();
        const live = render({ onRenew });
        expect(pressables(live, 'pages.pacts.renew.cta(30)')).toHaveLength(0);

        const ended = buildPact({ status: 'completed', endDate: new Date(Date.now() - DAY_MS).toISOString() });
        const component = render({ pact: ended, onRenew });
        const [button] = pressables(component, 'pages.pacts.renew.cta(30)');
        expect(button).toBeDefined();
        act(() => {
            button.props.onPress();
        });
        expect(onRenew).toHaveBeenCalledTimes(1);

        const pending = render({ pact: ended, onRenew, isRenewPending: true });
        expect(pressables(pending, 'pages.pacts.renew.cta(30)')[0].props.disabled).toBe(true);
    });

    it('follows the renewal link without opening the row itself', () => {
        const onPress = jest.fn();
        const onViewSuccessorPact = jest.fn();
        const component = render({
            pact: buildPact({ status: 'completed', supersededByPactId: 'pact-2' }),
            onPress,
            onViewSuccessorPact,
        });
        const stopPropagation = jest.fn();
        act(() => {
            pressables(component, 'pages.pacts.renew.continuedAs')[0].props.onPress({ stopPropagation });
        });
        expect(onViewSuccessorPact).toHaveBeenCalledWith('pact-2');
        expect(stopPropagation).toHaveBeenCalled();
        expect(onPress).not.toHaveBeenCalled();
    });

    it('shows the unread chat count', () => {
        const component = render({ pact: buildPact({ unreadMessageCount: 3 }) });
        expect(component.root.findAll((node: any) => node.props?.accessibilityLabel === 'pages.pactChat.unreadAccessibility(3)'))
            .not.toHaveLength(0);
    });
});
