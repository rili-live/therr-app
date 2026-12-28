import {
    it, describe, expect, jest, afterEach,
} from '@jest/globals';
import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';

jest.mock('react-native-vector-icons/FontAwesome5', () => ({ __esModule: true, default: () => null }));
jest.mock('react-native-vector-icons/MaterialIcons', () => ({ __esModule: true, default: () => null }));
jest.mock('react-native-actions-sheet', () => ({ SheetManager: { show: jest.fn() } }));
jest.mock('../../main/components/BaseButton', () => ({ Button: () => null }));
jest.mock('../../main/components/BaseImage', () => ({ Image: () => null }));
jest.mock('../../main/components/TherrIcon', () => ({ __esModule: true, default: () => null }));
jest.mock('../../main/components/Habits/StreakWidget', () => ({ __esModule: true, default: () => null }));
jest.mock('../../main/utilities/content', () => ({ getUserImageUri: () => '' }));
jest.mock('../../main/context/FeatureFlagContext', () => ({ useFeatureFlags: () => ({ areAllEnabled: () => false }) }));

import UserDisplayHeader from '../../main/routes/ViewUser/UserDisplayHeader';

/** The name on a profile. The responses are what `getUserProfileResponse` in users-service sends. */

const PRIVATE = 'user.profile.labels.profileIsPublicName';
const theme: any = { colors: {}, styles: { profileImage: {}, profileFullName: {} } };
const noop = () => undefined;

const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => {
    mounted.splice(0).forEach((component) => act(() => component.unmount()));
});

const getTexts = (userInView: any) => {
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(
            <UserDisplayHeader
                goToConnections={noop}
                navigation={{ navigate: jest.fn() }}
                isDarkMode={false}
                onAcceptConnectionRequest={noop}
                onBlockUser={noop}
                onConnectionRequest={noop}
                onMessageUser={noop}
                onReportUser={noop}
                onProfilePicturePress={noop}
                themeForms={theme}
                themeUser={theme}
                themeHabits={theme}
                translate={(key: string) => key}
                user={{ details: { id: 'me' }, settings: {} }}
                userInView={userInView}
                activeStreaks={[]}
            />,
        );
    });
    mounted.push(component!);

    return component!.root.findAllByType(Text).map((node) => node.props.children);
};

const hidden = {
    id: 'sam', userName: 'sam_lee', firstName: '', lastName: '', isNotConnected: true,
};
const open = {
    id: 'sam', userName: 'sam_lee', firstName: 'Sam', lastName: 'Lee', appBrands: ['habits'],
};

describe('the name on a profile', () => {
    it('is the username, marked as private, on a private profile', () => {
        expect(getTexts(hidden).slice(0, 2)).toEqual(['@sam_lee', PRIVATE]);
    });

    it('is only the private label when a private profile has no username', () => {
        const texts = getTexts({ ...hidden, userName: null });

        expect(texts[0]).toBe(PRIVATE);
        expect(texts.filter((text) => text === PRIVATE)).toHaveLength(1);
    });

    it.each([
        ['a public profile', { ...open, isNotConnected: true }],
        ['a connection', { ...open, isNotConnected: false }],
        ['my own profile', { ...open, id: 'me' }],
    ])('is the full name, without the private label, on %s', (_name, userInView) => {
        const texts = getTexts(userInView);

        expect(texts[0]).toBe('Sam Lee');
        expect(texts).not.toContain(PRIVATE);
    });

    it('is the username, without the private label, on a public profile that has no name', () => {
        const texts = getTexts({ ...open, firstName: null, lastName: null });

        expect(texts[0]).toBe('@sam_lee');
        expect(texts).not.toContain(PRIVATE);
    });

    it('says nothing about privacy before the profile has loaded', () => {
        expect(getTexts({})).not.toContain(PRIVATE);
    });
});
