import {
    it, describe, expect, jest, afterEach,
} from '@jest/globals';
import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';

jest.mock('react-native-vector-icons/FontAwesome5', () => ({ __esModule: true, default: () => null }));
jest.mock('react-native-vector-icons/MaterialIcons', () => ({ __esModule: true, default: () => null }));
jest.mock('../../main/components/BaseAvatar', () => ({ Avatar: () => null }));
jest.mock('../../main/utilities/content', () => ({ getUserImageUri: () => '' }));

import PactMemberRow from '../../main/components/Habits/PactMemberRow';

/** The username on a pact member's row, which is what tags them in the pact's chat. */

const themeHabits: any = { colors: {}, styles: {} };

const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => {
    mounted.splice(0).forEach((component) => act(() => component.unmount()));
});

const getTexts = (names: any) => {
    const member: any = {
        id: 'm-a', userId: 'a', status: 'active', role: 'partner', currentStreak: 0, ...names,
    };
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(
            <PactMemberRow member={member} onPress={() => undefined} themeHabits={themeHabits} translate={(key) => key} />,
        );
    });
    mounted.push(component!);

    return component!.root.findAllByType(Text).map((node) => node.props.children);
};

describe('the username on a pact member row', () => {
    it('stands under the name', () => {
        expect(getTexts({ firstName: 'Sam', lastName: 'Lee', userName: 'sam_lee' }).slice(0, 2)).toEqual(['Sam Lee', '@sam_lee']);
    });

    it('is not repeated when it is the name', () => {
        const texts = getTexts({ userName: 'sam_lee' });

        expect(texts[0]).toBe('sam_lee');
        expect(texts).not.toContain('@sam_lee');
    });

    it('is left out for someone without one', () => {
        expect(getTexts({ firstName: 'Sam' }).some((text) => String(text).startsWith('@'))).toBe(false);
    });
});
