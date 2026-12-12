import 'react-native';
import React from 'react';
import { Text } from 'react-native';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

import {
    it, describe, expect, jest,
} from '@jest/globals';

import PactInviteBanner from '../../main/components/Habits/PactInviteBanner';
import { buildStyles } from '../../main/styles/habits';
import translator from '../../main/utilities/translator';

/**
 * The invite card at the top of the habit list, which replaced the dashboard's "Invites"
 * segment: the one thing on the screen that needs an answer gets the answer on it.
 */

const themeHabits = buildStyles('light') as any;
const invite: any = {
    id: 'pact-1', status: 'pending', creatorUserId: 'them', habitGoalName: 'Read 20 pages', durationDays: 30,
};

const mount = (overrides: any = {}) => {
    const props = {
        invite,
        totalCount: 1,
        isResponding: false,
        onJoin: jest.fn(),
        onNotNow: jest.fn(),
        onOpen: jest.fn(),
        onSeeAll: jest.fn(),
        themeHabits,
        translate: (key: string, params?: any) => translator('en-us', key, params),
        ...overrides,
    };
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(<PactInviteBanner {...props} />);
    });
    // @ts-ignore assigned inside act
    return { root: component.root, props };
};

const texts = (root: any) => root.findAllByType(Text).map((node: any) => node.props.children);
const pressableByLabel = (root: any, label: string) => root
    .findAll((node: any) => node.props.accessibilityLabel === label && node.props.onPress)[0];

describe('PactInviteBanner', () => {
    it('names who invited the user when it is known, and the habit and length either way', () => {
        expect(texts(mount({ inviterName: 'Jordan' }).root)).toEqual(expect.arrayContaining([
            'Jordan invited you to a pact', 'Read 20 pages · 30 days',
        ]));
        expect(texts(mount().root)).toContain("You're invited to a pact");
    });

    it('joins on the primary button and only hides on "Not now"', () => {
        const { root, props } = mount();

        pressableByLabel(root, 'Join pact').props.onPress();
        pressableByLabel(root, 'Not now').props.onPress();

        expect(props.onJoin).toHaveBeenCalledTimes(1);
        expect(props.onNotNow).toHaveBeenCalledTimes(1);
    });

    it('disables both answers while the join is in flight', () => {
        const { root } = mount({ isResponding: true });

        expect(pressableByLabel(root, 'Join pact').props.disabled).toBe(true);
        expect(pressableByLabel(root, 'Not now').props.disabled).toBe(true);
    });

    it('points to the rest only when there is more than one invite', () => {
        expect(texts(mount().root)).not.toContain('See all 1 invites');
        expect(texts(mount({ totalCount: 3 }).root)).toContain('See all 3 invites');
    });
});
