import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { it, describe, expect, jest } from '@jest/globals';

import OpenPactCard from '../../main/components/Habits/OpenPactCard';
import { buildStyles as buildHabitsStyles } from '../../main/styles/habits';

jest.mock('react-redux', () => ({
    ...(jest.requireActual('react-redux') as any),
    useSelector: (selector: any) => selector({ user: { settings: { mobileThemeName: 'light' } } }),
}));

const themeHabits = buildHabitsStyles('light') as any;
const translate = (key: string, params?: any) => (params ? `${key}(${Object.values(params).join(',')})` : key);

const request = {
    id: 'req-1',
    pactId: 'pact-1',
    requesterUserId: 'user-2',
    requesterUserName: 'tomtee01',
    status: 'pending' as const,
    createdAt: new Date(Date.now() - (3 * 60 * 60 * 1000)).toISOString(),
};

const findPressable = (component: renderer.ReactTestRenderer, match: (props: any) => boolean) => component.root
    .findAll((node: any) => typeof node.props?.onPress === 'function' && match(node.props))[0];

const renderCard = (overrides: Record<string, any> = {}) => {
    const props = {
        isOpen: true,
        canToggle: true,
        isSaving: false,
        onToggle: jest.fn(),
        joinRequests: [request],
        answeringRequestId: null,
        onApprove: jest.fn(),
        onDecline: jest.fn(),
        onViewRequester: jest.fn(),
        habitName: 'Read 15 minutes',
        translate,
        themeHabits,
        themeButtons: { styles: {} },
        ...overrides,
    };
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(<OpenPactCard {...props} />);
    });
    return { component: component!, props };
};

/**
 * The creator's join requests on an open pact. They used to render as two unspaced, same-weight
 * text buttons ("Decline Approve") with no way to see who was asking.
 */
describe('OpenPactCard join requests', () => {
    it('says who is asking, how long ago, and how many are waiting', () => {
        const { component } = renderCard();
        const text = JSON.stringify(component.toJSON());
        expect(text).toContain('tomtee01');
        expect(text).toContain('pages.pacts.openPact.requestHint · dateTime.hoursSinceDate(3)');
        expect(text).toContain('pages.pacts.openPact.requestsHeading');
    });

    it('routes each action to its own handler, and the name to the profile', () => {
        const { component, props } = renderCard();

        act(() => {
            findPressable(component, (p) => p.testID === 'open-pact-approve-req-1').props.onPress();
        });
        expect(props.onApprove).toHaveBeenCalledWith(request);

        act(() => {
            findPressable(component, (p) => p.testID === 'open-pact-decline-req-1').props.onPress();
        });
        expect(props.onDecline).toHaveBeenCalledWith(request);

        act(() => {
            findPressable(component, (p) => p.accessibilityLabel === 'pages.pacts.viewProfileOf(tomtee01)').props.onPress();
        });
        expect(props.onViewRequester).toHaveBeenCalledWith(request);
    });

    it('swaps the actions for a spinner on the request being answered', () => {
        const { component } = renderCard({ answeringRequestId: 'req-1' });
        expect(component.root.findAll((node: any) => node.props?.testID === 'open-pact-approve-req-1')).toHaveLength(0);
    });

    it('renders the name without a profile link when the screen offers none', () => {
        const { component } = renderCard({ onViewRequester: undefined });
        expect(findPressable(component, (p) => p.accessibilityLabel === 'pages.pacts.viewProfileOf(tomtee01)')).toBeUndefined();
        expect(JSON.stringify(component.toJSON())).toContain('tomtee01');
    });
});
