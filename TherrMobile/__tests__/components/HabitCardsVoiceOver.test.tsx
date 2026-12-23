import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Platform } from 'react-native';
import { getCardAccessibility } from '../../main/utilities/cardAccessibility';
import HabitCard from '../../main/components/Habits/HabitCard';
import DoneHabitRow from '../../main/components/Habits/DoneHabitRow';
import PactCard from '../../main/components/Habits/PactCard';
import PactRow from '../../main/components/Habits/PactRow';
import { buildStyles as buildHabitStyles } from '../../main/styles/habits';

/**
 * On iOS an accessible view hides everything inside it. Each of these cards is tappable and holds
 * buttons of its own, so an accessible card would leave VoiceOver unable to check in, undo, or
 * accept an invite.
 */
const themeHabits = buildHabitStyles('light') as any;
const translate = (key: string) => key;

const goal: any = { id: 'goal-1', name: 'Drink water', emoji: '💧', frequencyType: 'daily', frequencyCount: 1 };
const pact: any = {
    id: 'pact-1', habitGoalName: 'Read', status: 'pending', pactType: 'accountability', durationDays: 30, members: [],
};

const render = (element: React.ReactElement) => {
    let component: any;
    act(() => { component = renderer.create(element); });
    return component;
};

/** Labels of accessible host views that sit inside another accessible host view. */
const findHidden = (component: any): string[] => component.root
    .findAll((node: any) => typeof node.type === 'string' && node.props?.accessible && node.props?.accessibilityRole === 'button')
    .filter((node: any) => {
        for (let parent = node.parent; parent; parent = parent.parent) {
            if (typeof parent.type === 'string' && parent.props?.accessible) {
                return true;
            }
        }
        return false;
    })
    .map((node: any) => node.props.accessibilityLabel);

const findButton = (component: any, label: string) => component.root
    .findAll((node: any) => typeof node.type === 'string' && node.props?.accessible && node.props?.accessibilityLabel === label);

describe('habit cards with VoiceOver', () => {
    it('leaves check-in and the open action on HabitCard reachable', () => {
        const onPress = jest.fn();
        const component = render(
            <HabitCard habitGoal={goal} onPress={onPress} onCheckin={jest.fn()} themeHabits={themeHabits} translate={translate} />,
        );

        expect(findHidden(component)).toEqual([]);
        const [summary] = component.root.findAll((node: any) => typeof node.type === 'string'
            && node.props?.accessibilityLabel?.startsWith('Drink water, '));
        summary.props.onAccessibilityTap();
        expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('leaves undo on DoneHabitRow reachable', () => {
        const component = render(
            <DoneHabitRow
                habitGoal={goal}
                checkin={{ id: 'c1', status: 'completed', completedAt: new Date().toISOString(), createdAt: new Date().toISOString() } as any}
                isConnected
                onPress={jest.fn()}
                onUndo={jest.fn()}
                themeHabits={themeHabits}
                translate={translate}
            />,
        );

        expect(findButton(component, 'pages.habits.doneRow.undoA11y')).toHaveLength(1);
        expect(findHidden(component)).toEqual([]);
        act(() => component.unmount());
    });

    it('leaves accept and decline on PactCard reachable', () => {
        const component = render(
            <PactCard
                {...({
                    pact, currentUserId: 'me', showInviteActions: true, onPress: jest.fn(), onAccept: jest.fn(), onDecline: jest.fn(),
                } as any)}
                themeHabits={themeHabits}
                translate={translate}
            />,
        );

        expect(findButton(component, 'pages.pacts.accept')).toHaveLength(1);
        expect(findHidden(component)).toEqual([]);
    });

    it('leaves renew on PactRow reachable', () => {
        const component = render(
            <PactRow
                {...({ pact: { ...pact, status: 'completed' }, currentUserId: 'me', onPress: jest.fn(), onRenew: jest.fn() } as any)}
                themeHabits={themeHabits}
                translate={translate}
            />,
        );

        expect(findButton(component, 'pages.pacts.renew.cta')).toHaveLength(1);
        expect(findHidden(component)).toEqual([]);
    });

    it('lets TalkBack read the streak and paused text on HabitCard, which a label would hide', () => {
        const original = Platform.OS;
        (Platform as any).OS = 'android';
        try {
            const component = render(
                <HabitCard habitGoal={goal} onPress={jest.fn()} onCheckin={jest.fn()} themeHabits={themeHabits} translate={translate} />,
            );
            const labels = component.root
                .findAll((node: any) => typeof node.type === 'string' && node.props?.accessibilityLabel)
                .map((node: any) => node.props.accessibilityLabel);

            expect(labels.filter((label: string) => label.startsWith('Drink water'))).toEqual([]);
        } finally {
            (Platform as any).OS = original;
        }
    });

    it('keeps the label on the card itself on Android, which reads nested buttons', () => {
        const original = Platform.OS;
        (Platform as any).OS = 'android';
        try {
            expect(getCardAccessibility('Read')).toEqual({
                card: { accessibilityRole: 'button', accessibilityLabel: 'Read' },
                summary: {},
            });
        } finally {
            (Platform as any).OS = original;
        }
    });
});
