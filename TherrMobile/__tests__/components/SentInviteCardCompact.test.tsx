import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { it, describe, expect, jest } from '@jest/globals';

import SentInviteCard from '../../main/components/Habits/SentInviteCard';
import { sharePactLink } from '../../main/utilities/pactLinkShare';
import { buildStyles as buildHabitsStyles } from '../../main/styles/habits';

jest.mock('../../main/utilities/pactLinkShare', () => ({ sharePactLink: jest.fn(() => Promise.resolve(true)) }));

const themeHabits = buildHabitsStyles('light') as any;
const translate = (key: string, params?: any) => (params ? `${key}(${Object.values(params).join(',')})` : key);

const DAY_MS = 24 * 60 * 60 * 1000;

const buildPact = (nudgedAt?: Date): any => ({
    id: 'pact-1',
    habitGoalName: 'Run 3x a week',
    status: 'pending',
    createdAt: new Date(Date.now() - 2 * DAY_MS).toISOString(),
    members: [
        { userId: 'me', role: 'creator', status: 'active' },
        {
            userId: 'sam',
            role: 'partner',
            status: 'pending',
            firstName: 'Sam Lee',
            invitedAt: new Date(Date.now() - 2 * DAY_MS).toISOString(),
            nudgedAt: nudgedAt ? nudgedAt.toISOString() : null,
        },
    ],
});

const pressables = (component: renderer.ReactTestRenderer, label: string) => component.root
    .findAll((node: any) => node.props?.accessibilityLabel === label && typeof node.props?.onPress === 'function');

const render = (props: Partial<React.ComponentProps<typeof SentInviteCard>> = {}) => {
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(
            <SentInviteCard
                pact={buildPact()}
                locale="en-us"
                currentUserId="me"
                userName="me"
                themeHabits={themeHabits}
                translate={translate}
                {...props}
            />,
        );
    });
    return component!;
};

/**
 * Sent invites in the Pacts view are compact rows grouped into one card (#3460). The restyle must
 * keep every action the full card had: nudge, its "nudged" acknowledgement, invite someone else,
 * share, and the tap through to PactDetail.
 */
describe('SentInviteCard (compact row)', () => {
    it('shows initials, habit, partner and a Nudge that fires once per tap', () => {
        const onNudge = jest.fn();
        const component = render({ onNudge });
        const text = JSON.stringify(component.toJSON());
        expect(text).toContain('SL');
        expect(text).toContain('Run 3x a week');
        expect(text).toContain('Sam Lee');

        const [nudge] = pressables(component, 'pages.pacts.outgoing.sendNudge');
        act(() => {
            nudge.props.onPress();
        });
        expect(onNudge).toHaveBeenCalledTimes(1);
        expect(pressables(component, 'pages.pacts.outgoing.inviteSomeoneElse')).toHaveLength(0);
    });

    it('acknowledges a recent nudge instead of offering another', () => {
        const component = render({ pact: buildPact(new Date(Date.now() - 60 * 60 * 1000)), onNudge: jest.fn() });
        expect(pressables(component, 'pages.pacts.outgoing.sendNudge')).toHaveLength(0);
        expect(JSON.stringify(component.toJSON())).toContain('pages.pacts.outgoing.nudgeSentTimeAgo');
    });

    it('offers invite someone else once a nudge has gone unanswered for a day', () => {
        const onInviteSomeoneElse = jest.fn();
        const component = render({ pact: buildPact(new Date(Date.now() - 2 * DAY_MS)), onInviteSomeoneElse });
        const [button] = pressables(component, 'pages.pacts.outgoing.inviteSomeoneElse');
        act(() => {
            button.props.onPress();
        });
        expect(onInviteSomeoneElse).toHaveBeenCalledTimes(1);
    });

    // #3885: an undeliverable nudge never sets `nudgedAt`, so the card kept offering one that always failed.
    it('offers invite someone else instead of a nudge that cannot be delivered', () => {
        const onInviteSomeoneElse = jest.fn();
        const component = render({ unreachableUserIds: ['sam'], onNudge: jest.fn(), onInviteSomeoneElse });
        expect(pressables(component, 'pages.pacts.outgoing.sendNudge')).toHaveLength(0);
        const [button] = pressables(component, 'pages.pacts.outgoing.inviteSomeoneElse');
        act(() => {
            button.props.onPress();
        });
        expect(onInviteSomeoneElse).toHaveBeenCalledTimes(1);
    });

    it('keeps share and the tap through to the pact', () => {
        const onPress = jest.fn();
        const component = render({ onPress });
        expect(pressables(component, 'pages.pacts.outgoing.shareInviteButton')).toHaveLength(1);
        const [row] = pressables(component, 'Run 3x a week, Sam Lee');
        act(() => {
            row.props.onPress();
        });
        expect(onPress).toHaveBeenCalledTimes(1);
    });

    // #3009: a pact made by "invite with a link" has nobody on it to nudge until the link is opened.
    it('shares the pact link and offers no nudge while nobody has been invited', () => {
        const pact = { ...buildPact(), creatorUserId: 'me', members: [{ userId: 'me', role: 'creator', status: 'active' }] };
        const component = render({ pact, onNudge: jest.fn() });
        expect(pressables(component, 'pages.pacts.outgoing.sendNudge')).toHaveLength(0);
        act(() => {
            pressables(component, 'pages.pacts.outgoing.shareInviteButton')[0].props.onPress();
        });
        expect(sharePactLink).toHaveBeenCalledWith(expect.objectContaining({ pactId: 'pact-1', habitName: 'Run 3x a week' }));
    });

    it('rounds only the outer corners of a group', () => {
        const rowStyle = (groupPosition: any) => {
            const [row] = render({ groupPosition }).root
                .findAll((node: any) => node.props?.accessibilityLabel === 'Run 3x a week, Sam Lee' && typeof node.props?.style === 'function');
            return (row.props.style as any)({ pressed: false });
        };
        const s = themeHabits.styles;
        expect(rowStyle('first')).toEqual(expect.arrayContaining([s.pactGroupRowFirst]));
        expect(rowStyle('first')).not.toEqual(expect.arrayContaining([s.pactGroupRowLast]));
        expect(rowStyle('middle')).toEqual(expect.arrayContaining([s.pactGroupRowDivider]));
        expect(rowStyle('last')).toEqual(expect.arrayContaining([s.pactGroupRowDivider, s.pactGroupRowLast]));
        expect(rowStyle('only')).toEqual(expect.arrayContaining([s.pactGroupRowFirst, s.pactGroupRowLast]));
    });
});
