import {
    it, describe, expect, jest, afterEach,
} from '@jest/globals';
import React from 'react';
import renderer, { act } from 'react-test-renderer';

jest.mock('react-native-vector-icons/FontAwesome5', () => ({ __esModule: true, default: () => null }));
jest.mock('react-native-vector-icons/MaterialIcons', () => ({ __esModule: true, default: () => null }));
jest.mock('../../main/components/BaseAvatar', () => ({ Avatar: () => null }));
jest.mock('../../main/utilities/content', () => ({ getUserImageUri: () => '' }));

import PactMemberRow from '../../main/components/Habits/PactMemberRow';

/** The cheer button on a pact member's row (#3862). */

const themeHabits: any = { colors: {}, styles: {} };

const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => {
    mounted.splice(0).forEach((component) => act(() => component.unmount()));
});

const findCheerButton = (memberProps: any, rowProps: any = {}) => {
    const member: any = {
        id: 'm-a', userId: 'a', status: 'active', role: 'partner', currentStreak: 0, firstName: 'Sam', ...memberProps,
    };
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(
            <PactMemberRow
                member={member}
                onPress={() => undefined}
                onCheerPress={() => undefined}
                themeHabits={themeHabits}
                translate={(key) => key}
                {...rowProps}
            />,
        );
    });
    mounted.push(component!);

    return component!.root.findAll((node) => typeof node.props.onPress === 'function'
        && String(node.props.accessibilityLabel).startsWith('pages.pacts.cheer.'))[0];
};

describe('the cheer button on a pact member row', () => {
    it('sends a cheer to a member who has none today', () => {
        const onCheerPress = jest.fn();
        const button = findCheerButton({ cheeredToday: false }, { onCheerPress });

        expect(button!.props.accessibilityLabel).toBe('pages.pacts.cheer.action');
        expect(button!.props.disabled).toBe(false);
        button!.props.onPress();
        expect(onCheerPress).toHaveBeenCalledTimes(1);
    });

    it('shows a cheer as sent for the rest of the day', () => {
        const button = findCheerButton({ cheeredToday: true });

        expect(button!.props.accessibilityLabel).toBe('pages.pacts.cheer.sentLabel');
        expect(button!.props.disabled).toBe(true);
    });

    it('cannot be tapped while one is being sent', () => {
        expect(findCheerButton({ cheeredToday: false }, { isCheering: true })!.props.disabled).toBe(true);
    });

    // An older server, or someone who can't be cheered: a pending or former member, or an ended pact.
    it('is left out when the server did not say whether they were cheered', () => {
        expect(findCheerButton({})).toBe(undefined);
    });
});
